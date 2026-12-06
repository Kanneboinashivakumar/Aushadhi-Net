"""Crisis digital twin: SimPy discrete-event simulation with Monte Carlo replications.

Every replication draws one Poisson demand matrix and replays it through three policies
(common random numbers), so differences come from the policy, not from noise:
- baseline     : no disruption, standard (s, S) reordering
- no_action    : disruption, standard reordering
- optimised    : disruption, adaptive reorder from observed demand + daily lateral transfers
                 that never take a donor below its floor
All outputs are SIMULATED and must not be read as real patient outcomes.
"""

import math
from dataclasses import dataclass

import numpy as np
import simpy

SCENARIOS = {
    "demand_surge": (
        "Demand multiplied by `magnitude` in the affected district (or all) from day 3 for `disruption_days`."
    ),
    "supplier_delay": "Supplier lead time increased by `magnitude` days for orders placed during the disruption.",
    "route_disruption": "Deliveries into the affected district delayed by `magnitude` days during the disruption.",
    "cold_chain_failure": "On day 2, a `magnitude` fraction of cold-chain stock at affected facilities is lost.",
    "recall": "On day 2, a `magnitude` fraction of the medicine's stock is recalled network-wide.",
}
TRANSFER_FIXED_COST = 1500.0  # INR per transfer trip (assumption, shown in UI)
START_DAY = 3


@dataclass
class Node:
    fid: str
    name: str
    district: str
    stock: float
    rate: float
    safety: float
    cold_chain: bool


def _run_policy(
    nodes: list[Node],
    demand: np.ndarray,
    params: dict,
    policy: str,
    unit_cost: float,
    lead: float,
    review: float,
    cold_med: bool,
) -> dict:
    env = simpy.Environment()
    n, days = demand.shape
    stock = [nd.stock for nd in nodes]
    pipeline = [0.0] * n
    shortage, requested = [0.0] * n, [0.0] * n
    stockout_days = [0] * n
    seen = [[] for _ in range(n)]
    out = {"orders_units": 0.0, "transfers": 0, "transfer_units": 0.0, "daily_stock": []}
    disrupted = policy != "baseline"
    stype, mag = params["scenario_type"], float(params["magnitude"])
    end = START_DAY + int(params["disruption_days"])
    affected = [params.get("district") in (None, "", nd.district) for nd in nodes]

    def active(t: int) -> bool:
        return disrupted and START_DAY <= t < end

    def deliver(i: int, qty: float, delay: float):
        yield env.timeout(delay)
        stock[i] += qty
        pipeline[i] -= qty

    def order_lead(i: int, t: int) -> float:
        extra = 0.0
        if active(t) and stype == "supplier_delay":
            extra = mag
        if active(t) and stype == "route_disruption" and affected[i]:
            extra = mag
        return lead + extra

    def day_loop():
        for t in range(days):
            if disrupted and t == 2 and stype in ("recall", "cold_chain_failure"):
                for i in range(n):
                    hit = stype == "recall" or (cold_med and affected[i])
                    if hit:
                        stock[i] *= max(0.0, 1 - mag)
            for i in range(n):
                d = demand[i, t]
                if stype == "demand_surge" and active(t) and affected[i]:
                    d = round(d * mag)
                served = min(stock[i], d)
                stock[i] -= served
                shortage[i] += d - served
                requested[i] += d
                stockout_days[i] += int(served < d)
                seen[i].append(d)
            for i, nd in enumerate(nodes):
                # optimised policy re-estimates demand from the last 3 observed days
                rate = max(nd.rate, float(np.mean(seen[i][-3:]))) if policy == "optimised" else nd.rate
                lt = order_lead(i, t) if policy == "optimised" else lead
                s = math.ceil(rate * lt) + nd.safety
                big_s = math.ceil(rate * (lt + review)) + nd.safety
                if stock[i] + pipeline[i] < s:
                    q = big_s - stock[i] - pipeline[i]
                    pipeline[i] += q
                    out["orders_units"] += q
                    env.process(deliver(i, q, order_lead(i, t)))
            if policy == "optimised":
                rates = [max(nd.rate, float(np.mean(seen[i][-3:]))) for i, nd in enumerate(nodes)]
                needy = sorted(range(n), key=lambda i: stock[i] / max(rates[i], 1e-9))
                for r in needy:
                    cover = stock[r] / max(rates[r], 1e-9)
                    if cover >= lead:
                        break
                    need = rates[r] * lead + nodes[r].safety - stock[r]
                    for d in sorted(range(n), key=lambda i: -stock[i] / max(rates[i], 1e-9)):
                        if d == r or need <= 0:
                            continue
                        if cold_med and not (nodes[d].cold_chain and nodes[r].cold_chain):
                            continue
                        floor = rates[d] * lead + nodes[d].safety
                        give = min(need, stock[d] - floor)
                        if give >= 10:
                            stock[d] -= give
                            pipeline[r] += give
                            env.process(deliver(r, give, 1))
                            need -= give
                            out["transfers"] += 1
                            out["transfer_units"] += give
            out["daily_stock"].append(sum(stock))
            yield env.timeout(1)

    env.process(day_loop())
    env.run(until=days + 1)
    total_req = sum(requested)
    return {
        "requested": total_req,
        "shortage_units": sum(shortage),
        "stockout_days": sum(stockout_days),
        "per_facility_stockout_days": stockout_days,
        "transfers": out["transfers"],
        "transfer_units": out["transfer_units"],
        "cost": out["orders_units"] * unit_cost + out["transfers"] * TRANSFER_FIXED_COST,
        "daily_stock": out["daily_stock"],
    }


def simulate(medicines: list[dict], params: dict, seed: int, lead: float, review: float) -> dict:
    """medicines: [{id, name, unit_cost, cold_chain, nodes: [Node...]}]."""
    runs, days = int(params["runs"]), int(params["horizon_days"])
    rng = np.random.default_rng(seed)
    policies = ("baseline", "no_action", "optimised")
    agg = {
        p: {k: [] for k in ("fill_rate", "shortage_units", "stockout_days", "transfers", "transfer_units", "cost")}
        for p in policies
    }
    daily = {p: np.zeros(days) for p in policies}
    fac_names = [nd.name for nd in medicines[0]["nodes"]] if medicines else []
    fac_days = {p: np.zeros(len(fac_names)) for p in policies}
    for _ in range(runs):
        run_tot = {p: dict.fromkeys(agg[p], 0.0) | {"req": 0.0, "served": 0.0} for p in policies}
        for med in medicines:
            nodes = med["nodes"]
            demand = rng.poisson([[nd.rate] * days for nd in nodes]).astype(float)
            for p in policies:
                r = _run_policy(nodes, demand, params, p, med["unit_cost"], lead, review, med["cold_chain"])
                t = run_tot[p]
                t["shortage_units"] += r["shortage_units"]
                t["stockout_days"] += r["stockout_days"]
                t["transfers"] += r["transfers"]
                t["transfer_units"] += r["transfer_units"]
                t["cost"] += r["cost"]
                t["req"] += r["requested"]
                t["served"] += r["requested"] - r["shortage_units"]
                daily[p] += np.array(r["daily_stock"]) / runs
                fac_days[p] += np.array(r["per_facility_stockout_days"]) / runs
        for p in policies:
            t = run_tot[p]
            agg[p]["fill_rate"].append(t["served"] / t["req"] if t["req"] else 1.0)
            for k in ("shortage_units", "stockout_days", "transfers", "transfer_units", "cost"):
                agg[p][k].append(t[k])

    def summary(vals: list[float]) -> dict:
        a = np.array(vals)
        return {
            "mean": round(float(a.mean()), 4),
            "p10": round(float(np.percentile(a, 10)), 4),
            "p90": round(float(np.percentile(a, 90)), 4),
        }

    return {
        "label": "SIMULATED — synthetic demo data, not real patient outcomes",
        "policies": {p: {k: summary(v) for k, v in agg[p].items()} for p in policies},
        "daily_network_stock": {p: daily[p].round(1).tolist() for p in policies},
        "facility_stockout_days": [
            {"facility": name, **{p: round(float(fac_days[p][i]), 2) for p in policies}}
            for i, name in enumerate(fac_names)
        ],
        "runs": runs,
        "horizon_days": days,
    }
