"""Network Rescue Optimizer.

Hard constraints (never violated, re-checked at approval and dispatch):
- donor keeps >= donor floor (lead-time demand + safety stock)        -> qty <= donor surplus
- recipient receives <= validated shortfall (expiry rescue: <= what it will consume before the
  batch expires, and <= the donor's projected waste)
- only FEFO-eligible batches (clear, valid storage, not expired) that still have
  `min_remaining_shelf_days` of shelf life after worst-case transit
- distance <= max_transfer_km (transport feasibility)
- cold-chain medicines only between cold-chain capable facilities
- donors with low data confidence are excluded (physical verification first)
- quantity >= min_transfer_qty

Solver: mixed-integer program solved with HiGHS via scipy.optimize.milp.
(OR-Tools was the first choice but its native DLL is blocked by Windows Application
Control on the dev machine; HiGHS is an equivalent open-source MILP solver.)
"""

import math
import uuid
from datetime import date, timedelta

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Facility, Medicine, MedicineBatch, TransferProposal
from app.services.inventory import COLD_CHAIN, Position, fefo_allocate, is_usable

VEN_WEIGHT = {"vital": 3, "essential": 2, "non_essential": 1}
RISK_WEIGHT = {"critical": 3, "high": 2, "medium": 1}
MAX_TRANSIT_DAYS = 2


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def transit_days(km: float) -> int:
    # ponytail: straight-line distance heuristic (1 day <=150 km); swap for a routing service when available.
    return 1 if km <= 150 else MAX_TRANSIT_DAYS


def solve_allocation(
    capacity: list[int], need: list[int], arcs: list[tuple[int, int, float]], min_qty: int
) -> dict[tuple[int, int], int]:
    """arcs = (donor_idx, recipient_idx, score_per_unit). Maximise total score subject to capacity,
    need and min-quantity (semi-continuous) constraints. Returns {(d, r): qty}."""
    arcs = [a for a in arcs if min(capacity[a[0]], need[a[1]]) >= min_qty]
    if not arcs:
        return {}
    n = len(arcs)
    ub = np.array([min(capacity[d], need[r]) for d, r, _ in arcs], dtype=float)
    # variables: x_0..x_{n-1} (int qty), y_0..y_{n-1} (binary "arc used")
    c = np.concatenate([-np.array([s for _, _, s in arcs]), np.zeros(n)])
    rows, lo, hi = [], [], []
    for d in sorted({a[0] for a in arcs}):
        rows.append(np.concatenate([[1.0 if a[0] == d else 0.0 for a in arcs], np.zeros(n)]))
        lo.append(0)
        hi.append(capacity[d])
    for r in sorted({a[1] for a in arcs}):
        rows.append(np.concatenate([[1.0 if a[1] == r else 0.0 for a in arcs], np.zeros(n)]))
        lo.append(0)
        hi.append(need[r])
    for i in range(n):
        link = np.zeros(2 * n)
        link[i], link[n + i] = 1.0, -ub[i]  # x <= ub * y
        rows.append(link)
        lo.append(-np.inf)
        hi.append(0)
        floor = np.zeros(2 * n)
        floor[i], floor[n + i] = 1.0, -float(min_qty)  # x >= min_qty * y
        rows.append(floor)
        lo.append(0)
        hi.append(np.inf)
    res = milp(
        c,
        constraints=LinearConstraint(np.array(rows), lo, hi),
        integrality=np.ones(2 * n),
        bounds=Bounds(np.zeros(2 * n), np.concatenate([ub, np.ones(n)])),
        options={"time_limit": 10},
    )
    if res.x is None:
        return {}
    return {(arcs[i][0], arcs[i][1]): round(res.x[i]) for i in range(n) if round(res.x[i]) >= min_qty}


def min_expiry_for_transfer(today: date, rules: dict) -> date:
    return today + timedelta(days=MAX_TRANSIT_DAYS + int(rules["min_remaining_shelf_days"]))


def eligible_transfer_units(batches: list[MedicineBatch], today: date, rules: dict) -> int:
    floor = min_expiry_for_transfer(today, rules)
    return sum(b.available_quantity for b in batches if is_usable(b, today) and b.expires_on >= floor)


def validate_transfer(
    med: Medicine,
    src: Facility,
    dst: Facility,
    qty: int,
    donor: Position | None,
    recipient: Position | None,
    donor_batches: list[MedicineBatch],
    rules: dict,
    today: date,
    rescue: dict | None = None,
) -> tuple[dict, list[str]]:
    """Return (constraints record, violations). Empty violations = feasible.

    `rescue` (from `expiry.rescue_limits`) switches the recipient-need rule to expiry rescue.
    """
    v: list[str] = []
    km = haversine_km(src.latitude, src.longitude, dst.latitude, dst.longitude)
    donor_floor = (donor.lead_time_demand + donor.safety_stock) if donor else 0
    donor_usable = donor.usable if donor else 0
    need = rescue["recipient_capacity"] if rescue else (recipient.shortfall if recipient else 0)
    eligible = eligible_transfer_units(donor_batches, today, rules)
    if src.id == dst.id:
        v.append("SAME_FACILITY")
    if qty < int(rules["min_transfer_qty"]):
        v.append("BELOW_MIN_TRANSFER_QTY")
    if donor_usable - qty < donor_floor:
        v.append("DONOR_BELOW_SAFETY_FLOOR")
    if qty > need:
        v.append("EXCEEDS_RECIPIENT_USE_BEFORE_EXPIRY" if rescue else "EXCEEDS_RECIPIENT_NEED")
    if rescue and qty > rescue["projected_waste"]:
        v.append("EXCEEDS_PROJECTED_WASTE")
    if qty > eligible:
        v.append("INSUFFICIENT_ELIGIBLE_BATCHES")
    if km > float(rules["max_transfer_km"]):
        v.append("DISTANCE_EXCEEDS_LIMIT")
    if med.storage_requirement == COLD_CHAIN and not (src.has_cold_chain and dst.has_cold_chain):
        v.append("COLD_CHAIN_INCOMPATIBLE")
    if donor and donor.requires_verification:
        v.append("DONOR_LOW_CONFIDENCE")
    fefo = []
    if not v:
        fefo = [
            {
                "batch_id": str(b.id),
                "batch_number": b.batch_number,
                "expires_on": b.expires_on.isoformat(),
                "quantity": q,
            }
            for b, q in fefo_allocate(donor_batches, qty, today, min_expiry_for_transfer(today, rules))
        ]
    constraints = {
        "purpose": "expiry_rescue" if rescue else "shortage",
        "donor_usable": donor_usable,
        "donor_floor": donor_floor,
        "donor_after_transfer": donor_usable - qty,
        "donor_safety_stock": donor.safety_stock if donor else 0,
        "donor_confidence": donor.confidence.get("score") if donor else None,
        "recipient_shortfall": need,
        "recipient_usable": recipient.usable if recipient else 0,
        "recipient_days_of_stock": recipient.days_of_stock if recipient else None,
        "recipient_confidence": recipient.confidence.get("score") if recipient else None,
        "eligible_donor_units": eligible,
        "distance_km": round(km, 1),
        "transit_days": transit_days(km),
        "cold_chain_required": med.storage_requirement == COLD_CHAIN,
        "min_remaining_shelf_days": int(rules["min_remaining_shelf_days"]),
        "fefo_plan": fefo,
        "rescue": rescue,
        "violations": v,
        "binding": [
            n
            for n, hit in (
                ("donor_floor", qty == (donor.surplus if donor else 0)),
                ("recipient_need", qty == need),
                ("eligible_batches", qty == eligible),
            )
            if hit
        ],
    }
    return constraints, v


def priority_label(risk: str) -> str:
    return "high" if risk in ("critical", "high") else "medium" if risk == "medium" else "low"


def optimise(
    db: Session, positions: dict, rules: dict, today: date, medicine_ids: list[uuid.UUID] | None = None
) -> list[dict]:
    """Build donor/recipient candidates per medicine, solve, and return validated proposal specs."""
    facs = {f.id: f for f in db.scalars(select(Facility).where(Facility.is_active))}
    meds = {m.id: m for m in db.scalars(select(Medicine))}
    batches: dict[tuple, list[MedicineBatch]] = {}
    for b in db.scalars(select(MedicineBatch)):
        batches.setdefault((b.facility_id, b.medicine_id), []).append(b)
    by_med: dict[uuid.UUID, list[Position]] = {}
    for (f, m), p in positions.items():
        if f in facs and (not medicine_ids or m in medicine_ids):
            by_med.setdefault(m, []).append(p)

    specs = []
    min_q = int(rules["min_transfer_qty"])
    for mid, plist in by_med.items():
        med = meds[mid]
        recips = [p for p in plist if p.shortfall > 0 and p.risk in ("critical", "high")]
        donors = [p for p in plist if p.surplus > 0 and not p.requires_verification]
        if not recips or not donors:
            continue
        cap = [
            min(d.surplus, eligible_transfer_units(batches.get((d.facility_id, mid), []), today, rules)) for d in donors
        ]
        need = [r.shortfall for r in recips]
        arcs = []
        for di, d in enumerate(donors):
            for ri, r in enumerate(recips):
                src, dst = facs[d.facility_id], facs[r.facility_id]
                if src.id == dst.id:
                    continue
                km = haversine_km(src.latitude, src.longitude, dst.latitude, dst.longitude)
                if km > float(rules["max_transfer_km"]):
                    continue
                if med.storage_requirement == COLD_CHAIN and not (src.has_cold_chain and dst.has_cold_chain):
                    continue
                w = VEN_WEIGHT[med.ven_class] * RISK_WEIGHT[r.risk] + (
                    1 if dst.facility_type == "district_hospital" else 0
                )
                arcs.append((di, ri, w * 1000 - km))  # priority dominates, distance breaks ties
        for (di, ri), qty in solve_allocation(cap, need, arcs, min_q).items():
            d, r = donors[di], recips[ri]
            src, dst = facs[d.facility_id], facs[r.facility_id]
            constraints, violations = validate_transfer(
                med, src, dst, qty, d, r, batches.get((src.id, mid), []), rules, today
            )
            if violations:  # defensive: solver output must satisfy the same validator used at approval
                continue
            specs.append(
                {
                    "medicine": med,
                    "source": src,
                    "destination": dst,
                    "quantity": qty,
                    "priority": priority_label(r.risk),
                    "requires_verification": r.requires_verification,
                    "constraints": constraints,
                    "rationale": {
                        "origin": "optimiser",
                        "solver": "HiGHS MILP (scipy)",
                        "recipient_risk": r.risk,
                        "ven_class": med.ven_class,
                        "summary": (
                            f"Moves {qty} units of {med.label} from {src.name} (surplus {d.surplus}) to "
                            f"{dst.name} (shortfall {r.shortfall}, {r.days_of_stock} days of stock)."
                        ),
                    },
                }
            )
    order = {"high": 0, "medium": 1, "low": 2}
    specs.sort(key=lambda s: (order[s["priority"]], -s["quantity"]))
    return specs


def proposal_dict(p: TransferProposal) -> dict:
    return {
        "id": str(p.id),
        "status": p.status,
        "priority": p.priority,
        "medicine": {"id": str(p.medicine_id), "name": p.medicine.label, "ven_class": p.medicine.ven_class},
        "source": {"id": str(p.source.id), "name": p.source.name, "lat": p.source.latitude, "lng": p.source.longitude},
        "destination": {
            "id": str(p.destination.id),
            "name": p.destination.name,
            "lat": p.destination.latitude,
            "lng": p.destination.longitude,
        },
        "proposed_quantity": p.proposed_quantity,
        "approved_quantity": p.approved_quantity,
        "received_quantity": p.received_quantity,
        "requires_verification": p.requires_verification,
        "constraints": p.constraints_json,
        "rationale": p.rationale,
        "created_at": p.created_at,
        "approved_at": p.approved_at,
        "dispatched_at": p.dispatched_at,
        "received_at": p.received_at,
    }
