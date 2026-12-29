"""End-to-end phone-first auth, controlled recovery, contact change and session security tests."""

import uuid

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.core.config import Settings
from app.core.mfa import encrypt_secret, totp_code
from app.models.entities import AuthenticationEvent, User, UserPhoneNumber, UserSession


def _request_otp(client, phone_number, *, purpose="login", country_code="+91", expect_code=True):
    res = client.post("/api/auth/phone/request-otp", json={
        "phone_number": phone_number, "purpose": purpose, "country_code": country_code,
    })
    assert res.status_code == 200, res.text
    body = res.json()
    if expect_code:
        assert body["mock_provider"] is True and len(body["dev_otp"]) == 6
    return body


def _verify_otp(client, challenge, *, name=None, email=None):
    payload = {"challenge_ref": challenge["challenge_ref"], "code": challenge["dev_otp"]}
    if name:
        payload.update({"name": name, "accept_terms": True, "accept_privacy": True})
    if email:
        payload["email"] = email
    return client.post("/api/auth/phone/verify", json=payload)


def _register_phone(client, phone_number, *, name="Asha", email=None):
    challenge = _request_otp(client, phone_number, purpose="register")
    res = _verify_otp(client, challenge, name=name, email=email)
    assert res.status_code == 200, res.text
    return res.json()


def _verify_email_for_user(client, email_address):
    """Add and verify an optional recovery email for the currently authenticated full session."""
    req = client.post("/api/auth/email/request", json={"email": email_address})
    assert req.status_code == 200, req.text
    req_body = req.json()
    res = client.post("/api/auth/email/verify", json={
        "challenge_ref": req_body["challenge_ref"], "code": req_body["dev_otp"],
    })
    assert res.status_code == 200, res.text
    return res.json()


def test_phone_registration_login_preserve_public_id_wallet_and_mask_pii(client, db_session):
    reg = _register_phone(client, "9876543210", name="Asha", email="asha@example.com")
    user = reg["user"]
    assert reg["session_scope"] == "full"
    assert uuid.UUID(user["public_id"])
    assert user["phone_masked"] == "+91******3210"
    assert user["phone_verified"] is True
    assert user["primary_method"] == "phone_otp"
    assert user["email_verified"] is False  # supplied email is not automatically recovery-eligible
    assert "9876543210" not in str(user) and "asha@example.com" not in str(user)

    # Real wallet data attached to the immutable public_id.
    tx = client.post("/api/transactions", json={
        "amount": "2500.00", "type": "income", "category": "Salary",
        "description": "Monthly stipend",
    })
    assert tx.status_code == 201, tx.text
    wallet_before = client.get("/api/wallet").json()
    assert wallet_before["balance"] == "2500.00"

    assert client.post("/api/auth/logout").status_code == 200

    # Login with E.164 / international formatting hits the same account.
    login_challenge = _request_otp(client, "+91 98765-43210", purpose="login")
    login = _verify_otp(client, login_challenge)
    assert login.status_code == 200, login.text
    assert login.json()["user"]["public_id"] == user["public_id"]
    assert login.json()["user"]["id"] == user["id"]
    assert client.get("/api/wallet").json()["balance"] == "2500.00"
    assert len(db_session.scalars(select(UserPhoneNumber)).all()) == 1

    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["public_id"] == user["public_id"]
    assert "+919876543210" not in me.text

    overview = client.get("/api/auth/security/overview")
    assert overview.status_code == 200
    assert overview.json()["phone"]["country_code"] == "+91"
    assert overview.json()["phone"]["masked"] == "+91******3210"


def test_otp_single_use_purpose_binding_attempt_cap_and_resend_cooldown(client, db_session):
    challenge = _request_otp(client, "9123456789", purpose="register")
    # A phone registration OTP must never authorize an email fallback verification.
    wrong_purpose = client.post("/api/auth/recovery/verify", json={
        "challenge_ref": challenge["challenge_ref"], "code": challenge["dev_otp"],
    })
    assert wrong_purpose.status_code == 401

    # Wrong code consumes an attempt but does not authenticate.
    wrong = client.post("/api/auth/phone/verify", json={
        "challenge_ref": challenge["challenge_ref"], "code": "000000" if challenge["dev_otp"] != "000000" else "111111",
    })
    assert wrong.status_code == 401
    assert wrong.json()["detail"] == "Invalid or expired verification code"

    # Immediate resend is throttled.
    resend = client.post("/api/auth/phone/resend", json={"challenge_ref": challenge["challenge_ref"]})
    assert resend.status_code == 429

    ok = _verify_otp(client, challenge, name="Single Use")
    assert ok.status_code == 200, ok.text

    # Replay of a consumed challenge is rejected.
    replay = _verify_otp(client, challenge, name="Single Use")
    assert replay.status_code == 401

    events = db_session.scalars(select(AuthenticationEvent)).all()
    assert any(e.event_type == "phone_registration" and e.outcome == "success" for e in events)
    assert challenge["dev_otp"] not in " ".join(str(e.details_json) for e in events if e.details_json)


def test_otp_request_cap_and_no_plaintext_otp_in_audit(client, db_session):
    for i in range(4):
        challenge = _request_otp(client, "9000011111", purpose="login")
        assert challenge["challenge_ref"]
    blocked = client.post("/api/auth/phone/request-otp", json={
        "phone_number": "9000011111", "purpose": "login",
    })
    assert blocked.status_code == 429
    assert blocked.json()["detail"]["code"] == "otp_rate_limited"

    for e in db_session.scalars(select(AuthenticationEvent)).all():
        assert "dev_otp" not in str(e.details_json)
        assert "+919000011111" not in str(e.details_json)


def test_unverified_and_arbitrary_email_cannot_start_recovery(client, db_session, register):
    _, _, legacy = register("legacy@example.com", "Legacy User")
    assert legacy["email_verified"] is False

    for email in ("legacy@example.com", "nobody@example.com", "not-an-email"):
        res = client.post("/api/auth/recovery/start", json={"email": email})
        assert res.status_code == 200
        assert res.json() == {"status": "accepted"}


def test_recovery_restricted_session_blocks_financial_changes_until_step_up(client, db_session):
    reg = _register_phone(client, "9800012345", name="Recovery User")
    public_id = reg["user"]["public_id"]
    client.post("/api/transactions", json={
        "amount": "3000.00", "type": "income", "category": "Salary", "description": "Stipend",
    })
    _verify_email_for_user(client, "recovery@example.com")
    assert client.get("/api/wallet").json()["balance"] == "3000.00"
    client.post("/api/auth/logout")

    start = client.post("/api/auth/recovery/start", json={"email": "recovery@example.com"})
    assert start.status_code == 200, start.text
    recovery_challenge = start.json()
    assert recovery_challenge["masked_email"] == "r****@e******.com"

    verify = client.post("/api/auth/recovery/verify", json={
        "challenge_ref": recovery_challenge["challenge_ref"], "code": recovery_challenge["dev_otp"],
    })
    assert verify.status_code == 200, verify.text
    assert verify.json()["session_scope"] == "recovery_restricted"
    assert verify.json()["user"]["public_id"] == public_id

    overview = client.get("/api/auth/security/overview").json()
    assert overview["step_up_required"] is True
    assert overview["session_scope"] == "recovery_restricted"

    # Restricted sessions can read basics but cannot mutate wallet, contacts or sessions.
    assert client.get("/api/wallet").status_code == 200
    blocked_tx = client.post("/api/transactions", json={
        "amount": "100.00", "type": "expense", "category": "Food", "description": "Lunch",
    })
    assert blocked_tx.status_code == 403
    assert "additional verification" in str(blocked_tx.json()["detail"]).lower()
    assert client.post("/api/auth/phone/change/request", json={"phone_number": "9800099999"}).status_code == 403
    assert client.post("/api/auth/logout-all").status_code == 403

    # Step-up via verified phone OTP promotes the same session to full scope.
    step = client.post("/api/auth/recovery/step-up", json={"factor": "phone_otp"})
    assert step.status_code == 200, step.text
    step_challenge = step.json()
    promoted = client.post("/api/auth/recovery/step-up/verify", json={
        "factor": "phone_otp", "challenge_ref": step_challenge["challenge_ref"],
        "code": step_challenge["dev_otp"],
    })
    assert promoted.status_code == 200, promoted.text
    assert promoted.json()["session_scope"] == "full"

    tx_after = client.post("/api/transactions", json={
        "amount": "100.00", "type": "expense", "category": "Food", "description": "Lunch",
    })
    assert tx_after.status_code == 201
    assert client.get("/api/wallet").json()["balance"] == "2900.00"
    assert client.get("/api/auth/security/overview").json()["step_up_required"] is False


def test_totp_step_up_promotes_recovery_session(client, db_session):
    reg = _register_phone(client, "9700012345", name="TOTP User")
    _verify_email_for_user(client, "totp@example.com")

    from app.core.mfa import generate_totp_secret
    secret = generate_totp_secret()
    from app.models.entities import MFAEnrollment
    db_session.add(MFAEnrollment(user_id=reg["user"]["id"], secret_ciphertext=encrypt_secret(secret), enabled=True))
    db_session.commit()

    client.post("/api/auth/logout")
    start = client.post("/api/auth/recovery/start", json={"email": "totp@example.com"}).json()
    rec = client.post("/api/auth/recovery/verify", json={
        "challenge_ref": start["challenge_ref"], "code": start["dev_otp"],
    })
    assert rec.status_code == 200 and rec.json()["session_scope"] == "recovery_restricted"

    # Email-only step-up is denied when TOTP is enrolled.
    assert client.post("/api/auth/recovery/step-up", json={"factor": "verified_email"}).status_code == 403
    step = client.post("/api/auth/recovery/step-up", json={"factor": "totp"})
    assert step.status_code == 200 and step.json()["requires_code"] is True
    promote = client.post("/api/auth/recovery/step-up/verify", json={
        "factor": "totp", "code": totp_code(secret),
    })
    assert promote.status_code == 200, promote.text
    assert promote.json()["session_scope"] == "full"


def test_phone_change_requires_recent_step_up_preserves_public_id_and_revokes_sessions(client, db_session):
    reg = _register_phone(client, "9600012345", name="Phone Change User")
    public_id = reg["user"]["public_id"]
    client.post("/api/transactions", json={
        "amount": "5000.00", "type": "income", "category": "Salary", "description": "Stipend",
    })
    _verify_email_for_user(client, "phonechange@example.com")

    # Default settings produce low risk (same device + no recent recovery).
    assert client.post("/api/auth/phone/change/request", json={"phone_number": "9600098765"}).status_code == 403

    step = client.post("/api/auth/recovery/step-up", json={"factor": "phone_otp"}).json()
    assert client.post("/api/auth/recovery/step-up/verify", json={
        "factor": "phone_otp", "challenge_ref": step["challenge_ref"], "code": step["dev_otp"],
    }).status_code == 200

    # Another active session for the same account must be revoked on phone change.
    second_challenge = _request_otp(client, "9600012345", purpose="login")
    second = _verify_otp(client, second_challenge)
    assert second.status_code == 200 and second.json()["user"]["public_id"] == public_id

    change = client.post("/api/auth/phone/change/request", json={"phone_number": "9600098765"})
    assert change.status_code == 200, change.text
    change_body = change.json()
    assert change_body["new_phone_masked"] == "+91******8765"

    confirm = client.post("/api/auth/phone/change/confirm", json={
        "challenge_ref": change_body["challenge_ref"], "code": change_body["dev_otp"],
    })
    assert confirm.status_code == 200, confirm.text
    assert confirm.json()["account_uuid"] == public_id
    assert confirm.json()["phone"] == {"masked": "+91******8765", "verified": True}
    assert confirm.json()["revoked_sessions"] >= 1

    # Wallet/financial data and permanent account UUID survive the phone change.
    assert client.get("/api/auth/me").json()["public_id"] == public_id
    assert client.get("/api/wallet").json()["balance"] == "5000.00"
    active = db_session.scalars(
        select(UserPhoneNumber).where(UserPhoneNumber.user_id == reg["user"]["id"], UserPhoneNumber.is_active.is_(True))
    ).all()
    assert len(active) == 1 and active[0].phone_e164 == "+919600098765"

    # Recently released number is blocked (no OTP issued) until the recycling window passes.
    old_challenge = _request_otp(client, "9600012345", purpose="login", expect_code=False)
    assert "dev_otp" not in old_challenge and old_challenge["delivery"] == "sent"
    assert client.post("/api/auth/phone/verify", json={
        "challenge_ref": old_challenge["challenge_ref"], "code": "123456",
    }).status_code == 401
    client.post("/api/auth/logout")
    new_challenge = _request_otp(client, "9600098765", purpose="login")
    new_login = _verify_otp(client, new_challenge)
    assert new_login.status_code == 200 and new_login.json()["user"]["public_id"] == public_id


def test_refresh_rotation_reuse_detection_and_logout_all(client, db_session):
    reg = _register_phone(client, "9500012345", name="Session User")
    public_id = reg["user"]["public_id"]
    first_refresh = client.cookies.get("kanjoos_refresh")
    assert first_refresh

    rotated = client.post("/api/auth/refresh")
    assert rotated.status_code == 200, rotated.text
    assert rotated.json()["session_scope"] == "full"
    second_refresh = client.cookies.get("kanjoos_refresh")
    assert second_refresh and second_refresh != first_refresh

    # Replay of the old refresh token triggers reuse detection and revokes all sessions.
    csrf = client.cookies.get("kanjoos_csrf")
    replay_client = type(client)(client.app)
    replay_client.cookies.set("kanjoos_refresh", first_refresh)
    replay_client.cookies.set("kanjoos_csrf", csrf)
    reuse = replay_client.post("/api/auth/refresh", headers={"X-CSRF-Token": csrf})
    assert reuse.status_code == 401

    assert client.get("/api/auth/sessions").status_code == 401
    assert client.get("/api/auth/me").status_code == 401
    all_sessions = db_session.scalars(select(UserSession).where(UserSession.user_id == reg["user"]["id"])).all()
    assert all_sessions and all(s.revoked_at is not None for s in all_sessions)
    events = db_session.scalars(select(AuthenticationEvent)).all()
    assert any(e.event_type == "refresh_token_reuse" and e.outcome == "denied" for e in events)

    # Fresh phone login followed by logout-all revokes every session.
    fresh = _request_otp(client, "9500012345", purpose="login")
    assert _verify_otp(client, fresh).status_code == 200
    assert client.get("/api/auth/me").json()["public_id"] == public_id
    out = client.post("/api/auth/logout-all")
    assert out.status_code == 200 and out.json()["revoked_sessions"] >= 1
    assert client.get("/api/auth/me").status_code == 401


def test_cookie_session_requires_csrf_token(raw_client):
    challenge = _request_otp(raw_client, "9400012345", purpose="register")
    verify = raw_client.post("/api/auth/phone/verify", json={
        "challenge_ref": challenge["challenge_ref"], "code": challenge["dev_otp"],
        "name": "CSRF User", "accept_terms": True, "accept_privacy": True,
    })
    assert verify.status_code == 200
    assert raw_client.cookies.get("kanjoos_session")
    assert raw_client.cookies.get("kanjoos_refresh")
    assert raw_client.cookies.get("kanjoos_csrf")
    # Mutating with a cookie session but without X-CSRF-Token must fail.
    denied = raw_client.post("/api/transactions", json={
        "amount": "10.00", "type": "expense", "category": "Food", "description": "Tea",
    })
    assert denied.status_code == 403
    assert "csrf" in denied.json()["detail"].lower()
    csrf = raw_client.cookies.get("kanjoos_csrf")
    allowed = raw_client.post("/api/transactions", json={
        "amount": "10.00", "type": "expense", "category": "Food", "description": "Tea",
    }, headers={"X-CSRF-Token": csrf})
    assert allowed.status_code == 201


def test_production_configuration_rejects_mock_sms_and_requires_secret(monkeypatch):
    monkeypatch.delenv("AUTH_SECRET", raising=False)
    monkeypatch.delenv("SMS_PROVIDER", raising=False)
    monkeypatch.delenv("SMS_PROVIDER_URL", raising=False)
    with pytest.raises(ValidationError, match="AUTH_SECRET"):
        Settings(_env_file=None, environment="production", auth_secret="dev-only-insecure-secret-change-in-production-32chars")
    with pytest.raises(ValidationError, match="SMS_PROVIDER"):
        Settings(_env_file=None, environment="production", auth_secret="a-unique-random-32-char-secret-value-1234")
    prod = Settings(
        _env_file=None, environment="production",
        auth_secret="a-unique-random-32-char-secret-value-1234",
        sms_provider="http", sms_provider_url="https://sms.example.com/send",
        email_provider="smtp", smtp_host="smtp.example.com", cookie_secure=True,
    )
    assert prod.mock_auth_providers is False
    assert prod.cookie_access_minutes == 15


def test_post_otp_unknown_or_existing_phone_gives_actionable_guidance(client, db_session):
    """Pre-OTP responses stay non-enumerating; after valid OTP, guide to the right mode."""
    # Wrong code keeps the generic message (no information leak).
    ch = _request_otp(client, "9000000001", purpose="login")
    wrong = client.post("/api/auth/phone/verify", json={
        "challenge_ref": ch["challenge_ref"],
        "code": "000000" if ch["dev_otp"] != "000000" else "111111",
    })
    assert wrong.status_code == 401
    assert wrong.json()["detail"] == "Invalid or expired verification code"

    # Valid OTP on login with an unregistered number guides to registration.
    ch = _request_otp(client, "9000000001", purpose="login")
    unknown = _verify_otp(client, ch)
    assert unknown.status_code == 401
    assert unknown.json()["detail"]["code"] == "phone_not_registered"

    # Now register that number, then a valid OTP on the register tab guides to login.
    _register_phone(client, "9000000001", name="New User")
    assert client.post("/api/auth/logout").status_code == 200
    ch = _request_otp(client, "9000000001", purpose="register")
    existing = _verify_otp(client, ch, name="New User")
    assert existing.status_code == 401
    assert existing.json()["detail"]["code"] == "phone_already_registered"
    assert len(db_session.scalars(select(UserPhoneNumber)).all()) == 1
