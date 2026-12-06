"""API, RBAC, idempotency, websocket and end-to-end shortage-resolution tests."""

from datetime import UTC, datetime, timedelta
from urllib.parse import quote

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.models import Facility, Medicine
from tests.conftest import login


def ids(code_f: str, code_m: str):
    with SessionLocal() as db:
        f = db.scalar(select(Facility).where(Facility.code == code_f))
        m = db.scalar(select(Medicine).where(Medicine.code == code_m))
        return str(f.id), str(m.id)


def test_health_ready_and_auth_required(client):
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/ready").json()["status"] == "ready"
    assert client.get("/api/v1/dashboard/summary").status_code == 401
    assert client.get("/api/v1/inventory").status_code == 401


def test_login_with_password_and_bad_password(client):
    r = client.post("/api/v1/auth/login", json={"email": "admin@demo.aushadhi.net", "password": "wrong"})
    assert r.status_code == 401
    r = client.post("/api/v1/auth/login", json={"email": "admin@demo.aushadhi.net", "password": "AushadhiDemo#2026"})
    assert r.status_code == 200 and r.json()["role"] == "network_admin"
    assert "httponly" in r.headers["set-cookie"].lower()
    assert client.get("/api/v1/auth/me").json()["email"] == "admin@demo.aushadhi.net"


def test_signup_blocks_privileged_self_selection_and_pending_activation(client):
    base = {"full_name": "Test User", "email": "new@example.org", "password": "Str0ngPassword", "accept_terms": True}
    assert client.post("/api/v1/auth/signup", json={**base, "requested_role": "network_admin"}).status_code == 403
    r = client.post("/api/v1/auth/signup", json={**base, "requested_role": "viewer"})
    assert r.status_code == 201 and r.json()["status"] == "pending_approval"
    r = client.post("/api/v1/auth/login", json={"email": "new@example.org", "password": "Str0ngPassword"})
    assert r.status_code == 403


def test_invitation_grants_role(client):
    login(client, "network_admin")
    inv = client.post(
        "/api/v1/users/invitations",
        json={"email": "dist@example.org", "role": "district_admin", "district_scope": ["Hyderabad"]},
    ).json()
    client.post("/api/v1/auth/logout")
    r = client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "District Person",
            "email": "dist@example.org",
            "password": "Str0ngPassword1",
            "accept_terms": True,
            "invite_code": inv["code"],
        },
    )
    assert r.json() == {"status": "active", "role": "district_admin"}


def test_rbac_negative_cases(client):
    login(client, "viewer")
    assert client.post("/api/v1/redistribution/optimise", json={}).status_code == 403
    assert client.put("/api/v1/settings/rules", json={}).status_code in (403, 422)
    assert (
        client.post("/api/v1/users/invitations", json={"email": "x@example.org", "role": "viewer"}).status_code == 403
    )
    # facility-scoped officer cannot read another facility's batches or post stock there
    login(client, "inventory_officer")  # Hyderabad pharmacist
    sgr, amx = ids("SGR-DH", "AMX500")
    assert client.get(f"/api/v1/inventory/batches?facility_id={sgr}&medicine_id={amx}").status_code == 403
    assert (
        client.post(
            "/api/v1/inventory/issues", json={"facility_id": sgr, "medicine_id": amx, "quantity": 1}
        ).status_code
        == 403
    )
    hyd, _ = ids("HYD-DH", "AMX500")
    assert client.get(f"/api/v1/inventory/batches?facility_id={hyd}&medicine_id={amx}").status_code == 200
    rows = client.get("/api/v1/inventory?limit=100").json()["items"]
    assert rows and {r["facility_id"] for r in rows} == {hyd}


def test_inventory_lists_confidence_flags_and_fefo(client):
    login(client, "network_admin")
    inv = client.get("/api/v1/inventory?low_confidence=true&limit=100").json()
    assert any("RECONCILIATION_VARIANCE" in r["confidence"]["reasons"] for r in inv["items"])
    sgr, amx = ids("SGR-DH", "AMX500")
    batches = client.get(f"/api/v1/inventory/batches?facility_id={sgr}&medicine_id={amx}").json()
    expired = [b for b in batches if b["block_reason"] == "expired"]
    assert expired and expired[0]["fefo_rank"] is None
    ranks = [b["fefo_rank"] for b in batches if b["usable"]]
    assert ranks == sorted(ranks) and ranks[0] == 1


def test_reconcile_records_count_and_restores_confidence(client):
    login(client, "network_admin")
    vkb, ins = ids("VKB-CHC", "INS40")
    before = next(r for r in client.get(f"/api/v1/inventory?facility_id={vkb}&medicine_id={ins}").json()["items"])
    assert before["requires_verification"]
    r = client.post(
        "/api/v1/inventory/reconcile",
        json={"facility_id": vkb, "medicine_id": ins, "counted_quantity": before["on_hand"], "reason": "Cycle count"},
    )
    assert r.status_code == 200 and r.json()["confidence"]["score"] >= 90


def test_manual_transfer_violating_donor_floor_is_rejected(client):
    login(client, "network_admin")
    hyd, pcm = ids("HYD-DH", "PCM500")
    sdp, _ = ids("SDP-DH", "PCM500")
    r = client.post(
        "/api/v1/redistribution/proposals",
        json={"medicine_id": pcm, "source_facility_id": hyd, "destination_facility_id": sdp, "quantity": 50},
    )
    assert r.status_code == 422
    assert "DONOR_BELOW_SAFETY_FLOOR" in r.json()["detail"]["violations"]


def test_expiry_rescue_prevents_projected_waste(client):
    """Slow-moving stock that would expire unused is moved to a facility that will consume it in time."""
    login(client, "network_admin")
    bng, amx = ids("BNG-CHC", "AMX500")
    hyd, _ = ids("HYD-DH", "AMX500")
    opp = next(r for r in client.get("/api/v1/redistribution/expiry-rescue").json() if r["facility_id"] == bng)
    assert opp["medicine_id"] == amx and opp["projected_waste_units"] > 0 and opp["action"] == "transfer"
    assert (
        client.get("/api/v1/dashboard/summary").json()["kpis"]["projected_waste_units"] >= opp["projected_waste_units"]
    )
    best = next(o for o in opp["options"] if o["facility_id"] == hyd)
    body = {"medicine_id": amx, "source_facility_id": bng, "destination_facility_id": hyd}

    # Hyderabad is not short of amoxicillin, so a shortage transfer is refused ...
    r = client.post("/api/v1/redistribution/proposals", json={**body, "quantity": best["quantity"]})
    assert r.status_code == 422 and "EXCEEDS_RECIPIENT_NEED" in r.json()["detail"]["violations"]
    # ... but an expiry rescue within the waste and the recipient's consumption is allowed
    too_much = {**body, "quantity": opp["projected_waste_units"] + 1, "purpose": "expiry_rescue"}
    v = client.post("/api/v1/redistribution/check", json=too_much).json()["constraints"]["violations"]
    assert "EXCEEDS_PROJECTED_WASTE" in v
    r = client.post(
        "/api/v1/redistribution/proposals", json={**body, "quantity": best["quantity"], "purpose": "expiry_rescue"}
    )
    assert r.status_code == 201, r.text
    c = r.json()["constraints"]
    assert c["purpose"] == "expiry_rescue" and not c["violations"]
    assert c["fefo_plan"][0]["expires_on"] == opp["options"][0]["at_risk_expiry"]  # the at-risk batch moves first
    assert c["donor_after_transfer"] >= c["donor_floor"]


def test_end_to_end_shortage_resolution(client):
    """verify -> predict -> optimise -> approve -> dispatch -> receive -> live event -> audit."""
    login(client, "network_admin")
    risks = client.get("/api/v1/stockout-risks?risk=critical").json()["items"]
    assert risks
    fc = client.post("/api/v1/forecasts/run", json={"medicine_id": risks[0]["medicine_id"]}).json()
    assert fc["metrics"]["mae"] is not None and len(fc["forecast"]) == 28

    r = client.post("/api/v1/redistribution/optimise", json={}, headers={"Idempotency-Key": "run-1"})
    assert r.status_code == 201
    props = r.json()["proposals"]
    assert props
    again = client.post("/api/v1/redistribution/optimise", json={}, headers={"Idempotency-Key": "run-1"}).json()
    assert [p["id"] for p in again["proposals"]] == [p["id"] for p in props]
    for p in props:
        c = p["constraints"]
        assert c["donor_after_transfer"] >= c["donor_floor"]
        assert p["proposed_quantity"] <= c["recipient_shortfall"]
        assert not c["violations"]

    gated = next((p for p in props if p["requires_verification"]), None)
    if gated:
        r = client.post(f"/api/v1/redistribution/proposals/{gated['id']}/approve", json={})
        assert r.status_code == 409

    p = next(p for p in props if not p["requires_verification"])
    dst_before = client.get(
        f"/api/v1/inventory?facility_id={p['destination']['id']}&medicine_id={p['medicine']['id']}"
    ).json()["items"][0]
    since = (datetime.now(UTC) - timedelta(seconds=1)).isoformat()
    r = client.post(f"/api/v1/redistribution/proposals/{p['id']}/approve", json={"note": "ok"})
    assert r.status_code == 200 and r.json()["status"] == "approved"
    assert client.post(f"/api/v1/redistribution/proposals/{p['id']}/approve", json={}).status_code == 409
    assert client.post(f"/api/v1/transfers/{p['id']}/dispatch").json()["status"] == "in_transit"
    assert client.post(f"/api/v1/transfers/{p['id']}/receive", json={}).json()["status"] == "received"

    dst_after = client.get(
        f"/api/v1/inventory?facility_id={p['destination']['id']}&medicine_id={p['medicine']['id']}"
    ).json()["items"][0]
    assert dst_after["usable"] == dst_before["usable"] + p["proposed_quantity"]

    events = client.get("/api/v1/network/events", params={"since": since}).json()
    types = [e["type"] for e in events]
    assert {"transfer.approved", "transfer.dispatched", "transfer.received", "inventory.updated"} <= set(types)
    audit = client.get("/api/v1/audit-events?action=transfer").json()["items"]
    assert {"transfer.approved", "transfer.dispatched", "transfer.received"} <= {a["action"] for a in audit}
    csv = client.get("/api/v1/reports/audit.csv")
    assert csv.status_code == 200 and "transfer.approved" in csv.text


def test_procurement_four_eyes_and_idempotency(client):
    login(client, "procurement_officer")
    recs = client.get("/api/v1/procurement/recommendations").json()["items"]
    assert recs
    rec = recs[0]
    body = {
        "facility_id": rec["facility_id"],
        "supplier_id": rec["supplier"]["id"],
        "items": [{"medicine_id": rec["medicine_id"], "quantity": rec["quantity"]}],
    }
    a = client.post("/api/v1/purchase-orders", json=body, headers={"Idempotency-Key": "po-1"}).json()
    b = client.post("/api/v1/purchase-orders", json=body, headers={"Idempotency-Key": "po-1"}).json()
    assert a["id"] == b["id"] and a["status"] == "pending_approval"
    assert client.post(f"/api/v1/purchase-orders/{a['id']}/approve").status_code == 403  # no approve permission
    login(client, "network_admin")
    assert client.post(f"/api/v1/purchase-orders/{a['id']}/approve").json()["status"] == "approved"
    # pipeline now covers it: the same recommendation disappears or shrinks
    after = [
        r
        for r in client.get("/api/v1/procurement/recommendations").json()["items"]
        if r["facility_id"] == rec["facility_id"] and r["medicine_id"] == rec["medicine_id"]
    ]
    assert not after or after[0]["pipeline_units"] >= rec["quantity"]


def test_simulation_endpoint_compares_three_policies(client):
    login(client, "network_admin")
    r = client.post(
        "/api/v1/simulations",
        json={"name": "Monsoon surge", "scenario_type": "demand_surge", "magnitude": 1.8, "runs": 5, "seed": 3},
    )
    assert r.status_code == 201
    res = r.json()["results"]
    assert set(res["policies"]) == {"baseline", "no_action", "optimised"}
    assert "SIMULATED" in res["label"]
    login(client, "viewer")
    assert (
        client.post(
            "/api/v1/simulations", json={"name": "x" * 5, "scenario_type": "recall", "magnitude": 0.5}
        ).status_code
        == 403
    )


def test_websocket_requires_auth_streams_and_replays(client: TestClient):
    from starlette.websockets import WebSocketDisconnect

    try:
        with client.websocket_connect("/api/v1/network/stream") as ws:
            ws.receive_json()
        raise AssertionError("unauthenticated websocket should be closed")
    except WebSocketDisconnect as e:
        assert e.code == 4401
    login(client, "network_admin")
    since = datetime.now(UTC).isoformat()
    hyd, pcm = ids("HYD-DH", "AMX500")
    with client.websocket_connect("/api/v1/network/stream") as ws:
        assert ws.receive_json()["type"] == "hello"
        assert (
            client.post(
                "/api/v1/inventory/issues", json={"facility_id": hyd, "medicine_id": pcm, "quantity": 3}
            ).status_code
            == 201
        )
        msg = ws.receive_json()
        while msg["type"] != "inventory.updated":
            msg = ws.receive_json()
        assert msg["facility_id"] == hyd and msg["payload"]["change"] == -3
        first_id = msg["id"]
    # reconnect with a since cursor -> missed events are replayed
    with client.websocket_connect(f"/api/v1/network/stream?since={quote(since)}") as ws:
        assert ws.receive_json()["type"] == "hello"
        assert ws.receive_json()["id"] == first_id


def test_ws_token_for_cross_domain_frontend(client: TestClient):
    login(client, "network_admin")
    token = client.get("/api/v1/auth/ws-token").json()["token"]
    client.cookies.clear()
    with client.websocket_connect(f"/api/v1/network/stream?token={token}") as ws:
        assert ws.receive_json()["type"] == "hello"
    # a stream token must never work as a session
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_pagination_bounds(client):
    login(client, "network_admin")
    assert client.get("/api/v1/inventory?limit=500").status_code == 422
    page = client.get("/api/v1/inventory?limit=10&offset=10").json()
    assert len(page["items"]) == 10 and page["total"] == 300


def test_assistant_falls_back_without_key(client):
    login(client, "network_admin")
    hyd, pcm = ids("HYD-DH", "PCM500")
    r = client.post(
        "/api/v1/assistant/explain", json={"topic": "stockout_risk", "facility_id": hyd, "medicine_id": pcm}
    ).json()
    assert r["engine"] == "deterministic_template" and r["citations"]
    assert str(r["facts"]["usable"]) in r["text"]
