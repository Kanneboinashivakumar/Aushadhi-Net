import uuid
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.events import audit, emit
from app.models import (
    AppUser,
    Facility,
    Medicine,
    MedicineBatch,
    PurchaseOrder,
    PurchaseOrderItem,
    StockTransaction,
    Supplier,
    SupplierQuote,
    TransferProposal,
    local_today,
    utcnow,
)
from app.security import assert_facility_access, current_user, require
from app.services.alerts import commit_and_sync
from app.services.inventory import compute_positions, get_or_404
from app.services.procurement import net_requirement, supplier_score
from app.services.rules import get_rules

router = APIRouter(tags=["procurement"])
OPEN_PO = ("draft", "pending_approval", "approved", "ordered", "partially_received")


def _suppliers(db: Session) -> dict[uuid.UUID, dict]:
    sups = db.scalars(select(Supplier)).all()
    max_lead = max((float(s.average_lead_time_days) for s in sups), default=1)
    po_counts = dict(
        db.execute(select(PurchaseOrder.supplier_id, func.count()).group_by(PurchaseOrder.supplier_id)).all()
    )
    return {
        s.id: {
            "id": str(s.id),
            "code": s.code,
            "name": s.name,
            "contact_email": s.contact_email,
            "average_lead_time_days": float(s.average_lead_time_days),
            "on_time_delivery_rate": float(s.on_time_delivery_rate),
            "quality_score": float(s.quality_score),
            "score": supplier_score(
                float(s.on_time_delivery_rate), float(s.quality_score), float(s.average_lead_time_days), max_lead
            ),
            "purchase_orders": po_counts.get(s.id, 0),
            "data_source": s.data_source,
        }
        for s in sups
    }


@router.get("/suppliers")
def suppliers(db: Session = Depends(get_db), _: AppUser = Depends(current_user)):
    return sorted(_suppliers(db).values(), key=lambda s: -s["score"])


@router.get("/procurement/recommendations")
def recommendations(
    facility_id: uuid.UUID | None = None, db: Session = Depends(get_db), _: AppUser = Depends(current_user)
):
    rules = get_rules(db)
    sups = _suppliers(db)
    facs = {f.id: f for f in db.scalars(select(Facility))}
    meds = {m.id: m for m in db.scalars(select(Medicine))}
    quotes: dict[uuid.UUID, list[SupplierQuote]] = {}
    for q in db.scalars(select(SupplierQuote).where(SupplierQuote.valid_until >= local_today())):
        quotes.setdefault(q.medicine_id, []).append(q)
    pipeline: dict[tuple, int] = {}
    for po in db.scalars(select(PurchaseOrder).where(PurchaseOrder.status.in_(OPEN_PO))).unique():
        for it in po.items:
            k = (po.facility_id, it.medicine_id)
            pipeline[k] = pipeline.get(k, 0) + it.quantity
    for t in db.scalars(
        select(TransferProposal).where(TransferProposal.status.in_(("approved", "in_transit")))
    ).unique():
        k = (t.destination_facility_id, t.medicine_id)
        pipeline[k] = pipeline.get(k, 0) + (t.approved_quantity or 0)
    out = []
    for (fid, mid), p in compute_positions(db).items():
        if facility_id and fid != facility_id:
            continue
        qs = quotes.get(mid, [])
        if not qs:
            continue
        ranked = sorted(qs, key=lambda q: (-sups[q.supplier_id]["score"], float(q.unit_price)))
        best = ranked[0]
        req = net_requirement(
            p.avg_daily,
            p.usable,
            p.safety_stock,
            pipeline.get((fid, mid), 0),
            best.lead_time_days,
            float(rules["review_period_days"]),
            best.min_order_qty,
        )
        if not req["recommend"]:
            continue
        m = meds[mid]
        out.append(
            {
                "facility_id": str(fid),
                "facility": facs[fid].name,
                "medicine_id": str(mid),
                "medicine": m.label,
                "ven_class": m.ven_class,
                "risk": p.risk,
                "usable": p.usable,
                "avg_daily": p.avg_daily,
                "pipeline_units": pipeline.get((fid, mid), 0),
                **req,
                "supplier": {
                    "id": str(best.supplier_id),
                    "name": sups[best.supplier_id]["name"],
                    "score": sups[best.supplier_id]["score"],
                    "unit_price": float(best.unit_price),
                    "lead_time_days": best.lead_time_days,
                },
                "estimated_cost": round(req["quantity"] * float(best.unit_price), 2),
                "alternatives": [
                    {
                        "supplier_id": str(q.supplier_id),
                        "name": sups[q.supplier_id]["name"],
                        "score": sups[q.supplier_id]["score"],
                        "unit_price": float(q.unit_price),
                        "lead_time_days": q.lead_time_days,
                        "min_order_qty": q.min_order_qty,
                    }
                    for q in ranked
                ],
            }
        )
    order = {"critical": 0, "high": 1, "medium": 2, "low": 3, "unknown": 4}
    out.sort(key=lambda r: (order[r["risk"]], -r["quantity"]))
    return {
        "items": out,
        "assumptions": {
            "policy": "(s,S): reorder when usable + pipeline < ceil(demand x supplier lead time) + safety stock",
            "review_period_days": rules["review_period_days"],
            "safety_stock_days": rules["safety_stock_days"],
            "pipeline": "open purchase orders + approved/in-transit inbound transfers",
            "supplier_score": "0.5 on-time + 0.3 quality + 0.2 lead-time (relative)",
        },
    }


def po_out(po: PurchaseOrder) -> dict:
    return {
        "id": str(po.id),
        "po_number": po.po_number,
        "status": po.status,
        "supplier": {"id": str(po.supplier.id), "name": po.supplier.name},
        "facility": {"id": str(po.facility.id), "name": po.facility.name},
        "total_amount": float(po.total_amount or 0),
        "expected_delivery_date": po.expected_delivery_date,
        "created_at": po.created_at,
        "created_by": str(po.created_by) if po.created_by else None,
        "approved_by": str(po.approved_by) if po.approved_by else None,
        "items": [
            {
                "medicine_id": str(i.medicine_id),
                "medicine": i.medicine.label,
                "quantity": i.quantity,
                "unit_price": float(i.unit_price),
            }
            for i in po.items
        ],
    }


@router.get("/purchase-orders")
def list_pos(
    status: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    _: AppUser = Depends(current_user),
):
    stmt = select(PurchaseOrder)
    if status:
        stmt = stmt.where(PurchaseOrder.status.in_(status.split(",")))
    return [
        po_out(p)
        for p in db.scalars(stmt.order_by(PurchaseOrder.created_at.desc()).limit(limit).offset(offset)).unique()
    ]


class POItemIn(BaseModel):
    medicine_id: uuid.UUID
    quantity: int = Field(gt=0, le=10_000_000)


class POIn(BaseModel):
    facility_id: uuid.UUID
    supplier_id: uuid.UUID
    items: list[POItemIn] = Field(min_length=1, max_length=50)


@router.post("/purchase-orders", status_code=201)
def create_po(
    body: POIn,
    idempotency_key: str | None = Header(None, max_length=100),
    db: Session = Depends(get_db),
    user: AppUser = Depends(require("procurement:write")),
):
    if idempotency_key:
        existing = db.scalar(select(PurchaseOrder).where(PurchaseOrder.idempotency_key == idempotency_key))
        if existing:
            return po_out(existing)
    f = get_or_404(db, Facility, body.facility_id)
    s = get_or_404(db, Supplier, body.supplier_id)
    items, total, lead = [], 0.0, 0
    for it in body.items:
        q = db.scalar(
            select(SupplierQuote).where(SupplierQuote.supplier_id == s.id, SupplierQuote.medicine_id == it.medicine_id)
        )
        if not q:
            raise HTTPException(422, f"Supplier has no valid quote for medicine {it.medicine_id}")
        if it.quantity < q.min_order_qty:
            raise HTTPException(422, f"Quantity below supplier minimum order quantity ({q.min_order_qty})")
        items.append(PurchaseOrderItem(medicine_id=it.medicine_id, quantity=it.quantity, unit_price=q.unit_price))
        total += it.quantity * float(q.unit_price)
        lead = max(lead, q.lead_time_days)
    n = db.scalar(select(func.count()).select_from(PurchaseOrder)) + 1
    po = PurchaseOrder(
        po_number=f"PO-{utcnow():%Y%m%d}-{n:04d}",
        supplier_id=s.id,
        facility_id=f.id,
        status="pending_approval",
        total_amount=round(total, 2),
        expected_delivery_date=local_today() + timedelta(days=lead),
        created_by=user.id,
        idempotency_key=idempotency_key,
        items=items,
    )
    db.add(po)
    db.flush()
    audit(
        db,
        user,
        "purchase_order.created",
        "purchase_order",
        po.id,
        f.id,
        after={"po_number": po.po_number, "total": po.total_amount},
    )
    emit(
        db,
        "purchase_order.created",
        "purchase_order",
        po.id,
        {"po_number": po.po_number, "facility": f.name, "supplier": s.name, "status": po.status},
        f.id,
    )
    db.commit()
    db.refresh(po)
    return po_out(po)


@router.post("/purchase-orders/{po_id}/approve")
def approve_po(
    po_id: uuid.UUID, db: Session = Depends(get_db), user: AppUser = Depends(require("procurement:approve"))
):
    po = get_or_404(db, PurchaseOrder, po_id)
    assert_facility_access(db, user, po.facility_id)
    if po.status != "pending_approval":
        raise HTTPException(409, f"PO is {po.status}")
    if po.created_by == user.id:
        raise HTTPException(403, "Four-eyes rule: the creator of a purchase order cannot approve it")
    po.status, po.approved_by = "approved", user.id
    audit(
        db,
        user,
        "purchase_order.approved",
        "purchase_order",
        po.id,
        po.facility_id,
        before={"status": "pending_approval"},
        after={"status": "approved"},
    )
    emit(
        db,
        "purchase_order.approved",
        "purchase_order",
        po.id,
        {"po_number": po.po_number, "status": "approved"},
        po.facility_id,
    )
    db.commit()
    return po_out(po)


class POStatusIn(BaseModel):
    status: Literal["ordered", "received", "cancelled"]
    expires_on: date | None = None  # required when receiving: from the supplier's certificate of analysis
    reason: str | None = Field(default=None, max_length=300)


ALLOWED = {
    "approved": {"ordered", "cancelled"},
    "ordered": {"received", "cancelled"},
    "pending_approval": {"cancelled"},
    "draft": {"cancelled"},
}


@router.patch("/purchase-orders/{po_id}/status")
def po_status(
    po_id: uuid.UUID,
    body: POStatusIn,
    db: Session = Depends(get_db),
    user: AppUser = Depends(require("procurement:write")),
):
    po = get_or_404(db, PurchaseOrder, po_id)
    if body.status not in ALLOWED.get(po.status, set()):
        raise HTTPException(409, f"Cannot move PO from {po.status} to {body.status}")
    before = po.status
    if body.status == "received":
        if not body.expires_on or body.expires_on <= local_today():
            raise HTTPException(422, "A future batch expiry date is required to receive goods")
        for i, it in enumerate(po.items):
            b = MedicineBatch(
                facility_id=po.facility_id,
                medicine_id=it.medicine_id,
                supplier_id=po.supplier_id,
                batch_number=f"{po.po_number}-{i + 1}",
                received_quantity=it.quantity,
                available_quantity=it.quantity,
                expires_on=body.expires_on,
            )
            db.add(b)
            db.flush()
            db.add(
                StockTransaction(
                    facility_id=po.facility_id,
                    medicine_id=it.medicine_id,
                    batch_id=b.id,
                    transaction_type="receipt",
                    quantity_delta=it.quantity,
                    reference_type="purchase_order",
                    reference_id=po.id,
                    actor_user_id=user.id,
                    reason=f"Receipt against {po.po_number}",
                )
            )
            emit(
                db,
                "inventory.updated",
                "inventory",
                it.medicine_id,
                {"kind": "receipt", "medicine": it.medicine.label, "facility": po.facility.name, "change": it.quantity},
                po.facility_id,
            )
    po.status = body.status
    audit(
        db,
        user,
        f"purchase_order.{body.status}",
        "purchase_order",
        po.id,
        po.facility_id,
        before={"status": before},
        after={"status": body.status},
        reason=body.reason,
    )
    emit(
        db,
        "purchase_order.status_changed",
        "purchase_order",
        po.id,
        {"po_number": po.po_number, "status": body.status},
        po.facility_id,
    )
    commit_and_sync(db)
    return po_out(po)
