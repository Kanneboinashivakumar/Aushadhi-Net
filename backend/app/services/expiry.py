"""Expiry intelligence: projected waste under FEFO consumption, and expiry-rescue transfers.

A unit is *projected waste* when, consuming a facility's usable stock earliest-expiry-first at its
mean daily rate, its batch still has units left on the expiry date. A rescue transfer moves those
units to a facility that will consume them before they expire, preventing waste without creating
a shortage at the donor (the donor safety floor still applies).
"""

import math
import uuid
from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Facility, Medicine, MedicineBatch, local_today
from app.services.inventory import COLD_CHAIN, Lot, Position, compute_positions, is_usable
from app.services.redistribution import haversine_km, min_expiry_for_transfer, transit_days
from app.services.rules import get_rules

MAX_OPTIONS = 3


def consumable_before(expires: date, own_lots: list[Lot], avg_daily: float | None, today: date, transit: int) -> int:
    """Units of an incoming lot (expiring on `expires`) a facility will consume in time.

    Its own stock expiring on or before that date is used first (FEFO), so it reduces the capacity.
    """
    if not avg_daily:
        return 0
    days_available = (expires - today).days - transit
    own_first = sum(q for q, e in own_lots if e <= expires)
    return max(0, math.floor(avg_daily * days_available - own_first))


def _lots(batches: list[MedicineBatch], today: date) -> list[Lot]:
    return [(b.available_quantity, b.expires_on) for b in batches if is_usable(b, today)]


def rescue_limits(
    donor: Position | None,
    donor_batches: list[MedicineBatch],
    recipient: Position | None,
    recipient_batches: list[MedicineBatch],
    km: float,
    rules: dict,
    today: date,
) -> dict:
    """Hard limits for an expiry-rescue transfer: never more than the donor would waste, never more
    than the recipient will consume before the earliest transferable at-risk batch expires."""
    floor = min_expiry_for_transfer(today, rules)
    horizon = today + timedelta(days=int(rules["expiry_horizon_days"]))
    at_risk = sorted(b.expires_on for b in donor_batches if is_usable(b, today) and floor <= b.expires_on <= horizon)
    capacity = (
        consumable_before(
            at_risk[0],
            _lots(recipient_batches, today),
            recipient.avg_daily if recipient else None,
            today,
            transit_days(km),
        )
        if at_risk
        else 0
    )
    return {
        "projected_waste": donor.projected_waste_units if donor else 0,
        "recipient_capacity": capacity,
        "at_risk_expiry": at_risk[0].isoformat() if at_risk else None,
    }


def rescue_opportunities(db: Session, today: date | None = None) -> list[dict]:
    """Rank feasible rescue transfers for every position with projected waste (advisory; a person
    turns one into a proposal, which is then validated, approved and tracked like any transfer)."""
    today = today or local_today()
    rules = get_rules(db)
    pos = compute_positions(db, today)
    min_qty = int(rules["min_transfer_qty"])
    facilities = {f.id: f for f in db.scalars(select(Facility).where(Facility.is_active))}
    meds = {m.id: m for m in db.scalars(select(Medicine))}
    batches: dict[tuple[uuid.UUID, uuid.UUID], list[MedicineBatch]] = defaultdict(list)
    for b in db.scalars(select(MedicineBatch)):
        batches[(b.facility_id, b.medicine_id)].append(b)

    out = []
    for (fid, mid), donor in pos.items():
        src, med = facilities.get(fid), meds.get(mid)
        if not src or not med or donor.projected_waste_units < min_qty or donor.requires_verification:
            continue
        options = []
        for gid, dst in facilities.items():
            recipient = pos.get((gid, mid))
            if gid == fid or not recipient or not recipient.avg_daily:
                continue
            if med.storage_requirement == COLD_CHAIN and not (src.has_cold_chain and dst.has_cold_chain):
                continue
            km = haversine_km(src.latitude, src.longitude, dst.latitude, dst.longitude)
            if km > float(rules["max_transfer_km"]):
                continue
            limits = rescue_limits(donor, batches[(fid, mid)], recipient, batches[(gid, mid)], km, rules, today)
            donor_room = donor.usable - (donor.lead_time_demand + donor.safety_stock)
            qty = min(limits["projected_waste"], limits["recipient_capacity"], donor_room)
            if qty >= min_qty:
                options.append(
                    {
                        "facility_id": str(gid),
                        "facility": dst.name,
                        "quantity": qty,
                        "distance_km": round(km, 1),
                        "recipient_days_of_stock": recipient.days_of_stock,
                        "at_risk_expiry": limits["at_risk_expiry"],
                    }
                )
        options.sort(key=lambda o: (-o["quantity"], o["distance_km"]))
        unit_cost = float(med.unit_cost)
        out.append(
            {
                "medicine_id": str(mid),
                "medicine": med.label,
                "facility_id": str(fid),
                "facility": src.name,
                "projected_waste_units": donor.projected_waste_units,
                "projected_waste_value": round(donor.projected_waste_units * unit_cost, 2),
                "nearest_expiry": donor.nearest_expiry.isoformat() if donor.nearest_expiry else None,
                "options": options[:MAX_OPTIONS],
                "value_recoverable": round(options[0]["quantity"] * unit_cost, 2) if options else 0.0,
                "action": "transfer" if options else "prioritise_dispensing",
            }
        )
    out.sort(key=lambda r: -r["projected_waste_value"])
    return out
