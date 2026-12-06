"""Procurement planning: (s, S) reorder policy using supplier lead time.

pipeline        = open purchase-order units + inbound approved/in-transit transfer units
reorder point s = ceil(mean daily demand x supplier lead time) + safety stock
order-up-to S   = ceil(mean daily demand x (supplier lead time + review period)) + safety stock
recommend when usable + pipeline < s; quantity = S - usable - pipeline rounded up to the MOQ.
Supplier score  = 0.5 on-time rate + 0.3 quality + 0.2 (1 - lead time / slowest lead time).
"""

import math


def supplier_score(on_time: float, quality: float, lead: float, max_lead: float) -> float:
    return round(0.5 * on_time + 0.3 * quality + 0.2 * (1 - lead / max_lead if max_lead else 1), 4)


def net_requirement(
    avg_daily: float | None,
    usable: int,
    safety_stock: int,
    pipeline: int,
    lead_time: float,
    review_days: float,
    moq: int,
) -> dict:
    if not avg_daily:
        return {"recommend": False, "quantity": 0, "reason": "no_recent_demand"}
    s = math.ceil(avg_daily * lead_time) + safety_stock
    big_s = math.ceil(avg_daily * (lead_time + review_days)) + safety_stock
    position = usable + pipeline
    if position >= s:
        return {
            "recommend": False,
            "quantity": 0,
            "reorder_point": s,
            "order_up_to": big_s,
            "inventory_position": position,
            "reason": "above_reorder_point",
        }
    raw = big_s - position
    qty = math.ceil(raw / moq) * moq if moq > 0 else raw
    return {
        "recommend": True,
        "quantity": qty,
        "raw_quantity": raw,
        "reorder_point": s,
        "order_up_to": big_s,
        "inventory_position": position,
        "reason": "below_reorder_point",
    }
