import asyncio
import uuid
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import SessionLocal, get_db
from app.events import audit, emit, envelope, hub
from app.models import (
    Alert,
    AppUser,
    ConsumptionDaily,
    Facility,
    Medicine,
    MedicineBatch,
    NetworkEvent,
    TransferProposal,
    as_utc,
    local_today,
    utcnow,
)
from app.security import COOKIE_NAME, current_user, require, user_from_token
from app.services.inventory import compute_positions, facility_status, get_or_404
from app.services.redistribution import proposal_dict

router = APIRouter(tags=["network"])
ACTIVE_TRANSFER = ("proposed", "approved", "in_transit", "dispatched")
SEV_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3}


def facility_summaries(db: Session, medicine_id: uuid.UUID | None = None) -> list[dict]:
    pos = compute_positions(db)
    by_fac: dict[uuid.UUID, list] = {}
    for (f, m), p in pos.items():
        if medicine_id is None or m == medicine_id:
            by_fac.setdefault(f, []).append(p)
    last = dict(
        db.execute(
            select(NetworkEvent.facility_id, func.max(NetworkEvent.occurred_at)).group_by(NetworkEvent.facility_id)
        ).all()
    )
    out = []
    for f in db.scalars(select(Facility).order_by(Facility.name)):
        st = facility_status(by_fac.get(f.id, []))
        out.append(
            {
                "id": str(f.id),
                "code": f.code,
                "name": f.name,
                "facility_type": f.facility_type,
                "district": f.district,
                "lat": f.latitude,
                "lng": f.longitude,
                "is_active": f.is_active,
                "bed_capacity": f.bed_capacity,
                "has_cold_chain": f.has_cold_chain,
                "data_source": f.data_source,
                "last_event_at": last.get(f.id),
                **st,
            }
        )
    return out


@router.get("/facilities")
def list_facilities(
    district: str | None = None,
    type: str | None = None,
    status: str | None = None,
    q: str | None = Query(None, max_length=100),
    db: Session = Depends(get_db),
    _: AppUser = Depends(current_user),
):
    rows = facility_summaries(db)
    if district:
        rows = [r for r in rows if r["district"] == district]
    if type:
        rows = [r for r in rows if r["facility_type"] == type]
    if status:
        rows = [r for r in rows if r["status"] == status]
    if q:
        rows = [r for r in rows if q.lower() in (r["name"] + r["code"] + r["district"]).lower()]
    return rows


@router.get("/facilities/{facility_id}")
def facility_detail(facility_id: uuid.UUID, db: Session = Depends(get_db), _: AppUser = Depends(current_user)):
    f = get_or_404(db, Facility, facility_id)
    pos = compute_positions(db)
    meds = {m.id: m for m in db.scalars(select(Medicine))}
    items = [
        {
            **p.as_dict(),
            "facility_id": str(fid),
            "medicine_id": str(m),
            "medicine": meds[m].label,
            "ven_class": meds[m].ven_class,
        }
        for (fid, m), p in pos.items()
        if fid == f.id
    ]
    items.sort(key=lambda x: (SEV_ORDER.get(x["risk"], 9), x["days_of_stock"] or 1e9))
    events = db.scalars(
        select(NetworkEvent).where(NetworkEvent.facility_id == f.id).order_by(NetworkEvent.occurred_at.desc()).limit(10)
    ).all()
    summary = next(s for s in facility_summaries(db) if s["id"] == str(f.id))
    return {**summary, "positions": items, "events": [envelope(e) for e in events]}


class FacilityIn(BaseModel):
    code: str = Field(min_length=2, max_length=32, pattern=r"^[A-Z0-9-]+$")
    name: str = Field(min_length=2, max_length=200)
    facility_type: str = Field(pattern="^(district_hospital|chc|phc|warehouse)$")
    district: str = Field(min_length=2, max_length=100)
    latitude: float = Field(ge=15.5, le=20.0)  # Telangana bounding box (demo network)
    longitude: float = Field(ge=77.0, le=81.5)
    bed_capacity: int | None = Field(default=None, ge=0, le=5000)
    has_cold_chain: bool = True


@router.post("/facilities", status_code=201)
def create_facility(
    body: FacilityIn, db: Session = Depends(get_db), user: AppUser = Depends(require("facilities:manage"))
):
    if db.scalar(select(Facility.id).where(Facility.code == body.code)):
        raise HTTPException(409, "Facility code already exists")
    f = Facility(**body.model_dump(), data_source="app")
    db.add(f)
    db.flush()
    audit(db, user, "facility.created", "facility", f.id, f.id, after=body.model_dump())
    emit(db, "facility.status_changed", "facility", f.id, {"name": f.name, "change": "created"}, f.id)
    db.commit()
    return {"id": str(f.id)}


class FacilityPatch(BaseModel):
    is_active: bool | None = None
    has_cold_chain: bool | None = None
    bed_capacity: int | None = Field(default=None, ge=0, le=5000)


@router.patch("/facilities/{facility_id}")
def update_facility(
    facility_id: uuid.UUID,
    body: FacilityPatch,
    db: Session = Depends(get_db),
    user: AppUser = Depends(require("facilities:manage")),
):
    f = get_or_404(db, Facility, facility_id)
    changes = body.model_dump(exclude_none=True)
    before = {k: getattr(f, k) for k in changes}
    for k, v in changes.items():
        setattr(f, k, v)
    audit(db, user, "facility.updated", "facility", f.id, f.id, before=before, after=changes)
    emit(db, "facility.status_changed", "facility", f.id, {"name": f.name, **changes}, f.id)
    db.commit()
    return {"ok": True}


@router.get("/network/map")
def network_map(
    district: str | None = None,
    type: str | None = None,
    status: str | None = None,
    medicine_id: uuid.UUID | None = None,
    active_transfers: bool = True,
    db: Session = Depends(get_db),
    _: AppUser = Depends(current_user),
):
    facs = facility_summaries(db, medicine_id)
    if district:
        facs = [f for f in facs if f["district"] == district]
    if type:
        facs = [f for f in facs if f["facility_type"] == type]
    if status:
        facs = [f for f in facs if f["status"] == status]
    transfers = []
    if active_transfers:
        stmt = select(TransferProposal).where(TransferProposal.status.in_(ACTIVE_TRANSFER))
        if medicine_id:
            stmt = stmt.where(TransferProposal.medicine_id == medicine_id)
        transfers = [proposal_dict(p) for p in db.scalars(stmt.order_by(TransferProposal.created_at.desc()).limit(100))]
    last = db.scalar(select(func.max(NetworkEvent.occurred_at)))
    s = get_settings()
    return {
        "facilities": facs,
        "transfers": transfers,
        "last_event_at": last,
        "server_time": utcnow(),
        "mode": "live_demo" if s.demo_mode else "live",
        "simulator": {
            "enabled": s.demo_mode and s.demo_simulator_interval > 0,
            "interval_seconds": s.demo_simulator_interval,
        },
        "districts": sorted({f["district"] for f in facility_summaries(db)}),
    }


@router.get("/network/events")
def network_events(
    since: datetime | None = None,
    facility_id: uuid.UUID | None = None,
    limit: int = Query(50, ge=1, le=100),
    db: Session = Depends(get_db),
    _: AppUser = Depends(current_user),
):
    stmt = select(NetworkEvent)
    if facility_id:
        stmt = stmt.where(NetworkEvent.facility_id == facility_id)
    if since:
        rows = db.scalars(stmt.where(NetworkEvent.occurred_at >= since).order_by(NetworkEvent.occurred_at).limit(limit))
    else:
        rows = db.scalars(stmt.order_by(NetworkEvent.occurred_at.desc()).limit(limit))
    return [envelope(e) for e in rows]


@router.websocket("/network/stream")
async def stream(ws: WebSocket, since: datetime | None = None):
    with SessionLocal() as db:
        # Cookie when same-site (local dev); short-lived token when the frontend is on another domain.
        token = ws.query_params.get("token")
        user = user_from_token(db, token, "ws") if token else user_from_token(db, ws.cookies.get(COOKIE_NAME))
        if not user:
            await ws.close(code=4401)
            return
        replay = []
        if since:
            replay = [
                envelope(e)
                for e in db.scalars(
                    select(NetworkEvent)
                    .where(NetworkEvent.occurred_at >= since)
                    .order_by(NetworkEvent.occurred_at)
                    .limit(200)
                )
            ]
    await ws.accept()
    hub.loop = asyncio.get_running_loop()
    hub.clients.add(ws)
    try:
        await ws.send_json({"type": "hello", "server_time": utcnow().isoformat()})
        for ev in replay:
            await ws.send_json(ev)
        while True:
            try:
                await asyncio.wait_for(ws.receive_text(), timeout=20)
            except TimeoutError:
                await ws.send_json({"type": "heartbeat", "server_time": utcnow().isoformat()})
    except WebSocketDisconnect:
        pass
    finally:
        hub.clients.discard(ws)


@router.get("/dashboard/summary")
def dashboard(db: Session = Depends(get_db), _: AppUser = Depends(current_user)):
    pos = compute_positions(db)
    facs = facility_summaries(db)
    meds = {m.id: m for m in db.scalars(select(Medicine))}
    fac_names = {uuid.UUID(f["id"]): f["name"] for f in facs}
    vals = list(pos.values())
    at_risk = [p for p in vals if p.risk in ("critical", "high")]
    donors_by_med = {m for (f, m), p in pos.items() if p.surplus > 0 and not p.requires_verification}
    opp = sum(1 for p in at_risk if p.medicine_id in donors_by_med)
    health = {k: sum(1 for f in facs if f["status"] == k) for k in ("healthy", "moderate", "at_risk")}
    alerts = db.scalars(select(Alert).where(Alert.status != "resolved")).all()
    alerts = sorted(alerts, key=lambda a: (SEV_ORDER[a.severity], -as_utc(a.created_at).timestamp()))[:6]
    pending = db.scalars(
        select(TransferProposal)
        .where(TransferProposal.status == "proposed")
        .order_by(TransferProposal.created_at.desc())
        .limit(4)
    ).all()
    today = local_today()
    trend = db.execute(
        select(ConsumptionDaily.consumption_date, func.sum(ConsumptionDaily.quantity))
        .where(ConsumptionDaily.consumption_date > today - timedelta(days=30))
        .group_by(ConsumptionDaily.consumption_date)
        .order_by(ConsumptionDaily.consumption_date)
    ).all()
    top_risk = sorted(at_risk, key=lambda p: p.days_of_stock if p.days_of_stock is not None else 1e9)[:5]
    return {
        "kpis": {
            "facilities": len(facs),
            "districts": len({f["district"] for f in facs}),
            "medicines_tracked": len(meds),
            "vital_medicines": sum(1 for m in meds.values() if m.ven_class == "vital"),
            "stockout_risks": len(at_risk),
            "critical_risks": sum(1 for p in at_risk if p.risk == "critical"),
            "redistribution_opportunities": opp,
            "expiring_units": sum(p.expiring_units for p in vals),
            "projected_waste_units": sum(p.projected_waste_units for p in vals),
            "projected_waste_value": round(sum(p.projected_waste_value for p in vals)),
            "low_confidence_positions": sum(1 for p in vals if p.requires_verification),
            "network_coverage_pct": round(sum(f["coverage_pct"] for f in facs) / len(facs)) if facs else 0,
        },
        "stock_health": health,
        "facilities": [{k: f[k] for k in ("id", "name", "coverage_pct", "status", "district")} for f in facs],
        "alerts": [
            {
                "id": str(a.id),
                "severity": a.severity,
                "title": a.title,
                "alert_type": a.alert_type,
                "created_at": a.created_at,
                "explanation": a.explanation,
            }
            for a in alerts
        ],
        "pending_transfers": [proposal_dict(p) for p in pending],
        "top_risks": [
            {
                "facility": fac_names.get(p.facility_id),
                "medicine": meds[p.medicine_id].label,
                "medicine_id": str(p.medicine_id),
                "facility_id": str(p.facility_id),
                "days_of_stock": p.days_of_stock,
                "usable": p.usable,
                "risk": p.risk,
            }
            for p in top_risk
        ],
        "consumption_trend": [{"date": d, "units": int(q)} for d, q in trend],
        "generated_at": utcnow(),
    }


@router.get("/search")
def search(
    q: str = Query(min_length=2, max_length=100), db: Session = Depends(get_db), _: AppUser = Depends(current_user)
):
    like = f"%{q.lower()}%"
    meds = db.scalars(
        select(Medicine).where(or_(func.lower(Medicine.name).like(like), func.lower(Medicine.code).like(like))).limit(6)
    ).all()
    facs = db.scalars(
        select(Facility)
        .where(or_(func.lower(Facility.name).like(like), func.lower(Facility.district).like(like)))
        .limit(6)
    ).all()
    batches = db.scalars(select(MedicineBatch).where(func.lower(MedicineBatch.batch_number).like(like)).limit(6)).all()
    return {
        "medicines": [{"id": str(m.id), "label": m.label, "category": m.category} for m in meds],
        "facilities": [{"id": str(f.id), "label": f.name, "district": f.district} for f in facs],
        "batches": [
            {
                "id": str(b.id),
                "label": b.batch_number,
                "facility_id": str(b.facility_id),
                "medicine_id": str(b.medicine_id),
            }
            for b in batches
        ],
    }


@router.get("/medicines")
def medicines(db: Session = Depends(get_db), _: AppUser = Depends(current_user)):
    return [
        {
            "id": str(m.id),
            "code": m.code,
            "label": m.label,
            "category": m.category,
            "ven_class": m.ven_class,
            "storage": m.storage_requirement,
            "dosage_form": m.dosage_form,
        }
        for m in db.scalars(select(Medicine).where(Medicine.is_active).order_by(Medicine.name))
    ]
