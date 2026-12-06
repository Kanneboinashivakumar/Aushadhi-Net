import csv
import io
import secrets
import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.events import audit, emit, hub
from app.models import (
    ROLES,
    Alert,
    AppSetting,
    AppUser,
    AuditEvent,
    CrisisSimulation,
    Facility,
    Invitation,
    Medicine,
    NetworkEvent,
    PurchaseOrder,
    TransferProposal,
    utcnow,
)
from app.routers.auth import user_out
from app.security import PERMISSIONS, current_user, require
from app.services.alerts import commit_and_sync
from app.services.inventory import compute_positions, get_or_404
from app.services.rules import DEFAULT_RULES, get_rules
from app.services.simulation import SCENARIOS, Node, simulate

router = APIRouter(tags=["admin"])


# ---------------------------------------------------------------- simulations
class SimIn(BaseModel):
    name: str = Field(min_length=3, max_length=120)
    scenario_type: Literal["demand_surge", "supplier_delay", "route_disruption", "cold_chain_failure", "recall"]
    magnitude: float = Field(gt=0, le=10)
    disruption_days: int = Field(14, ge=1, le=60)
    horizon_days: int = Field(30, ge=7, le=90)
    district: str | None = Field(default=None, max_length=100)
    medicine_ids: list[uuid.UUID] = Field(default_factory=list, max_length=10)
    runs: int = Field(30, ge=5, le=200)
    seed: int = Field(7, ge=0, le=2**31 - 1)


@router.get("/simulations/scenarios")
def scenarios(_: AppUser = Depends(current_user)):
    return [{"type": k, "description": v} for k, v in SCENARIOS.items()]


def sim_out(s: CrisisSimulation) -> dict:
    return {
        "id": str(s.id),
        "name": s.name,
        "scenario_type": s.scenario_type,
        "parameters": s.parameters,
        "random_seed": s.random_seed,
        "status": s.status,
        "results": s.results,
        "assumptions": s.assumptions,
        "created_at": s.created_at,
        "completed_at": s.completed_at,
    }


@router.post("/simulations", status_code=201)
def run_simulation(body: SimIn, db: Session = Depends(get_db), user: AppUser = Depends(require("simulation:run"))):
    if body.scenario_type in ("recall", "cold_chain_failure") and body.magnitude > 1:
        raise HTTPException(422, "For recall / cold-chain failure, magnitude is a fraction between 0 and 1")
    rules = get_rules(db)
    pos = compute_positions(db)
    facs = db.scalars(select(Facility).where(Facility.is_active).order_by(Facility.name)).all()
    meds = (
        db.scalars(select(Medicine).where(Medicine.id.in_(body.medicine_ids))).all()
        if body.medicine_ids
        else db.scalars(select(Medicine).where(Medicine.ven_class == "vital").order_by(Medicine.code).limit(5)).all()
    )
    if not meds:
        raise HTTPException(422, "No medicines selected")
    inputs = []
    for m in meds:
        nodes = []
        for f in facs:
            p = pos.get((f.id, m.id))
            nodes.append(
                Node(
                    str(f.id),
                    f.name,
                    f.district,
                    float(p.usable if p else 0),
                    float(p.avg_daily or 0) if p else 0.0,
                    float(p.safety_stock if p else 0),
                    f.has_cold_chain,
                )
            )
        inputs.append(
            {
                "id": str(m.id),
                "name": m.label,
                "unit_cost": float(m.unit_cost),
                "cold_chain": m.storage_requirement == "cold_chain",
                "nodes": nodes,
            }
        )
    params = body.model_dump(mode="json")
    sim = CrisisSimulation(
        name=body.name,
        scenario_type=body.scenario_type,
        parameters=params,
        random_seed=body.seed,
        status="running",
        created_by=user.id,
        assumptions={
            "scenario": SCENARIOS[body.scenario_type],
            "initial_state": "current usable stock and 28-day mean demand per facility",
            "demand": "Poisson daily demand; identical draws across policies per run",
            "lead_time_days": rules["lead_time_days"],
            "review_period_days": rules["review_period_days"],
            "transfer_cost_inr": 1500,
            "transfer_transit_days": 1,
            "medicines": [m.label for m in meds],
            "label": "Simulated results on synthetic demo data",
        },
    )
    db.add(sim)
    db.flush()
    # ponytail: runs in the request (≈1s for defaults); move to a worker queue for large run counts.
    sim.results = simulate(
        inputs, params, body.seed, float(rules["lead_time_days"]), float(rules["review_period_days"])
    )
    sim.status, sim.completed_at = "completed", utcnow()
    audit(db, user, "simulation.run", "simulation", sim.id, after={"scenario": body.scenario_type})
    emit(
        db,
        "simulation.completed",
        "simulation",
        sim.id,
        {"name": sim.name, "scenario": sim.scenario_type},
        source="simulation",
    )
    db.commit()
    return sim_out(sim)


@router.get("/simulations")
def list_simulations(
    limit: int = Query(20, ge=1, le=100), db: Session = Depends(get_db), _: AppUser = Depends(current_user)
):
    rows = db.scalars(select(CrisisSimulation).order_by(CrisisSimulation.created_at.desc()).limit(limit))
    return [{**sim_out(s), "results": None} for s in rows]


@router.get("/simulations/{sid}")
def get_simulation(sid: uuid.UUID, db: Session = Depends(get_db), _: AppUser = Depends(current_user)):
    return sim_out(get_or_404(db, CrisisSimulation, sid))


# ---------------------------------------------------------------- users
@router.get("/users")
def users(
    q: str | None = Query(None, max_length=100),
    role: str | None = None,
    db: Session = Depends(get_db),
    _: AppUser = Depends(require("view")),
):
    stmt = select(AppUser).order_by(AppUser.display_name)
    if role:
        stmt = stmt.where(AppUser.role == role)
    rows = db.scalars(stmt).unique().all()
    if q:
        rows = [u for u in rows if q.lower() in (u.display_name + u.email).lower()]
    return [
        {**user_out(u), "is_active": u.is_active, "last_login_at": u.last_login_at, "created_at": u.created_at}
        for u in rows
    ]


@router.get("/roles")
def roles(_: AppUser = Depends(current_user)):
    perms = sorted({p for s in PERMISSIONS.values() for p in s})
    return {"roles": list(ROLES), "permissions": perms, "matrix": {r: sorted(PERMISSIONS[r]) for r in ROLES}}


class InviteIn(BaseModel):
    email: EmailStr
    role: Literal[ROLES]  # type: ignore[valid-type]
    facility_id: uuid.UUID | None = None
    district_scope: list[str] = Field(default_factory=list, max_length=20)


@router.post("/users/invitations", status_code=201)
def invite(body: InviteIn, db: Session = Depends(get_db), user: AppUser = Depends(require("users:manage"))):
    if body.role in ("facility_manager", "inventory_officer") and not body.facility_id:
        raise HTTPException(422, "Facility-scoped roles need a facility")
    if body.role == "district_admin" and not body.district_scope:
        raise HTTPException(422, "District admin needs at least one district")
    inv = Invitation(
        code=secrets.token_urlsafe(16),
        email=body.email.lower(),
        role=body.role,
        facility_id=body.facility_id,
        district_scope=body.district_scope,
        created_by=user.id,
    )
    db.add(inv)
    db.flush()
    audit(db, user, "user.invited", "invitation", inv.id, after={"email": inv.email, "role": inv.role})
    db.commit()
    # Email delivery is not configured: the code is shown once to the admin to share securely.
    return {"code": inv.code, "email": inv.email, "role": inv.role, "delivery": "not_configured"}


class RolePatch(BaseModel):
    role: Literal[ROLES]  # type: ignore[valid-type]
    facility_id: uuid.UUID | None = None
    district_scope: list[str] | None = None


@router.patch("/users/{uid}/role")
def set_role(
    uid: uuid.UUID, body: RolePatch, db: Session = Depends(get_db), user: AppUser = Depends(require("users:manage"))
):
    u = get_or_404(db, AppUser, uid)
    if u.id == user.id:
        raise HTTPException(409, "You cannot change your own role")
    before = {"role": u.role}
    u.role = body.role
    if body.facility_id is not None:
        u.facility_id = body.facility_id
    if body.district_scope is not None:
        u.district_scope = body.district_scope
    audit(db, user, "user.role_changed", "user", u.id, before=before, after={"role": u.role})
    db.commit()
    return user_out(u)


class StatusPatch(BaseModel):
    is_active: bool


@router.patch("/users/{uid}/status")
def set_status(
    uid: uuid.UUID, body: StatusPatch, db: Session = Depends(get_db), user: AppUser = Depends(require("users:manage"))
):
    u = get_or_404(db, AppUser, uid)
    if u.id == user.id:
        raise HTTPException(409, "You cannot deactivate yourself")
    before = {"is_active": u.is_active}
    u.is_active = body.is_active
    audit(db, user, "user.status_changed", "user", u.id, before=before, after={"is_active": u.is_active})
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- audit + reports
@router.get("/audit-events")
def audit_events(
    action: str | None = Query(None, max_length=60),
    actor_id: uuid.UUID | None = None,
    since: datetime | None = None,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    _: AppUser = Depends(require("reports:export")),
):
    stmt = select(AuditEvent)
    if action:
        stmt = stmt.where(AuditEvent.action.like(f"{action}%"))
    if actor_id:
        stmt = stmt.where(AuditEvent.actor_user_id == actor_id)
    if since:
        stmt = stmt.where(AuditEvent.occurred_at >= since)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    names = {u.id: u.display_name for u in db.scalars(select(AppUser)).unique()}
    rows = db.scalars(stmt.order_by(AuditEvent.occurred_at.desc()).limit(limit).offset(offset))
    return {
        "total": total,
        "items": [
            {
                "id": str(a.id),
                "action": a.action,
                "actor": names.get(a.actor_user_id, "system"),
                "entity_type": a.entity_type,
                "entity_id": str(a.entity_id) if a.entity_id else None,
                "before": a.before_state,
                "after": a.after_state,
                "reason": a.reason,
                "occurred_at": a.occurred_at,
            }
            for a in rows
        ],
    }


KPI_DEFINITIONS = [
    ("Usable stock", "Σ available units in batches that are clear, storage-valid and unexpired"),
    (
        "Days of stock",
        "usable stock ÷ mean daily consumption over the lookback window; blank if demand is zero/unknown",
    ),
    (
        "Stockout risk",
        "ceil(mean daily demand × lead time) + safety stock > usable stock; severity by days of stock and VEN",
    ),
    ("Donor surplus", "max(0, usable − lead-time demand − safety stock)"),
    ("Expiry exposure", "usable units in batches expiring within the expiry horizon"),
    (
        "Projected waste",
        "units still unconsumed at expiry when stock is used earliest-expiry-first at mean daily demand",
    ),
    ("Fill rate (simulated)", "fulfilled demand units ÷ requested demand units"),
    ("Transfer fulfilment", "received quantity ÷ approved quantity"),
    ("Data confidence", "40% count freshness + 40% reconciliation variance + 20% ledger completeness"),
    ("Forecast WAPE", "Σ|forecast − actual| ÷ Σ actual on a 14-day chronological hold-out"),
]


@router.get("/reports")
def reports(db: Session = Depends(get_db), _: AppUser = Depends(current_user)):
    pos = list(compute_positions(db).values())
    received = db.scalars(select(TransferProposal).where(TransferProposal.status == "received")).unique().all()
    return {
        "kpi_definitions": [{"name": n, "formula": f} for n, f in KPI_DEFINITIONS],
        "kpis": {
            "usable_units": sum(p.usable for p in pos),
            "positions_at_risk": sum(1 for p in pos if p.risk in ("critical", "high")),
            "expiry_exposure_units": sum(p.expiring_units for p in pos),
            "projected_waste_units": sum(p.projected_waste_units for p in pos),
            "projected_waste_value_inr": round(sum(p.projected_waste_value for p in pos)),
            "low_confidence_positions": sum(1 for p in pos if p.requires_verification),
            "transfers_completed": len(received),
            "transfer_fulfilment_pct": round(
                100 * sum(p.received_quantity or 0 for p in received) / sum(p.approved_quantity for p in received)
            )
            if received
            else None,
            "open_alerts": db.scalar(select(func.count()).select_from(Alert).where(Alert.status != "resolved")),
            "open_purchase_orders": db.scalar(
                select(func.count())
                .select_from(PurchaseOrder)
                .where(PurchaseOrder.status.in_(("pending_approval", "approved", "ordered")))
            ),
        },
        "available": [
            {"type": "inventory", "title": "Inventory position & data confidence", "format": "csv"},
            {"type": "transfers", "title": "Transfer proposals and execution", "format": "csv"},
            {"type": "alerts", "title": "Alert register", "format": "csv"},
            {"type": "audit", "title": "Audit trail", "format": "csv"},
        ],
        "data_source": "synthetic_demo",
    }


@router.get("/reports/{rtype}.csv")
def export_report(
    rtype: Literal["transfers", "alerts", "audit"],
    db: Session = Depends(get_db),
    user: AppUser = Depends(require("reports:export")),
):
    buf = io.StringIO()
    w = csv.writer(buf)
    if rtype == "transfers":
        w.writerow(
            [
                "id",
                "medicine",
                "from",
                "to",
                "proposed",
                "approved",
                "received",
                "status",
                "priority",
                "created_at",
                "approved_at",
                "received_at",
            ]
        )
        for p in db.scalars(select(TransferProposal).order_by(TransferProposal.created_at.desc())).unique():
            w.writerow(
                [
                    p.id,
                    p.medicine.label,
                    p.source.name,
                    p.destination.name,
                    p.proposed_quantity,
                    p.approved_quantity,
                    p.received_quantity,
                    p.status,
                    p.priority,
                    p.created_at,
                    p.approved_at,
                    p.received_at,
                ]
            )
    elif rtype == "alerts":
        w.writerow(["id", "type", "severity", "status", "title", "created_at", "resolved_at"])
        for a in db.scalars(select(Alert).order_by(Alert.created_at.desc())):
            w.writerow([a.id, a.alert_type, a.severity, a.status, a.title, a.created_at, a.resolved_at])
    else:
        names = {u.id: u.email for u in db.scalars(select(AppUser)).unique()}
        w.writerow(["occurred_at", "actor", "action", "entity_type", "entity_id", "reason", "before", "after"])
        for a in db.scalars(select(AuditEvent).order_by(AuditEvent.occurred_at.desc()).limit(10000)):
            w.writerow(
                [
                    a.occurred_at,
                    names.get(a.actor_user_id, "system"),
                    a.action,
                    a.entity_type,
                    a.entity_id,
                    a.reason,
                    a.before_state,
                    a.after_state,
                ]
            )
    audit(db, user, "report.exported", "report", None, after={"type": rtype})
    db.commit()
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=aushadhi_{rtype}.csv"},
    )


# ---------------------------------------------------------------- settings + system
class RulesIn(BaseModel):
    lookback_days: int = Field(ge=7, le=90)
    lead_time_days: int = Field(ge=1, le=60)
    safety_stock_days: int = Field(ge=0, le=60)
    review_period_days: int = Field(ge=1, le=90)
    expiry_horizon_days: int = Field(ge=7, le=365)
    min_remaining_shelf_days: int = Field(ge=0, le=365)
    max_transfer_km: int = Field(ge=10, le=1000)
    min_transfer_qty: int = Field(ge=1, le=10000)
    confidence_threshold: int = Field(ge=0, le=100)
    stale_after_hours: int = Field(ge=1, le=720)


@router.get("/settings")
def get_settings_ep(db: Session = Depends(get_db), _: AppUser = Depends(current_user)):
    s = get_settings()
    return {
        "rules": get_rules(db),
        "defaults": DEFAULT_RULES,
        "integrations": {
            "gemini": "configured" if s.gemini_api_key else "not_configured",
            "email": "not_configured",
            "oauth": "not_configured",
            "database": engine_name(db),
            "realtime": "websocket (in-process)",
        },
        "organisation": {
            "name": "AUSHADHI NET demo network",
            "region": "Telangana (synthetic demo)",
            "data_retention": "Audit events are append-only and retained indefinitely in this prototype",
        },
    }


def engine_name(db: Session) -> str:
    return db.get_bind().dialect.name


@router.put("/settings/rules")
def put_rules(body: RulesIn, db: Session = Depends(get_db), user: AppUser = Depends(require("settings:manage"))):
    row = db.get(AppSetting, "network_rules")
    before = get_rules(db)
    if row:
        row.value = body.model_dump()
    else:
        db.add(AppSetting(key="network_rules", value=body.model_dump()))
    audit(db, user, "settings.rules_updated", "settings", None, before=before, after=body.model_dump())
    emit(db, "settings.updated", "settings", uuid.UUID(int=0), {"keys": list(body.model_dump())}, source="user_action")
    commit_and_sync(db)
    return get_rules(db)


@router.get("/system/health")
def system_health(db: Session = Depends(get_db), _: AppUser = Depends(current_user)):
    s = get_settings()
    return {
        "database": engine_name(db),
        "websocket_clients": len(hub.clients),
        "network_events": db.scalar(select(func.count()).select_from(NetworkEvent)),
        "audit_events": db.scalar(select(func.count()).select_from(AuditEvent)),
        "last_event_at": db.scalar(select(func.max(NetworkEvent.occurred_at))),
        "demo_mode": s.demo_mode,
        "demo_simulator_interval": s.demo_simulator_interval,
        "gemini": "configured" if s.gemini_api_key else "not_configured",
        "server_time": utcnow(),
    }
