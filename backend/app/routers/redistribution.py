import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.events import audit, emit
from app.models import (
    AppUser,
    Facility,
    Medicine,
    MedicineBatch,
    StockTransaction,
    TransferBatch,
    TransferProposal,
    local_today,
    utcnow,
)
from app.security import assert_facility_access, current_user, require, scoped_facility_ids
from app.services.alerts import commit_and_sync
from app.services.expiry import rescue_limits, rescue_opportunities
from app.services.inventory import compute_positions, get_or_404
from app.services.redistribution import (
    haversine_km,
    optimise,
    priority_label,
    proposal_dict,
    validate_transfer,
)
from app.services.rules import get_rules

router = APIRouter(tags=["redistribution"])


class OptimiseIn(BaseModel):
    medicine_ids: list[uuid.UUID] | None = Field(default=None, max_length=50)


def _event(db, p: TransferProposal, kind: str, extra: dict | None = None):
    payload = {
        "medicine": p.medicine.label,
        "from": p.source.name,
        "to": p.destination.name,
        "quantity": p.approved_quantity or p.proposed_quantity,
        "status": p.status,
        **(extra or {}),
    }
    emit(db, f"transfer.{kind}", "transfer", p.id, payload, p.destination_facility_id)


@router.post("/redistribution/optimise", status_code=201)
def run_optimise(
    body: OptimiseIn,
    idempotency_key: str | None = Header(None, max_length=90),
    db: Session = Depends(get_db),
    user: AppUser = Depends(require("transfer:propose")),
):
    if idempotency_key:
        existing = db.scalars(
            select(TransferProposal).where(TransferProposal.idempotency_key.like(f"{idempotency_key}:%"))
        ).all()
        if existing:
            return {"proposals": [proposal_dict(p) for p in existing], "superseded": 0, "idempotent_replay": True}
    today = local_today()
    specs = optimise(db, compute_positions(db), get_rules(db), today, body.medicine_ids)
    # Supersede earlier un-reviewed optimiser output so the queue reflects the current state.
    stale = [
        p
        for p in db.scalars(select(TransferProposal).where(TransferProposal.status == "proposed"))
        if p.rationale.get("origin") == "optimiser" and (not body.medicine_ids or p.medicine_id in body.medicine_ids)
    ]
    for p in stale:
        p.status = "cancelled"
        p.rationale = {**p.rationale, "cancelled_reason": "superseded by a newer optimisation run"}
    created = []
    for i, s in enumerate(specs):
        p = TransferProposal(
            medicine_id=s["medicine"].id,
            source_facility_id=s["source"].id,
            destination_facility_id=s["destination"].id,
            proposed_quantity=s["quantity"],
            priority=s["priority"],
            requires_verification=s["requires_verification"],
            constraints_json=s["constraints"],
            rationale=s["rationale"],
            created_by=user.id,
            idempotency_key=f"{idempotency_key}:{i}" if idempotency_key else None,
        )
        db.add(p)
        db.flush()
        db.refresh(p)
        _event(db, p, "proposed")
        created.append(p)
    audit(
        db,
        user,
        "redistribution.optimised",
        "transfer",
        None,
        after={"proposals": len(created), "superseded": len(stale)},
    )
    commit_and_sync(db)
    return {"proposals": [proposal_dict(p) for p in created], "superseded": len(stale)}


@router.get("/redistribution/proposals")
def list_proposals(
    status: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    user: AppUser = Depends(current_user),
):
    stmt = select(TransferProposal)
    if status:
        stmt = stmt.where(TransferProposal.status.in_(status.split(",")))
    scope = scoped_facility_ids(db, user)
    if scope is not None:
        stmt = stmt.where(
            or_(TransferProposal.source_facility_id.in_(scope), TransferProposal.destination_facility_id.in_(scope))
        )
    rows = db.scalars(stmt.order_by(TransferProposal.created_at.desc()).limit(limit).offset(offset)).unique()
    return [proposal_dict(p) for p in rows]


@router.get("/redistribution/summary")
def summary(db: Session = Depends(get_db), _: AppUser = Depends(current_user)):
    rows = db.scalars(select(TransferProposal)).unique().all()
    proposed = [p for p in rows if p.status == "proposed"]
    pos = compute_positions(db)
    total_short = sum(p.shortfall for p in pos.values() if p.risk in ("critical", "high", "medium"))
    covered = sum(p.proposed_quantity for p in proposed) + sum(
        (p.approved_quantity or 0) for p in rows if p.status in ("approved", "in_transit")
    )
    received = [p for p in rows if p.status == "received" and p.approved_quantity]
    return {
        "open_proposals": len(proposed),
        "units_reallocatable": sum(p.proposed_quantity for p in proposed),
        "active_transfers": sum(1 for p in rows if p.status in ("approved", "in_transit")),
        "completed_transfers": len(received),
        "shortfall_units": total_short,
        "shortfall_covered_pct": round(100 * min(covered, total_short) / total_short) if total_short else 100,
        "transfer_fulfilment_pct": round(
            100 * sum(p.received_quantity or 0 for p in received) / sum(p.approved_quantity for p in received)
        )
        if received
        else None,
    }


class ManualIn(BaseModel):
    medicine_id: uuid.UUID
    source_facility_id: uuid.UUID
    destination_facility_id: uuid.UUID
    quantity: int = Field(gt=0, le=1_000_000)
    purpose: Literal["shortage", "expiry_rescue"] = "shortage"
    note: str | None = Field(default=None, max_length=300)


def _batches(db: Session, facility_id: uuid.UUID, medicine_id: uuid.UUID) -> list[MedicineBatch]:
    stmt = select(MedicineBatch).where(
        MedicineBatch.facility_id == facility_id, MedicineBatch.medicine_id == medicine_id
    )
    return list(db.scalars(stmt))


def _validate(db: Session, med: Medicine, src: Facility, dst: Facility, qty: int, purpose: str = "shortage"):
    pos, rules, today = compute_positions(db), get_rules(db), local_today()
    donor, recipient = pos.get((src.id, med.id)), pos.get((dst.id, med.id))
    donor_batches = _batches(db, src.id, med.id)
    rescue = None
    if purpose == "expiry_rescue":
        km = haversine_km(src.latitude, src.longitude, dst.latitude, dst.longitude)
        rescue = rescue_limits(donor, donor_batches, recipient, _batches(db, dst.id, med.id), km, rules, today)
    return validate_transfer(med, src, dst, qty, donor, recipient, donor_batches, rules, today, rescue)


@router.get("/redistribution/expiry-rescue")
def expiry_rescue(db: Session = Depends(get_db), user: AppUser = Depends(current_user)):
    """Positions whose stock will expire before use, with facilities that can consume it in time."""
    rows = rescue_opportunities(db)
    scope = scoped_facility_ids(db, user)
    if scope is not None:
        allowed = {str(f) for f in scope}
        rows = [r for r in rows if r["facility_id"] in allowed]
    return rows


@router.post("/redistribution/check")
def check(body: ManualIn, db: Session = Depends(get_db), _: AppUser = Depends(current_user)):
    """Dry-run the hard constraints for a manual transfer plan (no write)."""
    med = get_or_404(db, Medicine, body.medicine_id)
    c, v = _validate(
        db,
        med,
        get_or_404(db, Facility, body.source_facility_id),
        get_or_404(db, Facility, body.destination_facility_id),
        body.quantity,
        body.purpose,
    )
    return {"feasible": not v, "constraints": c}


@router.post("/redistribution/proposals", status_code=201)
def create_manual(
    body: ManualIn,
    idempotency_key: str | None = Header(None, max_length=100),
    db: Session = Depends(get_db),
    user: AppUser = Depends(require("transfer:propose")),
):
    if idempotency_key:
        existing = db.scalar(select(TransferProposal).where(TransferProposal.idempotency_key == idempotency_key))
        if existing:
            return proposal_dict(existing)
    med = get_or_404(db, Medicine, body.medicine_id)
    src = get_or_404(db, Facility, body.source_facility_id)
    dst = get_or_404(db, Facility, body.destination_facility_id)
    scope = scoped_facility_ids(db, user)
    if scope is not None and src.id not in scope and dst.id not in scope:  # requester must be a party
        raise HTTPException(403, "Facility is outside your access scope")
    constraints, violations = _validate(db, med, src, dst, body.quantity, body.purpose)
    if violations:
        raise HTTPException(
            422, {"message": "Transfer violates hard constraints", "violations": violations, "constraints": constraints}
        )
    recipient = compute_positions(db)[(dst.id, med.id)]
    rescue = body.purpose == "expiry_rescue"
    summary = (
        f"Expiry rescue: {body.quantity} units of {med.label} that would expire unused at {src.name} "
        f"go to {dst.name}, which will consume them before expiry."
        if rescue
        else f"Manual request: {body.quantity} units of {med.label} from {src.name} to {dst.name}."
    )
    p = TransferProposal(
        medicine_id=med.id,
        source_facility_id=src.id,
        destination_facility_id=dst.id,
        proposed_quantity=body.quantity,
        priority="medium" if rescue else priority_label(recipient.risk),
        requires_verification=recipient.requires_verification,
        constraints_json=constraints,
        created_by=user.id,
        idempotency_key=idempotency_key,
        rationale={
            "origin": "manual",
            "purpose": body.purpose,
            "note": body.note,
            "summary": summary,
        },
    )
    db.add(p)
    db.flush()
    db.refresh(p)
    _event(db, p, "proposed")
    audit(db, user, "transfer.proposed", "transfer", p.id, src.id, after={"quantity": body.quantity})
    commit_and_sync(db)
    return proposal_dict(p)


class ApproveIn(BaseModel):
    approved_quantity: int | None = Field(default=None, gt=0)
    verification_confirmed: bool = False
    note: str | None = Field(default=None, max_length=300)


@router.post("/redistribution/proposals/{pid}/approve")
def approve(
    pid: uuid.UUID, body: ApproveIn, db: Session = Depends(get_db), user: AppUser = Depends(require("transfer:approve"))
):
    p = get_or_404(db, TransferProposal, pid)
    assert_facility_access(db, user, p.source_facility_id)  # donor-side authority approves release of stock
    if p.status != "proposed":
        raise HTTPException(409, f"Proposal is {p.status}, not awaiting approval")
    if p.rationale.get("origin") == "manual" and p.created_by == user.id:
        raise HTTPException(403, "Four-eyes rule: a manual request must be approved by a different user")
    if p.requires_verification and not body.verification_confirmed:
        raise HTTPException(409, "Low data confidence: confirm physical verification before approving")
    qty = body.approved_quantity or p.proposed_quantity
    if qty > p.proposed_quantity:
        raise HTTPException(422, "Approved quantity cannot exceed proposed quantity")
    purpose = p.rationale.get("purpose", "shortage")
    constraints, violations = _validate(db, p.medicine, p.source, p.destination, qty, purpose)
    if violations:  # stock may have changed since the proposal was generated
        raise HTTPException(
            409,
            {
                "message": "Constraints no longer satisfied; re-run optimisation",
                "violations": violations,
                "constraints": constraints,
            },
        )
    for item in constraints["fefo_plan"]:
        db.add(
            TransferBatch(transfer_proposal_id=p.id, batch_id=uuid.UUID(item["batch_id"]), quantity=item["quantity"])
        )
    p.status, p.approved_quantity, p.approved_by, p.approved_at = "approved", qty, user.id, utcnow()
    p.constraints_json = constraints
    audit(
        db,
        user,
        "transfer.approved",
        "transfer",
        p.id,
        p.source_facility_id,
        before={"status": "proposed"},
        after={"status": "approved", "quantity": qty, "verification_confirmed": body.verification_confirmed},
        reason=body.note,
    )
    _event(db, p, "approved", {"approved_by": user.display_name})
    commit_and_sync(db)
    return proposal_dict(p)


class RejectIn(BaseModel):
    reason: str = Field(min_length=5, max_length=300)


@router.post("/redistribution/proposals/{pid}/reject")
def reject(
    pid: uuid.UUID, body: RejectIn, db: Session = Depends(get_db), user: AppUser = Depends(require("transfer:approve"))
):
    p = get_or_404(db, TransferProposal, pid)
    assert_facility_access(db, user, p.source_facility_id)
    if p.status != "proposed":
        raise HTTPException(409, f"Proposal is {p.status}")
    p.status = "rejected"
    p.rationale = {**p.rationale, "rejected_reason": body.reason}
    audit(db, user, "transfer.rejected", "transfer", p.id, p.source_facility_id, reason=body.reason)
    _event(db, p, "rejected")
    commit_and_sync(db)
    return proposal_dict(p)


@router.post("/transfers/{pid}/dispatch")
def dispatch(pid: uuid.UUID, db: Session = Depends(get_db), user: AppUser = Depends(require("transfer:execute"))):
    p = get_or_404(db, TransferProposal, pid)
    assert_facility_access(db, user, p.source_facility_id)
    if p.status != "approved":
        raise HTTPException(409, f"Only approved transfers can be dispatched (status: {p.status})")
    today = local_today()
    items = db.scalars(select(TransferBatch).where(TransferBatch.transfer_proposal_id == p.id)).all()
    for tb in items:
        b = db.get(MedicineBatch, tb.batch_id, with_for_update=True)
        if b.available_quantity < tb.quantity or b.quarantine_status != "clear" or b.expires_on <= today:
            raise HTTPException(409, f"Batch {b.batch_number} no longer has eligible stock; reject and re-plan")
        b.available_quantity -= tb.quantity
        db.add(
            StockTransaction(
                facility_id=p.source_facility_id,
                medicine_id=p.medicine_id,
                batch_id=b.id,
                transaction_type="transfer_out",
                quantity_delta=-tb.quantity,
                reference_type="transfer",
                reference_id=p.id,
                actor_user_id=user.id,
                reason=f"Transfer to {p.destination.name}",
            )
        )
    p.status, p.dispatched_at = "in_transit", utcnow()
    audit(db, user, "transfer.dispatched", "transfer", p.id, p.source_facility_id, after={"status": "in_transit"})
    _event(db, p, "dispatched")
    emit(
        db,
        "inventory.updated",
        "inventory",
        p.medicine_id,
        {
            "kind": "transfer_out",
            "medicine": p.medicine.label,
            "facility": p.source.name,
            "change": -p.approved_quantity,
        },
        p.source_facility_id,
    )
    commit_and_sync(db)
    return proposal_dict(p)


class ReceiveIn(BaseModel):
    received_quantity: int | None = Field(default=None, ge=0)
    note: str | None = Field(default=None, max_length=300)


@router.post("/transfers/{pid}/receive")
def receive(
    pid: uuid.UUID, body: ReceiveIn, db: Session = Depends(get_db), user: AppUser = Depends(require("transfer:execute"))
):
    p = get_or_404(db, TransferProposal, pid)
    assert_facility_access(db, user, p.destination_facility_id)
    if p.status != "in_transit":
        raise HTTPException(409, f"Only in-transit transfers can be received (status: {p.status})")
    qty = p.approved_quantity if body.received_quantity is None else body.received_quantity
    if qty > p.approved_quantity:
        raise HTTPException(422, "Received quantity cannot exceed dispatched quantity")
    remaining = qty
    for tb in db.scalars(select(TransferBatch).where(TransferBatch.transfer_proposal_id == p.id)):
        if remaining <= 0:
            break
        take = min(tb.quantity, remaining)
        remaining -= take
        src = db.get(MedicineBatch, tb.batch_id)
        dst = db.scalar(
            select(MedicineBatch).where(
                MedicineBatch.facility_id == p.destination_facility_id,
                MedicineBatch.medicine_id == p.medicine_id,
                MedicineBatch.batch_number == src.batch_number,
            )
        )
        if dst:
            dst.available_quantity += take
            dst.received_quantity += take
        else:
            dst = MedicineBatch(
                facility_id=p.destination_facility_id,
                medicine_id=p.medicine_id,
                supplier_id=src.supplier_id,
                batch_number=src.batch_number,
                received_quantity=take,
                available_quantity=take,
                manufactured_on=src.manufactured_on,
                expires_on=src.expires_on,
            )
            db.add(dst)
            db.flush()
        db.add(
            StockTransaction(
                facility_id=p.destination_facility_id,
                medicine_id=p.medicine_id,
                batch_id=dst.id,
                transaction_type="transfer_in",
                quantity_delta=take,
                reference_type="transfer",
                reference_id=p.id,
                actor_user_id=user.id,
                reason=f"Transfer from {p.source.name}",
            )
        )
    p.status, p.received_quantity, p.received_at = "received", qty, utcnow()
    audit(
        db,
        user,
        "transfer.received",
        "transfer",
        p.id,
        p.destination_facility_id,
        after={"received": qty, "dispatched": p.approved_quantity},
        reason=body.note,
    )
    _event(db, p, "received", {"received_quantity": qty})
    emit(
        db,
        "inventory.updated",
        "inventory",
        p.medicine_id,
        {"kind": "transfer_in", "medicine": p.medicine.label, "facility": p.destination.name, "change": qty},
        p.destination_facility_id,
    )
    commit_and_sync(db)
    return proposal_dict(p)
