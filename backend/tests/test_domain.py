"""Unit tests for domain rules (no database)."""

import random
import uuid
from datetime import date, timedelta

import numpy as np
import pytest

from app.models import MedicineBatch
from app.services.expiry import consumable_before
from app.services.forecasting import HOLDOUT, evaluate_and_forecast, metrics
from app.services.inventory import classify_risk, confidence_score, fefo_allocate, is_usable, projected_waste
from app.services.procurement import net_requirement
from app.services.redistribution import solve_allocation
from app.services.simulation import Node, simulate

TODAY = date(2026, 12, 6)


def batch(num, qty, days, q="clear", s="valid"):
    return MedicineBatch(
        id=uuid.uuid4(),
        batch_number=num,
        available_quantity=qty,
        received_quantity=qty,
        expires_on=TODAY + timedelta(days=days),
        quarantine_status=q,
        storage_status=s,
    )


def test_fefo_orders_by_expiry_and_skips_ineligible():
    bs = [
        batch("LATE", 100, 300),
        batch("EXPIRED", 500, -1),
        batch("QUAR", 500, 50, q="quarantined"),
        batch("RECALL", 500, 40, q="recalled"),
        batch("HOT", 500, 30, s="excursion"),
        batch("SOON", 30, 60),
    ]
    plan = fefo_allocate(bs, 80, TODAY)
    assert [(b.batch_number, q) for b, q in plan] == [("SOON", 30), ("LATE", 50)]


def test_fefo_insufficient_and_min_expiry():
    bs = [batch("A", 50, 20), batch("B", 50, 200)]
    with pytest.raises(ValueError):
        fefo_allocate(bs, 101, TODAY)
    # batch A would not survive transit + minimum shelf life
    plan = fefo_allocate(bs, 40, TODAY, min_expiry=TODAY + timedelta(days=32))
    assert [b.batch_number for b, _ in plan] == ["B"]
    with pytest.raises(ValueError):
        fefo_allocate(bs, 60, TODAY, min_expiry=TODAY + timedelta(days=32))


def test_expiry_day_is_not_usable():
    assert not is_usable(batch("X", 10, 0), TODAY)
    assert is_usable(batch("X", 10, 1), TODAY)


def test_risk_classification_handles_unknown_demand():
    assert classify_risk(0, None, 7, 0, True) == "unknown"
    assert classify_risk(100, 10, 7, 0, False) == "low"
    assert classify_risk(20, 10, 7, 120, True) == "critical"
    assert classify_risk(20, 10, 7, 120, False) == "high"
    assert classify_risk(60, 10, 7, 80, False) == "high"
    assert classify_risk(100, 10, 7, 40, False) == "medium"


def test_confidence_score_components_and_reasons():
    good = confidence_score(2, 0.0, {}, 72)
    assert good["score"] == 100 and good["reasons"] == []
    bad = confidence_score(200, 0.3, {"DUPLICATE_TRANSACTION": 1, "LEDGER_MISMATCH": 1}, 72)
    assert bad["score"] < 40
    assert {"STALE_COUNT", "RECONCILIATION_VARIANCE", "DUPLICATE_TRANSACTION", "LEDGER_MISMATCH"} <= set(bad["reasons"])
    none = confidence_score(None, None, {}, 72)
    assert "NO_PHYSICAL_COUNT" in none["reasons"]


@pytest.mark.parametrize("seed", range(25))
def test_allocation_never_violates_capacity_need_or_min_qty(seed):
    rnd = random.Random(seed)
    cap = [rnd.randint(0, 400) for _ in range(rnd.randint(1, 4))]
    need = [rnd.randint(0, 300) for _ in range(rnd.randint(1, 4))]
    arcs = [(d, r, rnd.uniform(1, 3000)) for d in range(len(cap)) for r in range(len(need)) if rnd.random() < 0.8]
    sol = solve_allocation(cap, need, arcs, 10)
    for d, c in enumerate(cap):
        assert sum(q for (dd, _), q in sol.items() if dd == d) <= c
    for r, n in enumerate(need):
        assert sum(q for (_, rr), q in sol.items() if rr == r) <= n
    assert all(q >= 10 for q in sol.values())
    assert set(sol) <= {(d, r) for d, r, _ in arcs}


def test_allocation_prefers_higher_priority_recipient():
    sol = solve_allocation([100], [100, 100], [(0, 0, 1000), (0, 1, 3000)], 10)
    assert sol == {(0, 1): 100}


def test_metrics_zero_demand_is_explicit():
    m = metrics(np.zeros(14), np.ones(14))
    assert m["wape"] is None and m["bias"] is None and m["mae"] == 1.0


def test_forecast_reports_metrics_on_untouched_chronological_holdout():
    rng = np.random.default_rng(1)
    y = rng.poisson(50, 89).astype(float)
    r = evaluate_and_forecast(y, 28)
    assert r["test_window"]["actual"] == y[-HOLDOUT:].round(2).tolist()
    assert len(r["mean"]) == 28 and all(lo <= m <= hi for lo, m, hi in zip(r["lower"], r["mean"], r["upper"]))
    assert 0 < r["test_metrics"]["wape"] < 0.5
    with pytest.raises(ValueError):
        evaluate_and_forecast(y[:30], 7)


def test_net_requirement_counts_pipeline_and_moq():
    r = net_requirement(10, 50, 70, 0, 7, 14, 100)
    assert r["recommend"] and r["quantity"] % 100 == 0 and r["quantity"] >= 70 + 210 - 50
    with_pipeline = net_requirement(10, 50, 70, 500, 7, 14, 100)
    assert not with_pipeline["recommend"]
    assert not net_requirement(None, 0, 0, 0, 7, 14, 100)["recommend"]


def _nodes():
    return [
        Node("a", "A", "D1", 300, 30, 210, True),
        Node("b", "B", "D1", 2000, 20, 140, True),
        Node("c", "C", "D2", 100, 25, 175, True),
    ]


def test_simulation_is_reproducible_and_optimised_helps():
    params = {
        "scenario_type": "demand_surge",
        "magnitude": 2.0,
        "disruption_days": 14,
        "horizon_days": 30,
        "district": "D1",
        "runs": 10,
    }
    meds = [{"id": "m", "name": "M", "unit_cost": 1.0, "cold_chain": False, "nodes": _nodes()}]
    a = simulate(meds, params, 7, 7, 14)
    b = simulate(meds, params, 7, 7, 14)
    assert a == b
    pol = a["policies"]
    assert pol["no_action"]["fill_rate"]["mean"] <= pol["baseline"]["fill_rate"]["mean"]
    assert pol["optimised"]["shortage_units"]["mean"] <= pol["no_action"]["shortage_units"]["mean"]
    assert "SIMULATED" in a["label"]


def test_projected_waste_follows_fefo_consumption():
    d = lambda n: TODAY + timedelta(days=n)  # noqa: E731
    horizon = d(60)
    assert projected_waste([(100, d(30))], 5.0, TODAY, horizon) == 0  # 150 consumable by day 30
    assert projected_waste([(400, d(30))], 5.0, TODAY, horizon) == 250  # only 150 used in time
    # lot 1: 50 of 100 used by day 10 (50 wasted); lot 2: 200 - (5*40 - 50) = 50 wasted
    assert projected_waste([(100, d(10)), (200, d(40))], 5.0, TODAY, horizon) == 100
    assert projected_waste([(80, d(20))], None, TODAY, horizon) == 80  # no demand: all of it expires
    assert projected_waste([(80, d(200))], None, TODAY, horizon) == 0  # beyond the expiry horizon


def test_consumable_before_counts_own_earlier_stock_and_transit():
    expires = TODAY + timedelta(days=30)
    assert consumable_before(expires, [], 10.0, TODAY, transit=2) == 280
    assert consumable_before(expires, [(100, TODAY + timedelta(days=20))], 10.0, TODAY, transit=2) == 180
    assert consumable_before(expires, [(100, TODAY + timedelta(days=90))], 10.0, TODAY, transit=2) == 280
    assert consumable_before(expires, [], None, TODAY, transit=2) == 0
