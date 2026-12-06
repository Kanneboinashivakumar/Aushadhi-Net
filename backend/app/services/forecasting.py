"""Demand forecasting with chronological evaluation (never shuffled).

Split on the last 90 days: train | validation (14d) | test (14d).
Candidates are compared on validation WAPE; the winner is re-fit on train+validation and
scored on the untouched test window. Reported MAE/WAPE/bias come only from that test window.
Intervals are approximate (from held-out residual spread) and labelled as such.
"""

from datetime import date, timedelta

import numpy as np

HOLDOUT = 14
MODEL_VERSION = "1.0.0"


def moving_average(y: np.ndarray, h: int) -> np.ndarray:
    return np.full(h, y[-7:].mean())


def seasonal_naive(y: np.ndarray, h: int) -> np.ndarray:
    week = y[-7:]
    return np.array([week[i % 7] for i in range(h)], dtype=float)


def damped_holt(y: np.ndarray, h: int, alpha: float = 0.3, beta: float = 0.1, phi: float = 0.9) -> np.ndarray:
    level, trend = y[0], (y[min(7, len(y) - 1)] - y[0]) / max(min(7, len(y) - 1), 1)
    for v in y[1:]:
        prev = level
        level = alpha * v + (1 - alpha) * (level + phi * trend)
        trend = beta * (level - prev) + (1 - beta) * phi * trend
    damp = np.cumsum([phi**i for i in range(1, h + 1)])
    return np.maximum(level + damp * trend, 0)


def weekly_profile_holt(y: np.ndarray, h: int) -> np.ndarray:
    """Damped Holt on the de-seasonalised series, re-multiplied by a weekday profile."""
    n = len(y)
    idx = np.arange(n) % 7
    overall = y.mean() or 1.0
    prof = np.array([(y[idx == d].mean() / overall) if (idx == d).any() and overall else 1.0 for d in range(7)])
    prof = np.where(prof > 0, prof, 1.0)
    base = damped_holt(y / prof[idx], h)
    return base * prof[(np.arange(n, n + h)) % 7]


MODELS = {
    "moving_average_7d": moving_average,
    "seasonal_naive_weekly": seasonal_naive,
    "damped_holt": damped_holt,
    "damped_holt_weekday": weekly_profile_holt,
}


def metrics(actual: np.ndarray, pred: np.ndarray) -> dict:
    err = pred - actual
    total = np.abs(actual).sum()
    return {
        "mae": round(float(np.abs(err).mean()), 3),
        # WAPE/bias are undefined when actual demand is all zero: report None rather than divide by zero.
        "wape": round(float(np.abs(err).sum() / total), 4) if total else None,
        "bias": round(float(err.sum() / total), 4) if total else None,
    }


def evaluate_and_forecast(y: np.ndarray, horizon: int) -> dict:
    if len(y) < 3 * HOLDOUT:
        raise ValueError("Need at least 42 days of history for chronological evaluation")
    train, val = y[: -2 * HOLDOUT], y[-2 * HOLDOUT : -HOLDOUT]
    candidates = {}
    for name, fn in MODELS.items():
        m = metrics(val, fn(train, HOLDOUT))
        candidates[name] = m
    best = min(
        candidates,
        key=lambda k: (candidates[k]["wape"] if candidates[k]["wape"] is not None else 1e9, candidates[k]["mae"]),
    )
    fn = MODELS[best]
    trainval, test = y[:-HOLDOUT], y[-HOLDOUT:]
    test_pred = fn(trainval, HOLDOUT)
    test_metrics = metrics(test, test_pred)
    residuals = np.concatenate([fn(train, HOLDOUT) - val, test_pred - test])
    sd = float(residuals.std()) if len(residuals) else 0.0
    mean = fn(y, horizon)
    spread = 1.2816 * sd * np.sqrt(1 + np.arange(1, horizon + 1) / HOLDOUT)
    return {
        "model": best,
        "candidates": candidates,
        "test_metrics": test_metrics,
        "test_window": {"actual": test.round(2).tolist(), "predicted": test_pred.round(2).tolist()},
        "mean": mean.round(2).tolist(),
        "lower": np.maximum(mean - spread, 0).round(2).tolist(),
        "upper": (mean + spread).round(2).tolist(),
    }


def series_from_rows(rows: list[tuple[date, int]], end: date, days: int) -> tuple[list[date], np.ndarray]:
    """Dense daily series ending at `end` (inclusive); missing days are recorded zero consumption."""
    start = end - timedelta(days=days - 1)
    vals: dict = {}
    for d, q in rows:
        vals[d] = vals.get(d, 0) + q
    dates = [start + timedelta(days=i) for i in range(days)]
    return dates, np.array([vals.get(d, 0) for d in dates], dtype=float)
