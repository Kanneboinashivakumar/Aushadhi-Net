"""Inventory Truth Engine: usable stock, FEFO, stock positions, reconciliation and data confidence.

Formulas (documented in docs and on the Reports page):
- usable stock      = sum(available) over batches that are clear, storage-valid and not expired
- mean daily demand = consumption over `lookback_days` / lookback_days (None when zero/unknown)
- days of stock     = usable / mean daily demand (None when demand unknown)
- safety stock      = ceil(mean daily demand x safety_stock_days)
- shortfall         = max(0, ceil(lead-time demand + safety stock) - usable)
- donor surplus     = max(0, usable - ceil(lead-time demand) - safety stock)
- data confidence   = 40% freshness + 40% reconciliation + 20% ledger completeness (0-100)
"""

import math
import uuid
from collections import defaultdict
from dataclasses import asdict, dataclass, field
from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.events import emit, hub
from app.models import (
    ConsumptionDaily,
    Facility,
    InventorySnapshot,
    Medicine,
    MedicineBatch,
    StockTransaction,
    as_utc,
    local_today,
    utcnow,
)
from app.services.rules import get_rules

COLD_CHAIN = "cold_chain"


def is_usable(b: MedicineBatch, today: date) -> bool:
    return (
        b.quarantine_status == "clear"
        and b.storage_status == "valid"
        and b.expires_on > today
        and b.available_quantity > 0
    )


def block_reason(b: MedicineBatch, today: date) -> str | None:
    if b.expires_on <= today:
        return "expired"
    if b.quarantine_status != "clear":
        return b.quarantine_status
    if b.storage_status != "valid":
        return f"storage_{b.storage_status}"
    return None


def fefo_allocate(
    batches: list[MedicineBatch], qty: int, today: date, min_expiry: date | None = None
) -> list[tuple[MedicineBatch, int]]:
    """Earliest-expiring eligible batch first. Never expired/quarantined/recalled/storage-excursion batches.
    `min_expiry` excludes batches that would expire before arrival + minimum remaining shelf life."""
    eligible = sorted(
        (b for b in batches if is_usable(b, today) and (min_expiry is None or b.expires_on >= min_expiry)),
        key=lambda b: (b.expires_on, b.batch_number),
    )
    plan, remaining = [], qty
    for b in eligible:
        if remaining <= 0:
            break
        take = min(b.available_quantity, remaining)
        plan.append((b, take))
        remaining -= take
    if remaining > 0:
        raise ValueError(f"Insufficient eligible stock: short by {remaining} units")
    return plan


def confidence_score(
    freshness_hours: float | None, variance: float | None, defects: dict[str, int], stale_after_hours: float
) -> dict:
    reasons: list[str] = []
    if freshness_hours is None:
        fresh = 0.0
        reasons.append("NO_PHYSICAL_COUNT")
    else:
        fresh = 1.0 if freshness_hours <= 24 else max(0.0, 1 - (freshness_hours - 24) / 144)
        if freshness_hours > stale_after_hours:
            reasons.append("STALE_COUNT")
    if variance is None:
        recon = 0.5
    else:
        recon = max(0.0, 1 - variance / 0.2)
        if variance > 0.05:
            reasons.append("RECONCILIATION_VARIANCE")
    weight = {
        "DUPLICATE_TRANSACTION": 1,
        "UNEXPLAINED_ADJUSTMENT": 1,
        "MISSING_REFERENCE": 1,
        "NEGATIVE_RUNNING_BALANCE": 2,
        "LEDGER_MISMATCH": 2,
    }
    penalty = sum(weight[k] * n for k, n in defects.items() if n)
    reasons += [k for k, n in defects.items() if n]
    complete = max(0.0, 1 - 0.25 * penalty)
    score = round(100 * (0.4 * fresh + 0.4 * recon + 0.2 * complete))
    return {
        "score": score,
        "components": {
            "freshness": round(fresh, 3),
            "reconciliation": round(recon, 3),
            "completeness": round(complete, 3),
        },
        "reasons": reasons,
        "freshness_hours": None if freshness_hours is None else round(freshness_hours, 1),
        "variance": None if variance is None else round(variance, 4),
    }


def classify_risk(usable: int, avg_daily: float | None, lead_time: float, shortfall: int, vital: bool) -> str:
    if avg_daily is None:
        return "unknown"
    if shortfall <= 0:
        return "low"
    dos = usable / avg_daily
    if dos < lead_time * 0.5:
        return "critical" if vital or usable == 0 else "high"
    if dos < lead_time:
        return "high"
    return "medium"


Lot = tuple[int, date]  # (usable quantity, expiry date)


def projected_waste(lots: list[Lot], avg_daily: float | None, today: date, horizon: date) -> int:
    """Units in lots expiring by `horizon` that FEFO consumption at `avg_daily` will not use in time."""
    rate = avg_daily or 0.0
    consumed_so_far = 0.0
    waste = 0
    for qty, expires in sorted(lots, key=lambda lot: lot[1]):
        # Everything consumed before this lot expires comes from earlier lots first, then this one.
        capacity = max(0.0, rate * (expires - today).days - consumed_so_far)
        used = min(float(qty), capacity)
        consumed_so_far += used
        if expires <= horizon:
            waste += math.ceil(qty - used - 1e-9)
    return waste


@dataclass
class Position:
    facility_id: uuid.UUID
    medicine_id: uuid.UUID
    usable: int = 0
    on_hand: int = 0
    blocked: int = 0
    expiring_units: int = 0
    projected_waste_units: int = 0  # units FEFO consumption will not use before they expire
    projected_waste_value: float = 0.0
    nearest_expiry: date | None = None
    avg_daily: float | None = None
    days_of_stock: float | None = None
    safety_stock: int = 0
    lead_time_demand: int = 0
    shortfall: int = 0
    surplus: int = 0
    risk: str = "unknown"
    confidence: dict = field(default_factory=dict)
    requires_verification: bool = False

    def as_dict(self) -> dict:
        return asdict(self)


_cache: dict = {}


def compute_positions(db: Session, today: date | None = None) -> dict[tuple[uuid.UUID, uuid.UUID], Position]:
    """Network-wide positions, batch-loaded (5 queries, no N+1) and cached per committed data version."""
    rules = get_rules(db)
    today = today or local_today()
    key = (hub.data_version, today, tuple(sorted(rules.items())), id(db.get_bind()))
    if _cache.get("key") == key:
        return _cache["value"]

    meds = {m.id: m for m in db.scalars(select(Medicine))}
    lookback = int(rules["lookback_days"])
    since = today - timedelta(days=lookback)
    demand = {
        (f, m): (q, n)
        for f, m, q, n in db.execute(
            select(
                ConsumptionDaily.facility_id,
                ConsumptionDaily.medicine_id,
                func.sum(ConsumptionDaily.quantity),
                func.count(),
            )
            .where(ConsumptionDaily.consumption_date > since, ConsumptionDaily.consumption_date <= today)
            .group_by(ConsumptionDaily.facility_id, ConsumptionDaily.medicine_id)
        )
    }

    pos: dict[tuple, Position] = {}

    def p(f, m) -> Position:
        if (f, m) not in pos:
            pos[(f, m)] = Position(f, m)
        return pos[(f, m)]

    horizon = today + timedelta(days=int(rules["expiry_horizon_days"]))
    lots: dict[tuple, list[tuple[int, date]]] = defaultdict(list)
    for b in db.scalars(select(MedicineBatch)):
        x = p(b.facility_id, b.medicine_id)
        x.on_hand += b.available_quantity
        if is_usable(b, today):
            lots[(b.facility_id, b.medicine_id)].append((b.available_quantity, b.expires_on))
            x.usable += b.available_quantity
            x.nearest_expiry = min(x.nearest_expiry or b.expires_on, b.expires_on)
            if b.expires_on <= horizon:
                x.expiring_units += b.available_quantity
        else:
            x.blocked += b.available_quantity
    for f, m in demand:
        p(f, m)

    # Ledger analysis per facility-medicine.
    txns = defaultdict(list)
    for row in db.execute(
        select(
            StockTransaction.facility_id,
            StockTransaction.medicine_id,
            StockTransaction.batch_id,
            StockTransaction.transaction_type,
            StockTransaction.quantity_delta,
            StockTransaction.occurred_at,
            StockTransaction.reason,
            StockTransaction.reference_id,
        )
    ):
        txns[(row.facility_id, row.medicine_id)].append(row)
    snaps: dict[tuple, InventorySnapshot] = {}
    for s in db.scalars(select(InventorySnapshot)):
        k = (s.facility_id, s.medicine_id)
        if k not in snaps or as_utc(s.recorded_at) > as_utc(snaps[k].recorded_at):
            snaps[k] = s

    now = utcnow()
    lead, safety_days = float(rules["lead_time_days"]), float(rules["safety_stock_days"])
    for k, x in pos.items():
        q, _n = demand.get(k, (0, 0))
        x.avg_daily = round(q / lookback, 3) if q else None
        if x.avg_daily:
            x.days_of_stock = round(x.usable / x.avg_daily, 1)
            x.safety_stock = math.ceil(x.avg_daily * safety_days)
            x.lead_time_demand = math.ceil(x.avg_daily * lead)
            x.shortfall = max(0, x.lead_time_demand + x.safety_stock - x.usable)
            x.surplus = max(0, x.usable - x.lead_time_demand - x.safety_stock)
        med = meds.get(k[1])
        x.projected_waste_units = projected_waste(lots[k], x.avg_daily, today, horizon)
        x.projected_waste_value = round(x.projected_waste_units * float(med.unit_cost), 2) if med else 0.0
        x.risk = classify_risk(x.usable, x.avg_daily, lead, x.shortfall, bool(med and med.ven_class == "vital"))

        rows = sorted(txns.get(k, []), key=lambda r: as_utc(r.occurred_at))
        seen, defects = set(), defaultdict(int)
        running, min_running = 0, 0
        for r in rows:
            sig = (r.batch_id, r.transaction_type, r.quantity_delta, as_utc(r.occurred_at))
            if sig in seen:
                defects["DUPLICATE_TRANSACTION"] += 1
            seen.add(sig)
            if r.transaction_type == "adjustment" and not (r.reason or "").strip():
                defects["UNEXPLAINED_ADJUSTMENT"] += 1
            if r.transaction_type in ("transfer_in", "transfer_out") and r.reference_id is None:
                defects["MISSING_REFERENCE"] += 1
            running += r.quantity_delta
            min_running = min(min_running, running)
        if min_running < 0:
            defects["NEGATIVE_RUNNING_BALANCE"] += 1
        if rows and running != x.on_hand:
            defects["LEDGER_MISMATCH"] += 1
        snap = snaps.get(k)
        fresh_h = variance = None
        if snap:
            at = as_utc(snap.recorded_at)
            fresh_h = (now - at).total_seconds() / 3600
            ledger_at = sum(r.quantity_delta for r in rows if as_utc(r.occurred_at) <= at)
            variance = abs(snap.snapshot_quantity - ledger_at) / max(ledger_at, 1)
        x.confidence = confidence_score(fresh_h, variance, dict(defects), float(rules["stale_after_hours"]))
        x.requires_verification = x.confidence["score"] < float(rules["confidence_threshold"])

    _cache.update(key=key, value=pos)
    return pos


def facility_status(positions: list[Position]) -> dict:
    """Coverage = share of medicines with known demand whose risk is low/medium. Critical risk caps at moderate."""
    known = [x for x in positions if x.risk != "unknown"]
    covered = sum(1 for x in known if x.risk in ("low", "medium"))
    pct = round(100 * covered / len(known)) if known else 100
    critical = sum(1 for x in known if x.risk == "critical")
    high = sum(1 for x in known if x.risk == "high")
    status = "healthy" if pct >= 80 else "moderate" if pct >= 50 else "at_risk"
    if critical and status == "healthy":
        status = "moderate"
    return {
        "coverage_pct": pct,
        "status": status,
        "critical": critical,
        "high": high,
        "low_confidence": sum(1 for x in positions if x.requires_verification),
    }


def get_or_404(db: Session, model, id_):
    obj = db.get(model, id_)
    if not obj:
        raise HTTPException(404, f"{model.__name__} not found")
    return obj


def record_consumption(db: Session, facility_id, medicine_id, qty: int, day: date, data_source: str = "app") -> None:
    row = db.scalar(
        select(ConsumptionDaily).where(
            ConsumptionDaily.facility_id == facility_id,
            ConsumptionDaily.medicine_id == medicine_id,
            ConsumptionDaily.consumption_date == day,
        )
    )
    if row:
        row.quantity += qty
    else:
        db.add(
            ConsumptionDaily(
                facility_id=facility_id,
                medicine_id=medicine_id,
                consumption_date=day,
                quantity=qty,
                data_source=data_source,
            )
        )


def issue_stock(
    db: Session,
    facility: Facility,
    medicine: Medicine,
    qty: int,
    actor_id,
    reason: str,
    source: str = "user_action",
    idempotency_key: str | None = None,
) -> list[StockTransaction]:
    """Dispense to patients/wards using FEFO. Caller commits."""
    today = local_today()
    batches = list(
        db.scalars(
            select(MedicineBatch)
            .where(MedicineBatch.facility_id == facility.id, MedicineBatch.medicine_id == medicine.id)
            .with_for_update()
        )
    )
    try:
        plan = fefo_allocate(batches, qty, today)
    except ValueError as e:
        raise HTTPException(409, str(e)) from e
    now, out = utcnow(), []
    for i, (b, take) in enumerate(plan):
        b.available_quantity -= take
        t = StockTransaction(
            facility_id=facility.id,
            medicine_id=medicine.id,
            batch_id=b.id,
            transaction_type="issue",
            quantity_delta=-take,
            actor_user_id=actor_id,
            reason=reason,
            idempotency_key=f"{idempotency_key}:{i}" if idempotency_key else None,
            occurred_at=now,
        )
        db.add(t)
        out.append(t)
    record_consumption(
        db, facility.id, medicine.id, qty, today, "synthetic_demo" if source == "demo_simulator" else "app"
    )
    emit(
        db,
        "inventory.updated",
        "inventory",
        medicine.id,
        {
            "medicine_id": str(medicine.id),
            "medicine": medicine.label,
            "facility": facility.name,
            "change": -qty,
            "kind": "issue",
            "batches": [b.batch_number for b, _ in plan],
        },
        facility_id=facility.id,
        source=source,
    )
    return out
