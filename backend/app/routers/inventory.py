import csv
import io
import uuid
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.events import audit, emit
from app.models import (
    AppUser,
    Facility,
    InventorySnapshot,
    Medicine,
    MedicineBatch,
    StockTransaction,
    Supplier,
    local_today,
    utcnow,
)
from app.security import assert_facility_access, current_user, require, scoped_facility_ids
from app.services.alerts import commit_and_sync
from app.services.inventory import block_reason, compute_positions, get_or_404, is_usable, issue_stock

router = APIRouter(prefix="/inventory", tags=["inventory"])
SEV = {"critical": 0, "high": 1, "medium": 2, "unknown": 3, "low": 4}


def _rows(db: Session, user: AppUser) -> list[dict]:
    scope = scoped_facility_ids(db, user)
    facs = {f.id: f for f in db.scalars(select(Facility))}
    meds = {m.id: m for m in db.scalars(select(Medicine))}
    out = []
    for (fid, mid), p in compute_positions(db).items():
        if scope is not None and fid not in scope:
            continue
        f, m = facs[fid], meds[mid]
        out.append(
            {
                **p.as_dict(),
                "facility_id": str(fid),
                "facility": f.name,
                "district": f.district,
                "medicine_id": str(mid),
                "medicine": m.label,
                "dosage_form": m.dosage_form,
                "category": m.category,
                "ven_class": m.ven_class,
                "storage": m.storage_requirement,
            }
        )
    return out


@router.get("")
def list_inventory(
    facility_id: uuid.UUID | None = None,
    medicine_id: uuid.UUID | None = None,
    category: str | None = None,
    risk: str | None = None,
    low_confidence: bool | None = None,
    q: str | None = Query(None, max_length=100),
    sort: Literal["risk", "medicine", "usable", "days_of_stock", "expiry", "confidence"] = "risk",
    order: Literal["asc", "desc"] = "asc",
    limit: int = Query(25, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    user: AppUser = Depends(current_user),
):
    rows = _rows(db, user)
    if facility_id:
        rows = [r for r in rows if r["facility_id"] == str(facility_id)]
    if medicine_id:
        rows = [r for r in rows if r["medicine_id"] == str(medicine_id)]
    if category:
        rows = [r for r in rows if r["category"] == category]
    if risk:
        rows = [r for r in rows if r["risk"] == risk]
    if low_confidence is not None:
        rows = [r for r in rows if r["requires_verification"] == low_confidence]
    if q:
        ql = q.lower()
        rows = [r for r in rows if ql in r["medicine"].lower() or ql in r["facility"].lower()]
    keys = {
        "risk": lambda r: (SEV.get(r["risk"], 9), r["days_of_stock"] if r["days_of_stock"] is not None else 1e9),
        "medicine": lambda r: r["medicine"],
        "usable": lambda r: r["usable"],
        "days_of_stock": lambda r: r["days_of_stock"] if r["days_of_stock"] is not None else 1e9,
        "expiry": lambda r: r["nearest_expiry"] or date.max,
        "confidence": lambda r: r["confidence"]["score"],
    }
    rows.sort(key=keys[sort], reverse=order == "desc")
    return {"items": rows[offset : offset + limit], "total": len(rows), "limit": limit, "offset": offset}


@router.get("/summary")
def summary(db: Session = Depends(get_db), user: AppUser = Depends(current_user)):
    rows = _rows(db, user)
    scope = scoped_facility_ids(db, user)
    today = local_today()
    stmt = select(MedicineBatch)
    if scope is not None:
        stmt = stmt.where(MedicineBatch.facility_id.in_(scope))
    timeline: dict[str, int] = {}
    near_expiry_batches = 0
    blocked = {"expired": 0, "quarantined": 0, "recalled": 0, "storage": 0}
    for b in db.scalars(stmt):
        reason = block_reason(b, today)
        if reason and b.available_quantity:
            blocked["storage" if reason.startswith("storage") else reason] += b.available_quantity
        if is_usable(b, today):
            if b.expires_on <= today + timedelta(days=30):
                near_expiry_batches += 1
            if b.expires_on <= today + timedelta(days=365):
                k = b.expires_on.strftime("%Y-%m")
                timeline[k] = timeline.get(k, 0) + b.available_quantity
    return {
        "usable_units": sum(r["usable"] for r in rows),
        "positions": len(rows),
        "medicines": len({r["medicine_id"] for r in rows}),
        "low_stock": sum(1 for r in rows if r["risk"] in ("critical", "high")),
        "near_expiry_batches": near_expiry_batches,
        "low_confidence": sum(1 for r in rows if r["requires_verification"]),
        "risk_distribution": {k: sum(1 for r in rows if r["risk"] == k) for k in SEV},
        "blocked_units": blocked,
        "expiry_timeline": [{"month": k, "units": v} for k, v in sorted(timeline.items())],
        "categories": sorted({r["category"] for r in rows if r["category"]}),
    }


@router.get("/batches")
def batches(
    facility_id: uuid.UUID, medicine_id: uuid.UUID, db: Session = Depends(get_db), user: AppUser = Depends(current_user)
):
    assert_facility_access(db, user, facility_id)
    today = local_today()
    rows = db.scalars(
        select(MedicineBatch)
        .where(MedicineBatch.facility_id == facility_id, MedicineBatch.medicine_id == medicine_id)
        .order_by(MedicineBatch.expires_on, MedicineBatch.batch_number)
    ).all()
    sup = {s.id: s.name for s in db.scalars(select(Supplier))}
    rank = 0
    out = []
    for b in rows:
        usable = is_usable(b, today)
        rank += usable
        out.append(
            {
                "id": str(b.id),
                "batch_number": b.batch_number,
                "supplier": sup.get(b.supplier_id),
                "received_quantity": b.received_quantity,
                "available_quantity": b.available_quantity,
                "manufactured_on": b.manufactured_on,
                "expires_on": b.expires_on,
                "days_to_expiry": (b.expires_on - today).days,
                "quarantine_status": b.quarantine_status,
                "storage_status": b.storage_status,
                "usable": usable,
                "block_reason": block_reason(b, today),
                "fefo_rank": rank if usable else None,
            }
        )
    return out


@router.get("/transactions")
def transactions(
    facility_id: uuid.UUID,
    medicine_id: uuid.UUID | None = None,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    user: AppUser = Depends(current_user),
):
    assert_facility_access(db, user, facility_id)
    stmt = select(StockTransaction).where(StockTransaction.facility_id == facility_id)
    if medicine_id:
        stmt = stmt.where(StockTransaction.medicine_id == medicine_id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    bn = {
        b.id: b.batch_number for b in db.scalars(select(MedicineBatch).where(MedicineBatch.facility_id == facility_id))
    }
    rows = db.scalars(stmt.order_by(StockTransaction.occurred_at.desc()).limit(limit).offset(offset))
    return {
        "total": total,
        "items": [
            {
                "id": str(t.id),
                "type": t.transaction_type,
                "quantity_delta": t.quantity_delta,
                "batch_number": bn.get(t.batch_id),
                "reason": t.reason,
                "reference_type": t.reference_type,
                "reference_id": str(t.reference_id) if t.reference_id else None,
                "occurred_at": t.occurred_at,
            }
            for t in rows
        ],
    }


class ReceiptIn(BaseModel):
    facility_id: uuid.UUID
    medicine_id: uuid.UUID
    supplier_id: uuid.UUID | None = None
    batch_number: str = Field(min_length=2, max_length=60, pattern=r"^[A-Za-z0-9\-_/]+$")
    quantity: int = Field(gt=0, le=1_000_000)
    expires_on: date
    manufactured_on: date | None = None


@router.post("/receipts", status_code=201)
def receive(
    body: ReceiptIn,
    idempotency_key: str | None = Header(None, max_length=100),
    db: Session = Depends(get_db),
    user: AppUser = Depends(require("inventory:write")),
):
    assert_facility_access(db, user, body.facility_id)
    if idempotency_key and db.scalar(
        select(StockTransaction.id).where(StockTransaction.idempotency_key == idempotency_key)
    ):
        return {"status": "duplicate_ignored"}
    if body.expires_on <= local_today():
        raise HTTPException(422, "Cannot receive an already-expired batch")
    f, m = get_or_404(db, Facility, body.facility_id), get_or_404(db, Medicine, body.medicine_id)
    if db.scalar(
        select(MedicineBatch.id).where(
            MedicineBatch.facility_id == f.id,
            MedicineBatch.medicine_id == m.id,
            MedicineBatch.batch_number == body.batch_number,
        )
    ):
        raise HTTPException(409, "Batch number already exists at this facility")
    b = MedicineBatch(
        facility_id=f.id,
        medicine_id=m.id,
        supplier_id=body.supplier_id,
        batch_number=body.batch_number,
        received_quantity=body.quantity,
        available_quantity=body.quantity,
        expires_on=body.expires_on,
        manufactured_on=body.manufactured_on,
    )
    db.add(b)
    db.flush()
    db.add(
        StockTransaction(
            facility_id=f.id,
            medicine_id=m.id,
            batch_id=b.id,
            transaction_type="receipt",
            quantity_delta=body.quantity,
            actor_user_id=user.id,
            reason="Goods receipt",
            idempotency_key=idempotency_key,
            reference_type="manual_receipt",
        )
    )
    audit(db, user, "inventory.receipt", "batch", b.id, f.id, after=body.model_dump())
    emit(
        db,
        "inventory.updated",
        "inventory",
        m.id,
        {"medicine": m.label, "facility": f.name, "change": body.quantity, "kind": "receipt"},
        f.id,
    )
    commit_and_sync(db)
    return {"batch_id": str(b.id)}


class IssueIn(BaseModel):
    facility_id: uuid.UUID
    medicine_id: uuid.UUID
    quantity: int = Field(gt=0, le=100_000)
    reason: str = Field(default="Dispensed", min_length=3, max_length=200)


@router.post("/issues", status_code=201)
def issue(
    body: IssueIn,
    idempotency_key: str | None = Header(None, max_length=100),
    db: Session = Depends(get_db),
    user: AppUser = Depends(require("inventory:write")),
):
    assert_facility_access(db, user, body.facility_id)
    if idempotency_key and db.scalar(
        select(StockTransaction.id).where(StockTransaction.idempotency_key == f"{idempotency_key}:0")
    ):
        return {"status": "duplicate_ignored"}
    f, m = get_or_404(db, Facility, body.facility_id), get_or_404(db, Medicine, body.medicine_id)
    txns = issue_stock(db, f, m, body.quantity, user.id, body.reason, idempotency_key=idempotency_key)
    audit(db, user, "inventory.issue", "inventory", m.id, f.id, after=body.model_dump())
    commit_and_sync(db)
    return {"transactions": len(txns)}


class AdjustIn(BaseModel):
    batch_id: uuid.UUID
    quantity_delta: int = Field(ge=-100_000, le=100_000)
    reason: str = Field(min_length=5, max_length=300)


@router.post("/adjustments", status_code=201)
def adjust(body: AdjustIn, db: Session = Depends(get_db), user: AppUser = Depends(require("inventory:write"))):
    if body.quantity_delta == 0:
        raise HTTPException(422, "Adjustment quantity cannot be zero")
    b = get_or_404(db, MedicineBatch, body.batch_id)
    assert_facility_access(db, user, b.facility_id)
    if b.available_quantity + body.quantity_delta < 0:
        raise HTTPException(409, "Adjustment would make batch quantity negative")
    before = b.available_quantity
    b.available_quantity += body.quantity_delta
    db.add(
        StockTransaction(
            facility_id=b.facility_id,
            medicine_id=b.medicine_id,
            batch_id=b.id,
            transaction_type="adjustment",
            quantity_delta=body.quantity_delta,
            actor_user_id=user.id,
            reason=body.reason,
        )
    )
    audit(
        db,
        user,
        "inventory.adjustment",
        "batch",
        b.id,
        b.facility_id,
        before={"available": before},
        after={"available": b.available_quantity},
        reason=body.reason,
    )
    emit(
        db,
        "inventory.updated",
        "inventory",
        b.medicine_id,
        {"change": body.quantity_delta, "kind": "adjustment", "batch": b.batch_number},
        b.facility_id,
    )
    commit_and_sync(db)
    return {"available_quantity": b.available_quantity}


class BatchStatusIn(BaseModel):
    quarantine_status: Literal["clear", "quarantined", "recalled"]
    reason: str = Field(min_length=5, max_length=300)


@router.post("/batches/{batch_id}/status")
def batch_status(
    batch_id: uuid.UUID,
    body: BatchStatusIn,
    db: Session = Depends(get_db),
    user: AppUser = Depends(require("inventory:write")),
):
    b = get_or_404(db, MedicineBatch, batch_id)
    assert_facility_access(db, user, b.facility_id)
    if b.quarantine_status == "recalled" and body.quarantine_status != "recalled":
        raise HTTPException(409, "Recalled batches cannot be released")
    before = b.quarantine_status
    b.quarantine_status = body.quarantine_status
    kind = {"clear": "release", "quarantined": "quarantine", "recalled": "recall"}[body.quarantine_status]
    db.add(
        StockTransaction(
            facility_id=b.facility_id,
            medicine_id=b.medicine_id,
            batch_id=b.id,
            transaction_type=kind,
            quantity_delta=0,
            actor_user_id=user.id,
            reason=body.reason,
        )
    )
    audit(
        db,
        user,
        f"inventory.{kind}",
        "batch",
        b.id,
        b.facility_id,
        before={"status": before},
        after={"status": b.quarantine_status},
        reason=body.reason,
    )
    emit(db, "inventory.updated", "inventory", b.medicine_id, {"kind": kind, "batch": b.batch_number}, b.facility_id)
    commit_and_sync(db)
    return {"quarantine_status": b.quarantine_status}


class ReconcileIn(BaseModel):
    facility_id: uuid.UUID
    medicine_id: uuid.UUID
    counted_quantity: int = Field(ge=0, le=10_000_000)
    apply_adjustment: bool = False
    reason: str = Field(default="Physical count", min_length=3, max_length=300)


@router.post("/reconcile")
def reconcile(
    body: ReconcileIn, db: Session = Depends(get_db), user: AppUser = Depends(require("inventory:reconcile"))
):
    """Record a physical count. Optionally post a reasoned adjustment so the ledger matches the count."""
    assert_facility_access(db, user, body.facility_id)
    f, m = get_or_404(db, Facility, body.facility_id), get_or_404(db, Medicine, body.medicine_id)
    batches = db.scalars(
        select(MedicineBatch)
        .where(MedicineBatch.facility_id == f.id, MedicineBatch.medicine_id == m.id)
        .order_by(MedicineBatch.expires_on)
        .with_for_update()
    ).all()
    ledger = sum(b.available_quantity for b in batches)
    diff = body.counted_quantity - ledger
    now = utcnow()
    if body.apply_adjustment and diff:
        if not batches:
            raise HTTPException(409, "No batch to adjust; record a receipt instead")
        remaining = diff
        # losses are taken FEFO; gains go to the latest-expiring batch
        for b in batches if diff < 0 else reversed(batches):
            if remaining == 0:
                break
            delta = remaining if remaining > 0 else -min(b.available_quantity, -remaining)
            if delta == 0:
                continue
            b.available_quantity += delta
            remaining -= delta
            db.add(
                StockTransaction(
                    facility_id=f.id,
                    medicine_id=m.id,
                    batch_id=b.id,
                    transaction_type="adjustment",
                    quantity_delta=delta,
                    actor_user_id=user.id,
                    occurred_at=now,
                    reason=f"Reconciliation: {body.reason}",
                )
            )
    db.add(
        InventorySnapshot(
            facility_id=f.id,
            medicine_id=m.id,
            snapshot_quantity=body.counted_quantity,
            recorded_at=now,
            source="physical_count",
            verified_by=user.id,
        )
    )
    audit(
        db,
        user,
        "inventory.reconciled",
        "inventory",
        m.id,
        f.id,
        before={"ledger": ledger},
        after={"counted": body.counted_quantity, "adjusted": body.apply_adjustment},
        reason=body.reason,
    )
    emit(
        db,
        "inventory.updated",
        "inventory",
        m.id,
        {"kind": "reconciliation", "medicine": m.label, "facility": f.name, "variance": diff},
        f.id,
    )
    commit_and_sync(db)
    p = compute_positions(db).get((f.id, m.id))
    return {
        "ledger_before": ledger,
        "counted": body.counted_quantity,
        "variance": diff,
        "confidence": p.confidence if p else None,
    }


@router.get("/export.csv")
def export_csv(db: Session = Depends(get_db), user: AppUser = Depends(require("reports:export"))):
    rows = _rows(db, user)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(
        [
            "facility",
            "district",
            "medicine",
            "category",
            "ven",
            "usable",
            "blocked",
            "avg_daily",
            "days_of_stock",
            "safety_stock",
            "shortfall",
            "surplus",
            "risk",
            "confidence",
            "confidence_reasons",
            "data_source",
        ]
    )
    for r in rows:
        w.writerow(
            [
                r["facility"],
                r["district"],
                r["medicine"],
                r["category"],
                r["ven_class"],
                r["usable"],
                r["blocked"],
                r["avg_daily"],
                r["days_of_stock"],
                r["safety_stock"],
                r["shortfall"],
                r["surplus"],
                r["risk"],
                r["confidence"]["score"],
                "|".join(r["confidence"]["reasons"]),
                "synthetic_demo",
            ]
        )
    audit(db, user, "report.exported", "report", None, after={"type": "inventory_csv", "rows": len(rows)})
    db.commit()
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=aushadhi_inventory.csv"},
    )
