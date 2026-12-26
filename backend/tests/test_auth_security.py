import jwt

from app.core.config import get_settings
from app.core.security import decode_access_token, hash_password, verify_password


def test_health_and_no_secret_exposure(client):
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["tracking_wallet_only"] is True
    assert body["sarvam_configured"] is True
    assert get_settings().sarvam_api_key not in str(body)


def test_register_login_me_logout(client):
    reg = client.post("/api/auth/register", json={"name": "Ananya", "email": "Ananya@Example.com", "password": "StrongPass@2026"})
    assert reg.status_code == 201
    token = reg.json()["access_token"]
    assert reg.json()["user"]["email"] == "ananya@example.com"
    assert reg.json()["user"]["is_demo"] is False
    assert decode_access_token(token) == reg.json()["user"]["id"]

    bad = client.post("/api/auth/login", json={"email": "ananya@example.com", "password": "WrongPass@2026"})
    assert bad.status_code == 401
    dup = client.post("/api/auth/register", json={"name": "Ananya", "email": "ananya@example.com", "password": "StrongPass@2026"})
    assert dup.status_code == 409

    login = client.post("/api/auth/login", json={"email": "ananya@example.com", "password": "StrongPass@2026"})
    assert login.status_code == 200
    h = {"Authorization": f"Bearer {login.json()['access_token']}"}
    assert client.get("/api/auth/me", headers=h).json()["email"] == "ananya@example.com"
    assert client.post("/api/auth/logout", headers=h).json()["ok"] is True


def test_password_bcrypt_and_token_validation():
    hashed = hash_password("MySecret@2026")
    assert hashed.startswith("$2b$")
    assert verify_password("MySecret@2026", hashed)
    assert not verify_password("other", hashed)
    assert client_decode_invalid() is True


def client_decode_invalid():
    from fastapi import HTTPException
    try:
        decode_access_token("not.a.jwt")
    except HTTPException as exc:
        return exc.status_code == 401
    return False


def test_protected_endpoints_require_auth(client):
    for method, path in [
        ("get", "/api/dashboard"), ("get", "/api/wallet"), ("get", "/api/budgets"),
        ("get", "/api/payments"), ("get", "/api/savings-goals"), ("get", "/api/pocket-strength"),
        ("get", "/api/settings"), ("get", "/api/notifications"), ("get", "/api/reports/monthly"),
        ("post", "/api/ai/chat"), ("get", "/api/game/portfolio"), ("get", "/api/ml/spending-clusters"),
    ]:
        resp = getattr(client, method)(path)
        assert resp.status_code == 401, (path, resp.status_code)


def test_cross_user_isolation(client, register):
    _, ha, ua = register("a@example.com", "User A")
    _, hb, ub = register("b@example.com", "User B")

    tx = client.post("/api/transactions", headers=ha, json={
        "amount": "120.50", "type": "expense", "category": "Food", "description": "A lunch"
    }).json()
    assert client.patch(f"/api/transactions/{tx['id']}", headers=hb, json={"amount": "1.00"}).status_code == 404
    assert client.delete(f"/api/transactions/{tx['id']}", headers=hb).status_code == 404

    budget = client.post("/api/budgets", headers=ha, json={"period": "monthly", "total_limit": "5000.00"}).json()
    assert client.patch(f"/api/budgets/{budget['id']}", headers=hb, json={"total_limit": "1.00"}).status_code == 404

    payment = client.post("/api/payments", headers=ha, json={
        "title": "A fee", "amount": "250.00", "due_date": "2026-12-30"
    }).json()
    assert client.patch(f"/api/payments/{payment['id']}", headers=hb, json={"amount": "1.00"}).status_code == 404
    assert client.post(f"/api/payments/{payment['id']}/mark-paid", headers=hb, json={}).status_code == 404

    goal = client.post("/api/savings-goals", headers=ha, json={"name": "A goal", "target_amount": "1000.00"}).json()
    assert client.post(f"/api/savings-goals/{goal['id']}/contributions", headers=hb, json={"amount": "10.00"}).status_code == 404
    assert client.get(f"/api/savings-goals/{goal['id']}/history", headers=hb).status_code == 404

    conv = client.post("/api/ai/chat", headers=ha, json={"message": "hello", "language": "en-IN"}).json()["conversation_id"]
    assert client.get(f"/api/ai/conversations/{conv}", headers=hb).status_code == 404

    session = client.post("/api/game/session", headers=ha, json={"difficulty": "beginner"}).json()
    assert client.post("/api/game/scenario", headers=hb, json={
        "session_id": session["id"], "scenario_id": "b1", "decision": "pay"
    }).status_code == 404

    assert client.get("/api/wallet", headers=hb).json()["balance"] == "0.00"
    # Real user starts at 0.00 — no random starting balance is ever assigned.
    assert client.get("/api/wallet", headers=ha).json()["balance"] == "-120.50"


def test_cors_allows_configured_origins(client):
    r = client.get("/health", headers={"Origin": "http://localhost:5173"})
    assert r.headers.get("access-control-allow-origin") == "http://localhost:5173"
