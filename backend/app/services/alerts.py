"""Keep the alerts table in sync with computed positions (open new, resolve cleared). Emits events."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.events import emit
from app.models import Alert, Facility, Medicine, utcnow
from app.services.inventory import compute_positions

SEVERITY = {"critical": "critical", "high": "high"}


def desired_alerts(db: Session) -> dict[tuple, dict]:
    pos = compute_positions(db)
    facs = {f.id: f for f in db.scalars(select(Facility))}
    meds = {m.id: m for m in db.scalars(select(Medicine))}
    want: dict[tuple, dict] = {}
    for (fid, mid), p in pos.items():
        f, m = facs.get(fid), meds.get(mid)
        if not f or not m:
            continue
        if p.risk in SEVERITY:
            want[("stockout_risk", fid, mid)] = {
                "severity": SEVERITY[p.risk],
                "title": f"Stockout risk – {m.label} at {f.name}",
                "explanation": {
                    "usable": p.usable,
                    "days_of_stock": p.days_of_stock,
                    "shortfall": p.shortfall,
                    "avg_daily": p.avg_daily,
                    "lead_time_demand": p.lead_time_demand,
                    "safety_stock": p.safety_stock,
                    "confidence": p.confidence.get("score"),
                },
            }
        if p.requires_verification:
            want[("data_confidence", fid, mid)] = {
                "severity": "medium",
                "title": f"Verify physical count – {m.label} at {f.name}",
                "explanation": {"confidence": p.confidence},
            }
        if p.projected_waste_units:  # FEFO consumption will not use these units before they expire
            want[("expiry_risk", fid, mid)] = {
                "severity": "medium",
                "title": f"Projected waste – {p.projected_waste_units} units of {m.label} at {f.name}",
                "explanation": {
                    "projected_waste_units": p.projected_waste_units,
                    "projected_waste_value": p.projected_waste_value,
                    "expiring_units": p.expiring_units,
                    "nearest_expiry": str(p.nearest_expiry),
                },
            }
    return want


def sync_alerts(db: Session) -> None:
    want = desired_alerts(db)
    open_rows = db.scalars(select(Alert).where(Alert.status != "resolved")).all()
    have = {(a.alert_type, a.facility_id, a.medicine_id): a for a in open_rows}
    now = utcnow()
    for k, a in have.items():
        if k not in want:
            a.status, a.resolved_at = "resolved", now
            emit(
                db,
                "alert.resolved",
                "alert",
                a.id,
                {"title": a.title, "alert_type": a.alert_type},
                facility_id=a.facility_id,
                source="system",
            )
        elif a.severity != want[k]["severity"] or a.explanation != want[k]["explanation"]:
            a.severity, a.explanation, a.title = want[k]["severity"], want[k]["explanation"], want[k]["title"]
    for k, spec in want.items():
        if k in have:
            continue
        a = Alert(alert_type=k[0], facility_id=k[1], medicine_id=k[2], **spec)
        db.add(a)
        db.flush()
        emit(
            db,
            "alert.created",
            "alert",
            a.id,
            {"title": a.title, "severity": a.severity, "alert_type": a.alert_type},
            facility_id=k[1],
            source="system",
        )


def commit_and_sync(db: Session) -> None:
    """Commit the mutation, then re-derive alerts from the committed state."""
    db.commit()
    sync_alerts(db)
    db.commit()
