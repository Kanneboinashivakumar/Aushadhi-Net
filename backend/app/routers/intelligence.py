import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.events import audit, emit
from app.models import AppUser, ConsumptionDaily, Facility, Forecast, Medicine, TransferProposal, local_today, utcnow
from app.security import current_user, require, scoped_facility_ids
from app.services import assistant
from app.services.forecasting import MODEL_VERSION, evaluate_and_forecast, series_from_rows
from app.services.inventory import compute_positions, get_or_404
from app.services.redistribution import proposal_dict
from app.services.rules import get_rules

router = APIRouter(tags=["predictions"])
HISTORY_DAYS = 90


def run_forecast(db: Session, medicine: Medicine, facility: Facility | None, horizon: int, actor=None) -> Forecast:
    today = local_today()
    stmt = select(ConsumptionDaily.consumption_date, ConsumptionDaily.quantity).where(
        ConsumptionDaily.medicine_id == medicine.id,
        ConsumptionDaily.consumption_date > today - timedelta(days=HISTORY_DAYS),
        ConsumptionDaily.consumption_date <= today,
    )
    if facility:
        stmt = stmt.where(ConsumptionDaily.facility_id == facility.id)
    rows = db.execute(stmt).all()
    if not rows:
        raise HTTPException(422, "No consumption history for this selection")
    # Today is partial; evaluate on complete days only.
    dates, y = series_from_rows(rows, today - timedelta(days=1), HISTORY_DAYS - 1)
    try:
        r = evaluate_and_forecast(y, horizon)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    start = dates[-1] + timedelta(days=1)
    fc = Forecast(
        facility_id=facility.id if facility else None,
        medicine_id=medicine.id,
        horizon_days=horizon,
        model_name=r["model"],
        model_version=MODEL_VERSION,
        input_freshness_at=utcnow(),
        mae=r["test_metrics"]["mae"],
        wape=r["test_metrics"]["wape"],
        bias=r["test_metrics"]["bias"],
        prediction_json={
            "history": [{"date": d.isoformat(), "actual": float(v)} for d, v in zip(dates, y)],
            "forecast": [
                {
                    "date": (start + timedelta(days=i)).isoformat(),
                    "mean": r["mean"][i],
                    "lower": r["lower"][i],
                    "upper": r["upper"][i],
                }
                for i in range(horizon)
            ],
            "candidates": r["candidates"],
            "test_window": r["test_window"],
        },
        assumptions={
            "split": "chronological: train | 14-day validation (model selection) | 14-day test (reported metrics)",
            "interval": "approximate 80% band from held-out residual spread; not formally calibrated",
            "history_days": HISTORY_DAYS - 1,
            "missing_days": "treated as zero recorded consumption",
            "scope": facility.name if facility else "network (all facilities)",
            "data_source": "synthetic_demo",
        },
    )
    db.add(fc)
    db.flush()
    emit(
        db,
        "forecast.generated",
        "forecast",
        fc.id,
        {"medicine": medicine.label, "scope": fc.assumptions["scope"], "model": fc.model_name, "wape": fc.wape},
        facility.id if facility else None,
        source="system" if actor is None else "user_action",
    )
    if actor is not None:
        audit(
            db,
            actor,
            "forecast.run",
            "forecast",
            fc.id,
            facility.id if facility else None,
            after={"medicine": medicine.label, "model": fc.model_name},
        )
    return fc


def forecast_out(fc: Forecast, med: Medicine) -> dict:
    return {
        "id": str(fc.id),
        "medicine_id": str(fc.medicine_id),
        "medicine": med.label,
        "facility_id": str(fc.facility_id) if fc.facility_id else None,
        "horizon_days": fc.horizon_days,
        "model_name": fc.model_name,
        "model_version": fc.model_version,
        "generated_at": fc.generated_at,
        "input_freshness_at": fc.input_freshness_at,
        "metrics": {
            "mae": float(fc.mae) if fc.mae is not None else None,
            "wape": float(fc.wape) if fc.wape is not None else None,
            "bias": float(fc.bias) if fc.bias is not None else None,
        },
        **fc.prediction_json,
        "assumptions": fc.assumptions,
    }


class ForecastRunIn(BaseModel):
    medicine_id: uuid.UUID
    facility_id: uuid.UUID | None = None
    horizon_days: int = Field(28, ge=7, le=60)


@router.post("/forecasts/run", status_code=201)
def forecast_run(body: ForecastRunIn, db: Session = Depends(get_db), user: AppUser = Depends(current_user)):
    med = get_or_404(db, Medicine, body.medicine_id)
    fac = get_or_404(db, Facility, body.facility_id) if body.facility_id else None
    fc = run_forecast(db, med, fac, body.horizon_days, actor=user)
    db.commit()
    return forecast_out(fc, med)


@router.get("/forecasts/latest")
def forecast_latest(
    medicine_id: uuid.UUID,
    facility_id: uuid.UUID | None = None,
    db: Session = Depends(get_db),
    _: AppUser = Depends(current_user),
):
    """Latest persisted forecast; computes and persists one if none exists or it is older than a day."""
    med = get_or_404(db, Medicine, medicine_id)
    stmt = select(Forecast).where(Forecast.medicine_id == medicine_id)
    stmt = (
        stmt.where(Forecast.facility_id == facility_id) if facility_id else stmt.where(Forecast.facility_id.is_(None))
    )
    fc = db.scalars(stmt.order_by(Forecast.generated_at.desc()).limit(1)).first()
    if not fc or fc.generated_at.date() < utcnow().date():  # timestamps are UTC
        fac = get_or_404(db, Facility, facility_id) if facility_id else None
        fc = run_forecast(db, med, fac, 28)
        db.commit()
    return forecast_out(fc, med)


@router.get("/forecasts")
def forecast_list(
    medicine_id: uuid.UUID | None = None,
    limit: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    _: AppUser = Depends(current_user),
):
    stmt = select(Forecast, Medicine).join(Medicine, Medicine.id == Forecast.medicine_id)
    if medicine_id:
        stmt = stmt.where(Forecast.medicine_id == medicine_id)
    return [
        {
            "id": str(f.id),
            "medicine": m.label,
            "model_name": f.model_name,
            "generated_at": f.generated_at,
            "facility_id": str(f.facility_id) if f.facility_id else None,
            "wape": float(f.wape) if f.wape is not None else None,
            "mae": float(f.mae) if f.mae is not None else None,
        }
        for f, m in db.execute(stmt.order_by(Forecast.generated_at.desc()).limit(limit))
    ]


@router.get("/forecasts/evaluation")
def forecast_evaluation(db: Session = Depends(get_db), _: AppUser = Depends(current_user)):
    """Aggregate held-out test metrics over the latest network forecast per medicine."""
    latest = db.execute(
        select(Forecast.medicine_id, func.max(Forecast.generated_at))
        .where(Forecast.facility_id.is_(None))
        .group_by(Forecast.medicine_id)
    ).all()
    rows = []
    for mid, ts in latest:
        f = db.scalar(
            select(Forecast).where(
                Forecast.medicine_id == mid, Forecast.facility_id.is_(None), Forecast.generated_at == ts
            )
        )
        if f and f.wape is not None:
            rows.append(f)
    if not rows:
        return {"count": 0}
    wapes = sorted(float(f.wape) for f in rows)
    models: dict[str, int] = {}
    for f in rows:
        models[f.model_name] = models.get(f.model_name, 0) + 1
    return {
        "count": len(rows),
        "median_wape": wapes[len(wapes) // 2],
        "mean_abs_bias": round(sum(abs(float(f.bias or 0)) for f in rows) / len(rows), 4),
        "model_selection": models,
        "holdout_days": 14,
        "note": "Metrics computed on a 14-day chronological hold-out of synthetic demo data.",
    }


@router.get("/stockout-risks")
def stockout_risks(
    risk: str | None = None,
    category: str | None = None,
    limit: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
    user: AppUser = Depends(current_user),
):
    scope = scoped_facility_ids(db, user)
    facs = {f.id: f for f in db.scalars(select(Facility))}
    meds = {m.id: m for m in db.scalars(select(Medicine))}
    rules = get_rules(db)
    inbound: dict[tuple, int] = {}
    for p in db.scalars(select(TransferProposal).where(TransferProposal.status.in_(("approved", "in_transit")))):
        k = (p.destination_facility_id, p.medicine_id)
        inbound[k] = inbound.get(k, 0) + (p.approved_quantity or p.proposed_quantity)
    out = []
    for (fid, mid), p in compute_positions(db).items():
        if p.risk not in ("critical", "high", "medium") or (scope is not None and fid not in scope):
            continue
        m = meds[mid]
        if (risk and p.risk != risk) or (category and m.category != category):
            continue
        out.append(
            {
                "facility_id": str(fid),
                "facility": facs[fid].name,
                "medicine_id": str(mid),
                "medicine": m.label,
                "category": m.category,
                "ven_class": m.ven_class,
                "risk": p.risk,
                "usable": p.usable,
                "avg_daily": p.avg_daily,
                "days_of_stock": p.days_of_stock,
                "shortfall": p.shortfall,
                "inbound_units": inbound.get((fid, mid), 0),
                "confidence": p.confidence,
                "requires_verification": p.requires_verification,
            }
        )
    order = {"critical": 0, "high": 1, "medium": 2}
    out.sort(key=lambda r: (order[r["risk"]], r["days_of_stock"] if r["days_of_stock"] is not None else 1e9))
    return {
        "items": out[:limit],
        "total": len(out),
        "assumptions": {k: rules[k] for k in ("lookback_days", "lead_time_days", "safety_stock_days")}
        | {"formula": "risk when ceil(mean daily demand x lead time) + safety stock > usable stock"},
    }


class ExplainIn(BaseModel):
    topic: str = Field(pattern="^(stockout_risk|proposal)$")
    facility_id: uuid.UUID | None = None
    medicine_id: uuid.UUID | None = None
    proposal_id: uuid.UUID | None = None


@router.post("/assistant/explain")
def explain(body: ExplainIn, db: Session = Depends(get_db), _: AppUser = Depends(require("view"))):
    if body.topic == "stockout_risk":
        if not (body.facility_id and body.medicine_id):
            raise HTTPException(422, "facility_id and medicine_id required")
        p = compute_positions(db).get((body.facility_id, body.medicine_id))
        if not p:
            raise HTTPException(404, "No stock position for that selection")
        f, m = db.get(Facility, body.facility_id), db.get(Medicine, body.medicine_id)
        facts = {
            "medicine": m.label,
            "facility": f.name,
            "usable": p.usable,
            "avg_daily": p.avg_daily,
            "days_of_stock": p.days_of_stock,
            "lead_time_demand": p.lead_time_demand,
            "safety_stock": p.safety_stock,
            "shortfall": p.shortfall,
            "risk": p.risk,
            "confidence": p.confidence["score"],
            "confidence_reasons": p.confidence["reasons"],
            "requires_verification": p.requires_verification,
        }
        cites = [f"stock_position:{f.code}/{m.code}", "consumption_daily (lookback window)", "medicine_batches"]
    else:
        pr = get_or_404(db, TransferProposal, body.proposal_id)
        d = proposal_dict(pr)
        facts = {
            "medicine": d["medicine"]["name"],
            "source": d["source"]["name"],
            "destination": d["destination"]["name"],
            "quantity": pr.approved_quantity or pr.proposed_quantity,
            "constraints": pr.constraints_json,
            "status": pr.status,
        }
        cites = [f"transfer_proposal:{pr.id}"]
    return assistant.explain(body.topic, facts, cites)
