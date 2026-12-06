"""Grounded explanations. The backend computes every number; the LLM (optional) only rephrases
the supplied facts. Without GEMINI_API_KEY, a deterministic template is used."""

import json
import logging

import httpx

from app.config import get_settings

log = logging.getLogger(__name__)

SYSTEM = (
    "You explain medicine supply decisions to pharmacists. Use ONLY the JSON facts given. "
    "Do not invent numbers, do not give medical or prescribing advice, do not approve actions. "
    "Write 3-5 short sentences in plain English and mention which facts you used."
)


def template_explanation(topic: str, facts: dict) -> str:
    if topic == "stockout_risk":
        return (
            f"{facts['medicine']} at {facts['facility']} has {facts['usable']} usable units against a mean "
            f"demand of {facts['avg_daily']} units/day, i.e. {facts['days_of_stock']} days of stock. Lead-time "
            f"demand ({facts['lead_time_demand']}) plus safety stock ({facts['safety_stock']}) exceeds usable stock "
            f"by {facts['shortfall']} units, so the risk level is {facts['risk']}. Data confidence is "
            f"{facts['confidence']}/100"
            + (" — physically verify the count before acting." if facts["requires_verification"] else ".")
        )
    if topic == "proposal" and facts["constraints"].get("rescue"):
        c, r = facts["constraints"], facts["constraints"]["rescue"]
        return (
            f"Expiry rescue: {facts['quantity']} units of {facts['medicine']} at {facts['source']} are projected to "
            f"expire unused ({r['projected_waste']} units at the current consumption rate). {facts['destination']} "
            f"will consume up to {r['recipient_capacity']} units before the batch expires on {r['at_risk_expiry']}, "
            f"so the transfer prevents waste. The donor keeps {c['donor_after_transfer']} units, above its floor of "
            f"{c['donor_floor']}. Approval by an authorised user is required."
        )
    if topic == "proposal":
        c = facts["constraints"]
        return (
            f"Transfer {facts['quantity']} units of {facts['medicine']} from {facts['source']} to "
            f"{facts['destination']}. The donor keeps {c['donor_after_transfer']} units, above its floor of "
            f"{c['donor_floor']}; the recipient's validated shortfall is {c['recipient_shortfall']}. Distance "
            f"{c['distance_km']} km (~{c['transit_days']} day transit, schematic). Batches are picked FEFO with at "
            f"least {c['min_remaining_shelf_days']} days of shelf life on arrival. "
            "Approval by an authorised user is required."
        )
    return json.dumps(facts, default=str)


def explain(topic: str, facts: dict, citations: list[str]) -> dict:
    s = get_settings()
    text, engine = template_explanation(topic, facts), "deterministic_template"
    if s.gemini_api_key:
        try:
            r = httpx.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{s.gemini_model}:generateContent",
                headers={"x-goog-api-key": s.gemini_api_key},
                json={
                    "systemInstruction": {"parts": [{"text": SYSTEM}]},
                    "contents": [{"parts": [{"text": json.dumps(facts, default=str)}]}],
                    "generationConfig": {"temperature": 0.2, "maxOutputTokens": 300},
                },
                timeout=12,
            )
            r.raise_for_status()
            text = r.json()["candidates"][0]["content"]["parts"][0]["text"].strip()
            engine = f"gemini:{s.gemini_model}"
        except (httpx.HTTPError, KeyError, IndexError) as e:  # fall back, never fail the request
            log.warning("Gemini unavailable, using template: %s", e)
    return {"text": text, "engine": engine, "facts": facts, "citations": citations}
