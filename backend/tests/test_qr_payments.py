"""Simulated QR payment subsystem: discovery, atomic virtual transfers, isolation and demo reset."""

import base64
import hashlib
import hmac
import json
from datetime import timedelta

from sqlalchemy import select

from app.models.entities import (
    PaymentAuditLog, PaymentLedgerEntry, PaymentProfile, PaymentProviderEvent,
    PaymentQRToken, PaymentRequest, PaymentTransaction, Transaction,
)
from app.models.entities import utcnow
from app.services.demo import DEMO_ACCOUNT_PASSWORD, DEMO_QR_ACCOUNTS


def _demo_accounts(client):
    resp = client.post("/api/auth/demo-accounts")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["note"] == "SIMULATED — no real money moves"
    assert len(body["accounts"]) == 2
    return {a["email"]: a for a in body["accounts"]}


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_demo_accounts_qr_generate_me_revoke_scan_and_expiry(client, db_session):
    accounts = _demo_accounts(client)
    a = accounts["demoA@kanjoospocket.local"]
    b = accounts["demoB@kanjoospocket.local"]
    assert a["password"] == DEMO_ACCOUNT_PASSWORD == b["password"]
    assert a["virtual_balance"] == "5000.00"
    assert b["virtual_balance"] == "2000.00"
    ha, hb = _auth(a["token"]), _auth(b["token"])

    # /me auto-creates one active token; repeated reads return the same token.
    me = client.get("/api/payments/qr/me", headers=ha)
    assert me.status_code == 200, me.text
    qr = me.json()
    assert qr["version"] == "1"
    assert qr["is_simulated"] is True
    assert qr["profile_balance"] == "5000.00"
    assert qr["payload"] == f"kanjoos-pocket-ai://v1/pay?token={qr['token']}"
    assert qr["qr_data_url"].startswith("data:image/png;base64,")
    png = base64.b64decode(qr["qr_data_url"].split(",", 1)[1])
    assert png.startswith(b"\x89PNG\r\n\x1a\n")
    assert client.get("/api/payments/qr/me", headers=ha).json()["token"] == qr["token"]

    # A valid scan resolves the receiver but never moves money.
    scan = client.post("/api/payments/qr/scan", json={"qr_payload": qr["payload"]}, headers=hb)
    assert scan.status_code == 200, scan.text
    body = scan.json()
    assert body["valid"] is True
    assert body["is_simulated"] is True
    assert body["expires_at"]
    assert body["receiver"]["full_name"] == "Aarav (Demo A)"
    assert body["receiver"]["verified_phone_masked"] == "+91******0001"
    assert body["receiver"]["payment_identity"].endswith("@simulated")
    assert client.get("/api/payments/me", headers=ha).json()["virtual_balance"] == "5000.00"
    assert client.get("/api/payments/me", headers=hb).json()["virtual_balance"] == "2000.00"

    # Generate revokes the old token.
    fresh = client.post("/api/payments/qr/generate", headers=ha).json()
    assert fresh["token"] != qr["token"]
    old_scan = client.post("/api/payments/qr/scan", json={"qr_payload": qr["payload"]}, headers=hb).json()
    assert old_scan["valid"] is False and old_scan["reason"] == "revoked"
    assert client.post("/api/payments/qr/scan", json={"qr_payload": fresh["payload"]}, headers=hb).json()["valid"] is True

    # Malformed and unknown token reasons.
    bad = client.post("/api/payments/qr/scan", json={"qr_payload": "not-a-kanjoos-qr"}, headers=hb).json()
    assert bad == {"valid": False, "reason": "invalid_format", "is_simulated": True}
    unknown_payload = "kanjoos-pocket-ai://v1/pay?token=" + "A" * 32
    unknown = client.post("/api/payments/qr/scan", json={"qr_payload": unknown_payload}, headers=hb).json()
    assert unknown["reason"] == "unknown_token"

    # Explicit revoke is idempotent.
    assert client.post("/api/payments/qr/revoke", headers=ha).json() == {"revoked": True}
    assert client.post("/api/payments/qr/scan", json={"qr_payload": fresh["payload"]}, headers=hb).json()["reason"] == "revoked"
    assert client.post("/api/payments/qr/revoke", headers=ha).json() == {"revoked": True}

    # Expired token (24h TTL) is reported distinctly.
    expired = client.get("/api/payments/qr/me", headers=ha).json()
    row = db_session.scalar(select(PaymentQRToken).where(PaymentQRToken.token == expired["token"]))
    row.expires_at = utcnow() - timedelta(minutes=1)
    db_session.commit()
    result = client.post("/api/payments/qr/scan", json={"qr_payload": expired["payload"]}, headers=hb).json()
    assert result["valid"] is False and result["reason"] == "expired"
    assert result["expires_at"]


def test_phone_lookup_privacy_and_rate_limit(client, register):
    accounts = _demo_accounts(client)
    ha = _auth(accounts["demoA@kanjoospocket.local"]["token"])
    _, reg_h, reg_user = register("unverified@example.com", "Unverified Student")

    # Unverified / unknown numbers are indistinguishable (no enumeration).
    missing = client.post("/api/payments/lookup-user", json={"phone_number": "9876543210"}, headers=ha).json()
    unverified = client.post("/api/payments/lookup-user", json={"phone_number": "9000000009"}, headers=reg_h).json()
    assert missing == {"found": False} == unverified

    found = client.post("/api/payments/lookup-user", json={"phone_number": "9000000002"}, headers=ha)
    assert found.status_code == 200, found.text
    assert found.json()["found"] is True
    user = found.json()["user"]
    assert user["full_name"] == "Diya (Demo B)"
    assert user["verified_phone_masked"] == "+91******0002"
    assert user["id"] != reg_user["id"]
    assert client.post(
        "/api/payments/lookup-user",
        json={"phone_number": "9000000001", "country_code": "+91"},
        headers=reg_h,
    ).json()["user"]["full_name"] == "Aarav (Demo A)"

    # Strict lookup rate limit: 20/min per client bucket.
    statuses = [
        client.post("/api/payments/lookup-user", json={"phone_number": "9000000001"}, headers=ha).status_code
        for _ in range(21)
    ]
    assert 429 in statuses


def test_initiate_confirm_atomic_debit_credit_history_and_receipt(client, db_session):
    accounts = _demo_accounts(client)
    a = accounts["demoA@kanjoospocket.local"]
    b = accounts["demoB@kanjoospocket.local"]
    ha, hb = _auth(a["token"]), _auth(b["token"])

    assert client.post("/api/budgets", json={
        "period": "monthly", "total_limit": "10000.00",
    }, headers=ha).status_code == 201
    before_a_dash = client.get("/api/dashboard", headers=ha).json()
    before_b_dash = client.get("/api/dashboard", headers=hb).json()

    init = client.post("/api/payments/initiate", json={
        "receiver_id": client.post("/api/payments/lookup-user", json={"phone_number": "9000000002"}, headers=ha).json()["user"]["id"],
        "amount": "500.00",
        "description": "Books",
        "idempotency_key": "idem-books-500",
    }, headers=ha)
    assert init.status_code == 200, init.text
    pending = init.json()
    assert pending["status"] == "pending"
    assert pending["mode"] == "simulated"
    assert pending["requires_confirmation"] is True
    assert pending["amount"] == "500.00"
    assert pending["receiver"]["full_name"] == "Diya (Demo B)"
    assert startswith_ref(pending["reference"])

    # Same idempotency key is idempotent; no balance has moved yet.
    again = client.post("/api/payments/initiate", json={
        "receiver_id": pending["receiver"]["id"], "amount": "500.00",
        "description": "Books", "idempotency_key": "idem-books-500",
    }, headers=ha).json()
    assert again["transaction_id"] == pending["transaction_id"]
    assert again["reference"] == pending["reference"]
    assert client.get("/api/payments/me", headers=ha).json()["virtual_balance"] == "5000.00"
    assert client.get("/api/payments/me", headers=hb).json()["virtual_balance"] == "2000.00"

    confirmed = client.post("/api/payments/confirm", json={
        "transaction_id": pending["transaction_id"], "idempotency_key": "confirm-books-500",
    }, headers=ha)
    assert confirmed.status_code == 200, confirmed.text
    result = confirmed.json()
    assert result["status"] == "successful"
    assert result["mode"] == "simulated"
    assert result["amount"] == "500.00"
    assert result["sender_balance_after"] == "4500.00"
    assert result["receiver_balance_after"] == "2500.00"
    assert len(result["linked_transaction_ids"]) == 2
    receipt = result["receipt"]
    assert receipt["reference"] == pending["reference"]
    assert receipt["sender_name"] == "Aarav (Demo A)"
    assert receipt["receiver_name"] == "Diya (Demo B)"
    assert receipt["amount"] == "500.00"
    assert receipt["description"] == "Books"
    assert receipt["mode"] == "simulated" and receipt["status"] == "successful"
    assert receipt["timestamp"]

    # Linked wallet transactions, ledger entries and payment audit trail.
    linked = db_session.scalars(
        select(Transaction).where(Transaction.id.in_(result["linked_transaction_ids"]))
    ).all()
    assert len(linked) == 2
    sender_tx = next(t for t in linked if t.type == "expense")
    receiver_tx = next(t for t in linked if t.type == "income")
    assert sender_tx.category == "Transfer" and receiver_tx.category == "Transfer"
    assert "SIMULATED PAYMENT" in sender_tx.description and pending["reference"] in sender_tx.description
    assert "SIMULATED PAYMENT" in receiver_tx.description and pending["reference"] in receiver_tx.description

    ledger = db_session.scalars(
        select(PaymentLedgerEntry).where(PaymentLedgerEntry.payment_transaction_id == pending["transaction_id"])
    ).all()
    assert {(e.direction, str(e.amount), str(e.balance_after)) for e in ledger} == {
        ("debit", "500.00", "4500.00"), ("credit", "500.00", "2500.00"),
    }
    assert db_session.scalars(select(PaymentAuditLog).where(PaymentAuditLog.action == "payment_confirm")).all()

    # Dashboard / budget recompute on next read without a cache refresh step.
    after_a_dash = client.get("/api/dashboard", headers=ha).json()
    after_b_dash = client.get("/api/dashboard", headers=hb).json()
    assert after_a_dash["budget"]["spent"] == "500.00"
    assert after_a_dash["budget"]["remaining"] == "9500.00"
    assert float(after_a_dash["wallet"]["balance"]) == float(before_a_dash["wallet"]["balance"]) - 500.0
    assert float(after_b_dash["wallet"]["balance"]) == float(before_b_dash["wallet"]["balance"]) + 500.0
    assert client.get("/api/payments/me", headers=ha).json()["virtual_balance"] == "4500.00"
    assert client.get("/api/payments/me", headers=hb).json()["virtual_balance"] == "2500.00"

    # Duplicate confirm -> 409, never double-debit.
    dup = client.post("/api/payments/confirm", json={"transaction_id": pending["transaction_id"]}, headers=ha)
    assert dup.status_code == 409
    assert client.get("/api/payments/me", headers=ha).json()["virtual_balance"] == "4500.00"
    assert client.get("/api/payments/me", headers=hb).json()["virtual_balance"] == "2500.00"

    # Receipt read allowed only to sender or receiver.
    receipt_get = client.get(f"/api/payments/{pending['transaction_id']}", headers=hb)
    assert receipt_get.status_code == 200
    assert receipt_get.json()["reference"] == pending["reference"]
    assert client.get(f"/api/payments/{pending['transaction_id']}", headers=ha).json()["status"] == "successful"

    # History + filters.
    hist_a = client.get("/api/payments/history", headers=ha).json()
    assert hist_a["total"] == 1
    assert hist_a["items"][0]["direction"] == "sent"
    assert hist_a["items"][0]["counterparty_name"] == "Diya (Demo B)"
    hist_b = client.get("/api/payments/history?direction=received&status=successful", headers=hb).json()
    assert hist_b["total"] == 1
    assert hist_b["items"][0]["direction"] == "received"
    assert client.get("/api/payments/history?direction=sent", headers=hb).json()["total"] == 0


def startswith_ref(reference):
    return reference.startswith("KJP-")


def test_insufficient_balance_and_input_validation(client, db_session, register):
    accounts = _demo_accounts(client)
    ha = _auth(accounts["demoA@kanjoospocket.local"]["token"])
    _, third_h, third = register("third@example.com", "Third Student")
    receiver_id = client.post("/api/payments/lookup-user", json={"phone_number": "9000000002"}, headers=ha).json()["user"]["id"]

    assert client.post("/api/payments/initiate", json={
        "receiver_id": receiver_id, "amount": "0",
    }, headers=ha).status_code == 422
    assert client.post("/api/payments/initiate", json={
        "receiver_id": receiver_id, "amount": "-10.00",
    }, headers=ha).status_code == 422
    assert client.post("/api/payments/initiate", json={
        "receiver_id": 999999, "amount": "10.00",
    }, headers=ha).status_code == 404
    self_id = client.get("/api/auth/me", headers=ha).json()["id"]
    assert client.post("/api/payments/initiate", json={
        "receiver_id": self_id, "amount": "10.00",
    }, headers=ha).status_code == 400

    too_much = client.post("/api/payments/initiate", json={
        "receiver_id": receiver_id, "amount": "6000.00", "idempotency_key": "too-much-1",
    }, headers=ha)
    assert too_much.status_code == 200
    tx_id = too_much.json()["transaction_id"]
    fail = client.post("/api/payments/confirm", json={"transaction_id": tx_id}, headers=ha)
    assert fail.status_code == 400
    assert "Insufficient" in fail.json()["detail"]
    assert client.get("/api/payments/me", headers=ha).json()["virtual_balance"] == "5000.00"
    assert client.get("/api/payments/me", headers=_auth(accounts["demoB@kanjoospocket.local"]["token"])).json()["virtual_balance"] == "2000.00"
    assert db_session.scalar(
        select(PaymentLedgerEntry).where(PaymentLedgerEntry.payment_transaction_id == tx_id)
    ) is None

    # Idempotency key cannot be hijacked by another sender.
    conflict = client.post("/api/payments/initiate", json={
        "receiver_id": receiver_id, "amount": "10.00", "idempotency_key": "too-much-1",
    }, headers=third_h)
    assert conflict.status_code == 409


def test_payment_request_create_and_accept(client, db_session):
    accounts = _demo_accounts(client)
    ha = _auth(accounts["demoA@kanjoospocket.local"]["token"])
    hb = _auth(accounts["demoB@kanjoospocket.local"]["token"])
    a_id = client.get("/api/auth/me", headers=ha).json()["id"]

    req = client.post("/api/payments/request", json={
        "phone_number": "9000000001", "amount": "750.00", "description": "Canteen",
    }, headers=hb)
    assert req.status_code == 200, req.text
    pr = req.json()
    assert pr["status"] == "pending" and pr["amount"] == "750.00"
    assert pr["requester_id"] == hb_user_id(client, hb) and pr["receiver_id"] == a_id

    assert client.post(f"/api/payments/{pr['id']}/accept", headers=hb).status_code == 403
    accepted = client.post(f"/api/payments/{pr['id']}/accept", headers=ha)
    assert accepted.status_code == 200, accepted.text
    out = accepted.json()
    assert out["status"] == "successful" and out["mode"] == "simulated"
    assert out["sender_balance_after"] == "1250.00"
    assert out["receiver_balance_after"] == "5750.00"
    assert out["receipt"]["description"] == "Canteen"
    assert len(out["linked_transaction_ids"]) == 2
    row = db_session.get(PaymentRequest, pr["id"])
    assert row.status == "accepted" and row.responded_at is not None
    assert client.post(f"/api/payments/{pr['id']}/accept", headers=ha).status_code == 409

    # Insufficient balance leaves the request pending.
    big = client.post("/api/payments/request", json={
        "receiver_id": a_id, "amount": "99999.00",
    }, headers=hb).json()
    assert client.post(f"/api/payments/{big['id']}/accept", headers=ha).status_code == 400
    assert db_session.get(PaymentRequest, big["id"]).status == "pending"


def hb_user_id(client, hb):
    return client.get("/api/auth/me", headers=hb).json()["id"]


def test_provider_webhook_disabled_and_signature_check(client, db_session, monkeypatch):
    body = {"provider": "external", "event_id": "evt-1", "status": "settled"}
    resp = client.post("/api/payments/provider/webhook", json=body)
    assert resp.status_code == 503
    assert resp.json() == {
        "detail": "Live payment provider is disabled",
        "code": "payment_provider_disabled",
    }
    assert db_session.scalars(select(PaymentProviderEvent)).all() == []

    # When explicitly enabled, unsigned/invalid events are rejected and logged, never settled.
    monkeypatch.setenv("LIVE_PAYMENT_PROVIDER_ENABLED", "true")
    secret = "test-webhook-secret-with-at-least-32-characters"
    monkeypatch.setenv("LIVE_PAYMENT_PROVIDER_SECRET", secret)
    bad = client.post("/api/payments/provider/webhook", json=body, headers={"X-Provider-Signature": "bad"})
    assert bad.status_code == 401
    logged = db_session.scalar(select(PaymentProviderEvent).where(PaymentProviderEvent.event_id == "evt-1"))
    assert logged is not None and logged.signature_valid is False and logged.status == "rejected"

    raw = json.dumps(body).encode("utf-8")
    sig = hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).hexdigest()
    ok = client.post(
        "/api/payments/provider/webhook", content=raw,
        headers={"Content-Type": "application/json", "X-Provider-Signature": sig},
    )
    assert ok.status_code == 202
    assert ok.json()["status"] == "acknowledged"

    # Timestamped signatures bind the event to a 5-minute replay window and redact PII in logs.
    import time
    ts = str(int(time.time()))
    body2 = {"provider": "external", "event_id": "evt-2", "status": "settled",
             "payload": {"phone_number": "+919876543210", "api_key": "sensitive"}}
    raw2 = json.dumps(body2).encode("utf-8")
    sig2 = hmac.new(secret.encode("utf-8"), f"{ts}.".encode("ascii") + raw2, hashlib.sha256).hexdigest()
    ok2 = client.post(
        "/api/payments/provider/webhook", content=raw2,
        headers={"Content-Type": "application/json", "X-Provider-Timestamp": ts, "X-Provider-Signature": sig2},
    )
    assert ok2.status_code == 202
    stored = db_session.scalar(select(PaymentProviderEvent).where(PaymentProviderEvent.event_id == "evt-2"))
    assert stored is not None and "sensitive" not in stored.payload_json and "9876543210" not in stored.payload_json
    stale = str(int(time.time()) - 3600)
    stale_sig = hmac.new(secret.encode("utf-8"), f"{stale}.".encode("ascii") + raw2, hashlib.sha256).hexdigest()
    assert client.post(
        "/api/payments/provider/webhook", content=raw2,
        headers={"Content-Type": "application/json", "X-Provider-Timestamp": stale, "X-Provider-Signature": stale_sig},
    ).status_code == 401


def test_user_isolation_and_demo_reset(client, db_session, register):
    accounts = _demo_accounts(client)
    ha = _auth(accounts["demoA@kanjoospocket.local"]["token"])
    hb = _auth(accounts["demoB@kanjoospocket.local"]["token"])
    _, reg_h, _ = register("outsider@example.com", "Outsider")

    b_qr = client.get("/api/payments/qr/me", headers=hb).json()
    b_user_id = client.post("/api/payments/lookup-user", json={"phone_number": "9000000002"}, headers=ha).json()["user"]["id"]
    init = client.post("/api/payments/initiate", json={
        "receiver_id": b_user_id, "amount": "250.00", "qr_token_id": db_session.scalar(
            select(PaymentQRToken.id).where(PaymentQRToken.token == b_qr["token"])
        ),
    }, headers=ha)
    assert init.status_code == 200, init.text
    tx_id = init.json()["transaction_id"]
    assert client.post("/api/payments/confirm", json={"transaction_id": tx_id}, headers=reg_h).status_code == 403
    assert client.get(f"/api/payments/{tx_id}", headers=reg_h).status_code == 404
    assert client.get("/api/payments/history", headers=reg_h).json()["total"] == 0
    assert client.get("/api/payments/me", headers=reg_h).json()["virtual_balance"] == "0.00"
    assert client.post("/api/payments/confirm", json={"transaction_id": tx_id}, headers=ha).status_code == 200

    req = client.post("/api/payments/request", json={
        "receiver_id": b_user_id, "amount": "100.00",
    }, headers=ha).json()
    incoming = client.get("/api/payments/requests", params={"status": "pending"}, headers=hb).json()
    assert incoming["total"] == 1 and incoming["items"][0]["id"] == req["id"]
    assert incoming["items"][0]["direction"] == "incoming"
    assert client.get("/api/payments/requests", headers=reg_h).json()["total"] == 0
    assert client.post(f"/api/payments/{req['id']}/accept", headers=reg_h).status_code == 403

    # Demo A can reset; all simulated payment state returns to the documented starting point.
    assert client.post("/api/demo/reset", headers=ha).status_code == 200
    assert client.get("/api/payments/me", headers=ha).json()["virtual_balance"] == "5000.00"
    assert client.get("/api/payments/me", headers=hb).json()["virtual_balance"] == "2000.00"
    assert db_session.scalars(select(PaymentQRToken)).all() == []
    assert db_session.scalars(select(PaymentRequest)).all() == []
    assert db_session.scalars(select(PaymentTransaction)).all() == []
    assert db_session.scalars(select(PaymentLedgerEntry)).all() == []
    assert db_session.scalars(select(Transaction).where(Transaction.description.like("SIMULATED PAYMENT%"))).all() == []
    balances = {
        p.user_id: str(p.virtual_balance)
        for p in db_session.scalars(select(PaymentProfile)).all()
    }
    a_id = client.get("/api/auth/me", headers=ha).json()["id"]
    b_id = client.get("/api/auth/me", headers=hb).json()["id"]
    assert len(DEMO_QR_ACCOUNTS) == 2
    assert balances[a_id] == "5000.00"
    assert balances[b_id] == "2000.00"


def _register_phone_user(client, phone_number, name):
    ch = client.post("/api/auth/phone/request-otp", json={
        "phone_number": phone_number, "purpose": "register", "country_code": "+91",
    })
    assert ch.status_code == 200, ch.text
    challenge = ch.json()
    res = client.post("/api/auth/phone/verify", json={
        "challenge_ref": challenge["challenge_ref"], "code": challenge["dev_otp"],
        "name": name, "accept_terms": True, "accept_privacy": True,
    })
    assert res.status_code == 200, res.text
    return res.json()


def test_public_qr_link_resolution_and_phone_to_phone_simulated_transfer(client, db_session, monkeypatch):
    monkeypatch.delenv("PUBLIC_APP_URL", raising=False)
    monkeypatch.delenv("QR_TOKEN_TTL_HOURS", raising=False)
    from app.core.config import get_settings
    get_settings.cache_clear()
    try:
        alice = _register_phone_user(client, "9811111111", "Alice Phone")
        client.cookies.clear()
        ha = {"Authorization": f"Bearer {alice['access_token']}"}

        # Stable per-user QR, WhatsApp-shareable URL, no sensitive data encoded.
        first = client.get("/api/payments/qr/me", params={"origin": "https://wallet.example"}, headers=ha).json()
        second = client.get("/api/payments/qr/me", params={"origin": "https://wallet.example"}, headers=ha).json()
        assert first["token"] == second["token"]
        assert first["share_url"] == f"https://wallet.example/pay/{first['token']}"
        assert first["public_path"] == f"/pay/{first['token']}"
        assert first["payload"] == f"kanjoos-pocket-ai://v1/pay?token={first['token']}"
        assert first["qr_data_url"].startswith("data:image/png;base64,")
        assert "9811111111" not in first["share_url"] and "alice@example" not in first["share_url"]

        # Logged-out resolution works from a fresh anonymous client (direct URL / refresh).
        from fastapi.testclient import TestClient
        anon = TestClient(client.app)
        resolved = anon.get(f"/api/payments/qr/resolve/{first['token']}")
        assert resolved.status_code == 200, resolved.text
        body = resolved.json()
        assert body["valid"] is True and body["is_simulated"] is True
        assert body["receiver"]["full_name"] == "Alice Phone"
        assert body["receiver"]["verified_phone_masked"] == "+91******1111"
        assert "9811111111" not in str(body)
        assert anon.get("/api/payments/qr/resolve/not-a-real-token!").json()["reason"] == "invalid_format"

        # Register and authenticate Bob as sender.
        client.post("/api/auth/logout")
        bob = _register_phone_user(client, "9822222222", "Bob Phone")
        client.cookies.clear()
        hb = {"Authorization": f"Bearer {bob['access_token']}"}

        # Phone lookup works for OTP-verified phone-first accounts with no prior payment activity.
        found = client.post("/api/payments/lookup-user", json={"phone_number": "9811111111"}, headers=hb).json()
        assert found["found"] is True and found["user"]["full_name"] == "Alice Phone"
        assert client.post("/api/payments/lookup-user", json={"phone_number": "9833333333"}, headers=hb).json() == {"found": False}

        # Scan the QR URL (as encoded in the image) and get a numeric qr_token_id.
        scan = client.post("/api/payments/qr/scan", json={"qr_payload": first["share_url"]}, headers=hb).json()
        assert scan["valid"] is True and scan["qr_token_id"]
        assert client.post("/api/payments/qr/scan", json={"qr_payload": first["share_url"]}, headers=ha).json()["reason"] == "self_payment"

        # Fund Bob's virtual wallet, then send Alice a simulated payment with explicit confirmation.
        from app.services.qr_payments import get_or_create_profile
        get_or_create_profile(db_session, bob["user"]["id"], initial_balance="1000.00")
        db_session.commit()

        init = client.post("/api/payments/initiate", json={
            "receiver_id": alice["user"]["id"], "amount": "250.00", "description": "Chai",
            "qr_token_id": scan["qr_token_id"], "idempotency_key": "phone-a-to-b-250",
        }, headers=hb)
        assert init.status_code == 200, init.text
        pending = init.json()
        assert pending["status"] == "pending" and pending["requires_confirmation"] is True
        confirm = client.post("/api/payments/confirm", json={
            "transaction_id": pending["transaction_id"], "idempotency_key": "phone-confirm-250",
        }, headers=hb)
        assert confirm.status_code == 200, confirm.text
        assert confirm.json()["sender_balance_after"] == "750.00"
        assert confirm.json()["receiver_balance_after"] == "250.00"
        assert confirm.json()["receipt"]["mode"] == "simulated"

        assert client.get("/api/payments/history", headers=hb).json()["items"][0]["direction"] == "sent"
        client.post("/api/auth/logout")
        ch = client.post("/api/auth/phone/request-otp", json={"phone_number": "9811111111", "purpose": "login"})
        assert client.post("/api/auth/phone/verify", json={
            "challenge_ref": ch.json()["challenge_ref"], "code": ch.json()["dev_otp"],
        }).status_code == 200
        alice_hist = client.get("/api/payments/history").json()
        assert alice_hist["total"] == 1 and alice_hist["items"][0]["direction"] == "received"
        assert client.get("/api/payments/me").json()["virtual_balance"] == "250.00"
    finally:
        get_settings.cache_clear()
