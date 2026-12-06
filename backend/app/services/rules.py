"""Network rules (thresholds) stored in app_settings with documented defaults."""

from sqlalchemy.orm import Session

from app.models import AppSetting

DEFAULT_RULES: dict[str, float | int] = {
    "lookback_days": 28,  # window for mean daily consumption
    "lead_time_days": 7,  # replenishment lead time used in stockout risk
    "safety_stock_days": 7,  # safety stock = mean daily consumption x this
    "review_period_days": 14,  # procurement cover period beyond lead time
    "expiry_horizon_days": 60,  # expiry exposure window
    "min_remaining_shelf_days": 30,  # a transferred batch must have this much shelf life on arrival
    "max_transfer_km": 250,  # transport feasibility limit
    "min_transfer_qty": 10,
    "confidence_threshold": 60,  # below this, physical verification is required
    "stale_after_hours": 72,
}


def get_rules(db: Session) -> dict:
    row = db.get(AppSetting, "network_rules")
    return {**DEFAULT_RULES, **(row.value if row else {})}
