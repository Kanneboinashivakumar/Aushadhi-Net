"""Inventory writes, facility admin, settings, user management, search and the AI assistant."""

from datetime import timedelta

import httpx
import pytest

from app.config import get_settings
from app.models import local_today
from tests.conftest import login
from tests.test_api import ids


def _position(client, facility_id, medicine_id):
    return client.get(f"/api/v1/inventory?facility_id={facility_id}&medicine_id={medicine_id}").json()["items"][0]


def _first_critical_risk(client):
    return client.get("/api/v1/stockout-risks?risk=critical").json()["items"][0]


def test_receipt_adds_usable_stock_once_per_idempotency_key(client):
    login(client, "network_admin")
    hyd, pcm = ids("HYD-DH", "PCM500")
    before = _position(client, hyd, pcm)["usable"]
    body = {
        "facility_id": hyd,
        "medicine_id": pcm,
        "batch_number": "PCM-TEST-01",
        "quantity": 500,
        "expires_on": (local_today() + timedelta(days=400)).isoformat(),
    }
    key = {"Idempotency-Key": "receipt-1"}
    assert client.post("/api/v1/inventory/receipts", json=body, headers=key).status_code == 201
    assert client.post("/api/v1/inventory/receipts", json=body, headers=key).json() == {"status": "duplicate_ignored"}
    assert _position(client, hyd, pcm)["usable"] == before + 500

    expired = {**body, "batch_number": "PCM-TEST-02", "expires_on": local_today().isoformat()}
    assert client.post("/api/v1/inventory/receipts", json=expired).status_code == 422
    assert client.post("/api/v1/inventory/receipts", json=body).status_code == 409  # same batch number


def test_recall_removes_batch_from_usable_stock_and_is_final(client):
    login(client, "network_admin")
    hyd, pcm = ids("HYD-DH", "PCM500")
    batches = client.get(f"/api/v1/inventory/batches?facility_id={hyd}&medicine_id={pcm}").json()
    batch = next(b for b in batches if b["usable"])
    before = _position(client, hyd, pcm)["usable"]
    url = f"/api/v1/inventory/batches/{batch['id']}/status"

    assert client.post(url, json={"quarantine_status": "recalled", "reason": "Manufacturer recall"}).status_code == 200
    assert _position(client, hyd, pcm)["usable"] == before - batch["available_quantity"]
    assert client.post(url, json={"quarantine_status": "clear", "reason": "Release attempt"}).status_code == 409


def test_adjustments_need_a_reason_and_a_non_zero_quantity(client):
    login(client, "network_admin")
    hyd, pcm = ids("HYD-DH", "PCM500")
    batch = client.get(f"/api/v1/inventory/batches?facility_id={hyd}&medicine_id={pcm}").json()[0]
    url = "/api/v1/inventory/adjustments"

    assert client.post(url, json={"batch_id": batch["id"], "quantity_delta": 0, "reason": "Recount"}).status_code == 422
    assert client.post(url, json={"batch_id": batch["id"], "quantity_delta": -2, "reason": ""}).status_code == 422
    ok = {"batch_id": batch["id"], "quantity_delta": -2, "reason": "Damaged strips"}
    assert client.post(url, json=ok).status_code == 201


def test_inventory_export_is_csv(client):
    login(client, "network_admin")
    r = client.get("/api/v1/inventory/export.csv")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert len(r.text.splitlines()) > 1


def test_facility_admin_create_duplicate_validate_and_deactivate(client):
    new = {
        "code": "TST-PHC",
        "name": "Test PHC",
        "facility_type": "phc",
        "district": "Hyderabad",
        "latitude": 17.4,
        "longitude": 78.5,
    }
    login(client, "viewer")
    assert client.post("/api/v1/facilities", json=new).status_code == 403

    login(client, "network_admin")
    fid = client.post("/api/v1/facilities", json=new).json()["id"]
    assert client.post("/api/v1/facilities", json=new).status_code == 409
    assert client.post("/api/v1/facilities", json={**new, "code": "FAR-PHC", "latitude": 28.6}).status_code == 422
    assert client.patch(f"/api/v1/facilities/{fid}", json={"is_active": False}).status_code == 200
    assert client.get(f"/api/v1/facilities/{fid}").json()["is_active"] is False


def test_network_rules_drive_calculations_and_are_admin_only(client):
    login(client, "network_admin")
    hyd, pcm = ids("HYD-DH", "PCM500")
    rules = client.get("/api/v1/settings").json()["rules"]
    before = _position(client, hyd, pcm)["safety_stock"]

    doubled = {**rules, "safety_stock_days": rules["safety_stock_days"] * 2}
    assert client.put("/api/v1/settings/rules", json=doubled).status_code == 200
    assert _position(client, hyd, pcm)["safety_stock"] > before
    assert client.put("/api/v1/settings/rules", json={**rules, "max_transfer_km": 0}).status_code == 422

    login(client, "procurement_officer")
    assert client.put("/api/v1/settings/rules", json=rules).status_code == 403


def test_user_management_protects_the_acting_admin(client):
    login(client, "network_admin")
    me = client.get("/api/v1/auth/me").json()
    viewer = next(u for u in client.get("/api/v1/users").json() if u["role"] == "viewer")

    assert client.patch(f"/api/v1/users/{me['id']}/role", json={"role": "viewer"}).status_code == 409
    assert client.patch(f"/api/v1/users/{me['id']}/status", json={"is_active": False}).status_code == 409
    r = client.patch(f"/api/v1/users/{viewer['id']}/role", json={"role": "procurement_officer"})
    assert r.status_code == 200 and r.json()["role"] == "procurement_officer"
    assert client.patch(f"/api/v1/users/{viewer['id']}/status", json={"is_active": False}).status_code == 200

    actions = {a["action"] for a in client.get("/api/v1/audit-events?action=user").json()["items"]}
    assert {"user.role_changed", "user.status_changed"} <= actions


def test_global_search_finds_medicines_and_rejects_short_queries(client):
    login(client, "viewer")
    r = client.get("/api/v1/search?q=amox")
    assert r.status_code == 200 and "Amoxicillin" in r.text
    assert client.get("/api/v1/search?q=a").status_code == 422


@pytest.fixture
def gemini_key(monkeypatch):
    monkeypatch.setattr(get_settings(), "gemini_api_key", "test-key")


def test_assistant_uses_gemini_when_configured(client, gemini_key, monkeypatch):
    def fake_post(url, **kwargs):
        assert kwargs["headers"]["x-goog-api-key"] == "test-key"
        body = {"candidates": [{"content": {"parts": [{"text": "Grounded explanation."}]}}]}
        return httpx.Response(200, json=body, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", fake_post)
    login(client, "network_admin")
    risk = _first_critical_risk(client)
    body = {"topic": "stockout_risk", "facility_id": risk["facility_id"], "medicine_id": risk["medicine_id"]}
    r = client.post("/api/v1/assistant/explain", json=body).json()
    assert r["text"] == "Grounded explanation." and r["engine"].startswith("gemini:")


def test_assistant_falls_back_to_template_when_gemini_fails(client, gemini_key, monkeypatch):
    def failing_post(url, **kwargs):
        raise httpx.ConnectTimeout("timeout")

    monkeypatch.setattr(httpx, "post", failing_post)
    login(client, "network_admin")
    risk = _first_critical_risk(client)
    body = {"topic": "stockout_risk", "facility_id": risk["facility_id"], "medicine_id": risk["medicine_id"]}
    r = client.post("/api/v1/assistant/explain", json=body).json()
    assert r["engine"] == "deterministic_template" and risk["medicine"] in r["text"]
