"""Phone-first identity, recovery, contact-change and session services.

Authentication logic is isolated from wallet/transaction logic. All account lookups use
hashed/encrypted contact references; the immutable `users.public_id` never changes.
"""

from datetime import timedelta
import secrets
import uuid
from typing import Any

from fastapi import HTTPException, Request, Response
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.mfa import decrypt_secret, verify_recovery_code, verify_totp
from app.core.security import (
    COOKIE_REFRESH, SCOPE_FULL, SCOPE_RECOVERY, STEP_UP_REQUIRED_DETAIL,
    IssuedAuth, clear_auth_cookies, client_tag, create_access_token, create_refresh_token,
    generate_csrf_token, issue_session, resolve_session, revoke_all_sessions,
    revoke_session, rotate_refresh_session, set_auth_cookies,
)
from app.models.entities import (
    AccountRecoveryRequest, AuthenticationChallenge, MFAEnrollment,
    PhoneChangeRequest, RecoveryCode, User, UserEmailAddress, UserPhoneNumber,
    UserPreference, UserSession, utcnow,
)
from app.services.phone_auth.abuse import assess_recovery_risk
from app.services.phone_auth.audit import (
    create_security_alert, event_since, recent_alerts, recent_events,
    record_auth_event, record_security_audit,
)
from app.services.phone_auth.challenges import (
    challenge_response, consume_challenge, create_challenge, dial_code_for_e164,
    mask_email, mask_phone, normalize_email, normalize_phone, resend_challenge, target_hash,
)
from app.services.phone_auth.providers import security_notification_service

_GENERIC_AUTH_FAILURE = "Invalid or expired verification code"


def _active_phone(db: Session, user_id: int) -> UserPhoneNumber | None:
    return db.scalar(
        select(UserPhoneNumber).where(
            UserPhoneNumber.user_id == user_id,
            UserPhoneNumber.is_active.is_(True),
            UserPhoneNumber.is_verified.is_(True),
        )
    )


def _phone_owner(db: Session, e164: str) -> UserPhoneNumber | None:
    return db.scalar(
        select(UserPhoneNumber).where(
            UserPhoneNumber.phone_e164 == e164,
            UserPhoneNumber.is_active.is_(True),
            UserPhoneNumber.is_verified.is_(True),
        )
    )


def _verified_email_rows(db: Session, user_id: int) -> list[UserEmailAddress]:
    return list(db.scalars(
        select(UserEmailAddress).where(
            UserEmailAddress.user_id == user_id,
            UserEmailAddress.is_active.is_(True),
            UserEmailAddress.is_verified.is_(True),
        )
    ).all())


def _active_mfa(db: Session, user_id: int) -> MFAEnrollment | None:
    return db.scalar(
        select(MFAEnrollment).where(MFAEnrollment.user_id == user_id, MFAEnrollment.enabled.is_(True))
    )


def public_user_view(db: Session, user: User) -> dict[str, Any]:
    """PII-minimized user representation (masked contact details only)."""
    phone = _active_phone(db, user.id)
    emails = _verified_email_rows(db, user.id)
    primary_email = emails[0].email if emails else None
    return {
        "id": user.id,
        "public_id": user.public_id,
        "name": user.name,
        "phone_masked": mask_phone(phone.phone_e164) if phone else None,
        "phone_verified": bool(phone),
        "email_masked": mask_email(primary_email) if primary_email else None,
        "email_verified": bool(emails),
        "is_demo": bool(user.is_demo),
        "created_at": user.created_at,
        "primary_method": "phone_otp" if phone else "password",
    }


def _auth_response(db: Session, user: User, issued: IssuedAuth, *, scope: str | None = None) -> dict[str, Any]:
    return {
        "access_token": issued.access_token,
        "refresh_token": issued.refresh_token,
        "csrf_token": issued.csrf_token,
        "token_type": "bearer",
        "session_scope": scope or issued.scope,
        "user": public_user_view(db, user),
    }


def _recycled_phone_blocked(db: Session, e164: str) -> bool:
    """Prevent a recently released/recycled number from exposing a previous owner's identity."""
    cutoff = utcnow() - timedelta(days=get_settings().recycled_phone_block_days)
    released = db.scalar(
        select(UserPhoneNumber.id)
        .where(
            UserPhoneNumber.phone_e164 == e164,
            UserPhoneNumber.released_at.is_not(None),
            UserPhoneNumber.released_at > cutoff,
        )
        .limit(1)
    )
    return released is not None


def request_phone_otp(db: Session, payload: dict[str, Any], request: Request) -> dict[str, Any]:
    """Generic, non-enumerating OTP request for login or registration."""
    e164 = normalize_phone(payload.get("phone_number"), payload.get("country_code") or "+91")
    purpose = payload.get("purpose") or "login"
    if purpose not in ("login", "register"):
        raise HTTPException(status_code=422, detail="Invalid verification purpose")
    if e164 is None:
        raise HTTPException(status_code=422, detail="Enter a valid mobile number in E.164 format")
    if _recycled_phone_blocked(db, e164):
        record_auth_event(db, None, "recycled_phone_blocked", outcome="denied", channel="sms",
                          client_tag=client_tag(request), details={"purpose": purpose})
        # Same generic 200 shape as a normal request; no challenge is created.
        return {
            "challenge_ref": secrets.token_urlsafe(24),
            "expires_in": get_settings().otp_expire_seconds,
            "resend_after": get_settings().otp_resend_cooldown_seconds,
            "delivery": "sent",
        }
    challenge, dev_otp = create_challenge(
        db, purpose=f"phone_{purpose}", channel="sms", target=e164, request=request,
    )
    return challenge_response(challenge, dev_otp)


def resend_phone_otp(db: Session, challenge_ref: str, request: Request) -> dict[str, Any]:
    challenge = db.scalar(select(AuthenticationChallenge).where(AuthenticationChallenge.ref == challenge_ref))
    if challenge is None or challenge.channel != "sms":
        raise HTTPException(status_code=401, detail=_GENERIC_AUTH_FAILURE)
    updated, dev_otp, _ = resend_challenge(db, challenge, request)
    return challenge_response(updated, dev_otp)


def _create_phone_account(db: Session, e164: str, country_code: str, payload: dict[str, Any]) -> User:
    name = (payload.get("name") or "").strip()
    if not (2 <= len(name) <= 120) or payload.get("accept_terms") is not True or payload.get("accept_privacy") is not True:
        raise HTTPException(status_code=400, detail="Name and required terms and privacy consent are needed to create an account")
    email = normalize_email(payload.get("email")) if payload.get("email") else None
    if payload.get("email") and email is None:
        raise HTTPException(status_code=422, detail="Enter a valid recovery email address")
    user = User(name=name, email=None, password_hash=None, is_demo=False)
    db.add(user)
    db.flush()
    db.add(UserPreference(user_id=user.id, language="en-IN"))
    db.add(UserPhoneNumber(
        user_id=user.id, phone_e164=e164, country_code=country_code,
        is_verified=True, is_active=True, verified_at=utcnow(),
    ))
    if email:
        db.add(UserEmailAddress(
            user_id=user.id, email=email, is_verified=False, is_active=True,
            verification_source="pending",
        ))
        if db.scalar(select(User.id).where(User.email == email)) is None:
            user.email = email
    db.commit()
    db.refresh(user)
    record_auth_event(db, user.id, "phone_registration", channel="sms", details={"has_recovery_email": bool(email)})
    record_security_audit(db, user.id, "phone_registration")
    return user


def verify_phone_otp(
    db: Session, payload: dict[str, Any], request: Request, response: Response
) -> dict[str, Any]:
    """Verify OTP atomically, then either create a new UUID account or log in the existing owner."""
    ref = payload.get("challenge_ref") or ""
    code = payload.get("code") or ""
    challenge = consume_challenge(
        db, ref, code, channel="sms", purpose=("phone_login", "phone_register"), request=request,
    )
    e164 = decrypt_secret(challenge.target_ciphertext)
    owner = _phone_owner(db, e164)
    is_register = challenge.purpose == "phone_register"

    if owner is None and not is_register:
        # Safe to guide only AFTER a valid OTP proves control of the phone;
        # OTP request and wrong/expired-code responses remain non-enumerating.
        record_auth_event(db, None, "phone_login_denied", outcome="denied", channel="sms", client_tag=client_tag(request))
        raise HTTPException(status_code=401, detail={
            "code": "phone_not_registered",
            "message": "No account is linked to this number yet. Switch to Create account to sign up.",
        })
    if owner is not None and is_register:
        # Never create a duplicate account; guide to login only after OTP verification.
        record_auth_event(db, owner.user_id, "duplicate_phone_registration_denied", outcome="denied",
                          channel="sms", client_tag=client_tag(request))
        raise HTTPException(status_code=401, detail={
            "code": "phone_already_registered",
            "message": "An account already exists for this number. Switch to Log in.",
        })

    if owner is None:
        user = _create_phone_account(db, e164, dial_code_for_e164(e164), payload)
    else:
        user = db.get(User, owner.user_id)
        if user is None or not user.is_active or user.is_demo and get_settings().is_production:
            raise HTTPException(status_code=401, detail=_GENERIC_AUTH_FAILURE)
        record_auth_event(db, user.id, "phone_login", channel="sms", client_tag=client_tag(request))

    issued = issue_session(db, user, request, scope=SCOPE_FULL, with_cookies=True, response=response)
    return _auth_response(db, user, issued)


# ---------- Contact verification (optional email) ----------

def request_email_verification(db: Session, user: User, email_raw: str, request: Request) -> dict[str, Any]:
    email = normalize_email(email_raw)
    if email is None:
        raise HTTPException(status_code=422, detail="Enter a valid email address")
    existing = db.scalar(
        select(UserEmailAddress).where(
            UserEmailAddress.email == email, UserEmailAddress.is_active.is_(True),
            UserEmailAddress.is_verified.is_(True), UserEmailAddress.user_id != user.id,
        )
    )
    if existing is not None:
        raise HTTPException(status_code=409, detail="This email cannot be used")
    # Send challenge to the *new* address before creating any verified association.
    challenge, dev_otp = create_challenge(
        db, purpose="email_verify", channel="email", target=email, user_id=user.id, request=request,
    )
    return {**challenge_response(challenge, dev_otp), "masked_email": mask_email(email)}


def verify_email(db: Session, user: User, challenge_ref: str, code: str, request: Request) -> dict[str, Any]:
    challenge = consume_challenge(db, challenge_ref, code, channel="email", purpose="email_verify", request=request)
    if challenge.user_id != user.id:
        raise HTTPException(status_code=401, detail=_GENERIC_AUTH_FAILURE)
    email = decrypt_secret(challenge.target_ciphertext)
    now = utcnow()
    row = db.scalar(select(UserEmailAddress).where(UserEmailAddress.user_id == user.id, UserEmailAddress.email == email))
    if row is None:
        row = UserEmailAddress(
            user_id=user.id, email=email, is_verified=True, is_active=True,
            verification_source="challenge", verified_at=now,
        )
        db.add(row)
    else:
        row.is_verified = True
        row.is_active = True
        row.verification_source = "challenge"
        row.verified_at = now
    if user.email is None or user.email == email:
        user.email = email
    db.commit()
    record_auth_event(db, user.id, "email_verified", channel="email", client_tag=client_tag(request))
    record_security_audit(db, user.id, "email_verified")
    create_security_alert(db, user.id, "email_verified", "info",
                          "A recovery email address was verified on your account.")
    return {"ok": True, "email": {"masked": mask_email(email), "verified": True}}


def remove_email(db: Session, user: User, email_id: int) -> dict[str, Any]:
    row = db.scalar(
        select(UserEmailAddress).where(UserEmailAddress.id == email_id, UserEmailAddress.user_id == user.id)
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Email address not found")
    if len(_verified_email_rows(db, user.id)) <= 1 and _active_phone(db, user.id) is None:
        raise HTTPException(status_code=400, detail="Cannot remove the last recovery method")
    row.is_active = False
    if user.email == row.email:
        remaining = _verified_email_rows(db, user.id)
        user.email = remaining[0].email if remaining else None
    db.commit()
    record_auth_event(db, user.id, "email_removed")
    record_security_audit(db, user.id, "email_removed", details={"email_id": email_id})
    return {"ok": True}


# ---------- Controlled email fallback and account recovery ----------

def start_recovery(db: Session, email_raw: str | None, request: Request) -> dict[str, Any]:
    """Non-enumerating fallback: only an already verified email receives a challenge."""
    email = normalize_email(email_raw)
    rows = []
    if email:
        rows = list(db.scalars(
            select(UserEmailAddress).where(
                UserEmailAddress.email == email,
                UserEmailAddress.is_active.is_(True),
                UserEmailAddress.is_verified.is_(True),
            )
        ).all())
    if not email or len(rows) != 1:
        record_auth_event(db, None, "recovery_request_unverified", outcome="denied", channel="email",
                          client_tag=client_tag(request))
        return {"status": "accepted"}
    row = rows[0]
    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        return {"status": "accepted"}
    ref = secrets.token_urlsafe(24)
    challenge, dev_otp = create_challenge(
        db, purpose="email_fallback", channel="email", target=email, user_id=user.id, request=request,
    )
    db.add(AccountRecoveryRequest(
        user_id=user.id, ref=ref, channel="verified_email", status="pending",
        challenge_ref=challenge.ref,
    ))
    db.commit()
    record_auth_event(db, user.id, "recovery_challenge_sent", channel="email", client_tag=client_tag(request))
    return {
        "status": "accepted",
        "challenge_ref": challenge.ref,
        "masked_email": mask_email(email),
        **challenge_response(challenge, dev_otp),
    }


def verify_recovery(
    db: Session, challenge_ref: str, code: str, request: Request, response: Response
) -> dict[str, Any]:
    challenge = consume_challenge(
        db, challenge_ref, code, channel="email", purpose="email_fallback", request=request,
    )
    if challenge.user_id is None:
        raise HTTPException(status_code=401, detail=_GENERIC_AUTH_FAILURE)
    user = db.get(User, challenge.user_id)
    if user is None or not user.is_active:
        raise HTTPException(status_code=401, detail=_GENERIC_AUTH_FAILURE)
    req = db.scalar(
        select(AccountRecoveryRequest).where(AccountRecoveryRequest.challenge_ref == challenge.ref)
    )
    risk, signals = assess_recovery_risk(db, user, request)
    if req:
        req.status = "approved" if risk < 80 else "denied"
        req.risk_score = risk
        req.resolved_at = utcnow()
    if risk >= 80:
        create_security_alert(db, user.id, "recovery_denied", "high",
                              "A recovery attempt was denied due to unusual risk signals.")
        record_auth_event(db, user.id, "recovery_denied", outcome="denied", channel="email",
                          client_tag=client_tag(request), risk_score=risk, details=signals)
        raise HTTPException(status_code=403, detail="Recovery cannot be completed automatically. Contact support.")
    issued = issue_session(db, user, request, scope=SCOPE_RECOVERY, with_cookies=True, response=response)
    record_auth_event(db, user.id, "recovery_session_created", channel="email",
                      client_tag=client_tag(request), risk_score=risk, details=signals)
    record_security_audit(db, user.id, "recovery_session_created", details={**signals, "risk_score": risk})
    _notify_verified_contacts(db, user, "A restricted recovery session was created for your account.")
    return _auth_response(db, user, issued, scope=SCOPE_RECOVERY)


def _notify_verified_contacts(db: Session, user: User, message: str) -> None:
    phone = _active_phone(db, user.id)
    emails = _verified_email_rows(db, user.id)
    security_notification_service(
        email=emails[0].email if emails else None,
        phone_e164=phone.phone_e164 if phone else None,
        message=message,
    )


def step_up(db: Session, user: User, factor: str, request: Request) -> dict[str, Any]:
    """Start additional verification from a restricted recovery session."""
    if factor not in ("phone_otp", "totp", "verified_email"):
        raise HTTPException(status_code=422, detail="Unsupported verification factor")
    mfa = _active_mfa(db, user.id)
    if factor == "totp":
        if mfa is None:
            raise HTTPException(status_code=400, detail="Authenticator verification is not configured")
        record_auth_event(db, user.id, "step_up_started", channel="totp", client_tag=client_tag(request))
        return {"factor": "totp", "requires_code": True}
    if factor == "phone_otp":
        phone = _active_phone(db, user.id)
        if phone is None:
            raise HTTPException(status_code=400, detail="No verified phone number is associated with this account")
        challenge, dev_otp = create_challenge(
            db, purpose="recovery_stepup", channel="sms", target=phone.phone_e164,
            user_id=user.id, request=request,
        )
        record_auth_event(db, user.id, "step_up_started", channel="sms", client_tag=client_tag(request))
        return {"factor": "phone_otp", **challenge_response(challenge, dev_otp)}
    # Verified email alone cannot bypass an enrolled TOTP or a high-risk SIM-swap/recovery policy.
    risk, _ = assess_recovery_risk(db, user, request)
    if mfa is not None or risk >= 25:
        record_auth_event(db, user.id, "step_up_email_denied", outcome="denied", channel="email",
                          client_tag=client_tag(request), risk_score=risk)
        raise HTTPException(status_code=403, detail=STEP_UP_REQUIRED_DETAIL)
    emails = _verified_email_rows(db, user.id)
    if not emails:
        raise HTTPException(status_code=400, detail="No verified email is available")
    challenge, dev_otp = create_challenge(
        db, purpose="recovery_stepup", channel="email", target=emails[0].email,
        user_id=user.id, request=request,
    )
    record_auth_event(db, user.id, "step_up_started", channel="email", client_tag=client_tag(request))
    return {"factor": "verified_email", **challenge_response(challenge, dev_otp)}


def verify_step_up(
    db: Session, request: Request, response: Response,
    factor: str | None, code: str, challenge_ref: str | None,
) -> dict[str, Any]:
    resolved = resolve_session(request, db)
    if resolved is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    user, session, _ = resolved
    if factor == "totp":
        mfa = _active_mfa(db, user.id)
        if mfa is None:
            raise HTTPException(status_code=400, detail="Authenticator verification is not configured")
        secret = decrypt_secret(mfa.secret_ciphertext)
        ok = verify_totp(secret, code)
        consumed = False
        if not ok:
            unused = list(db.scalars(
                select(RecoveryCode.code_hash)
                .where(RecoveryCode.user_id == user.id, RecoveryCode.used_at.is_(None))
                .order_by(RecoveryCode.id)
            ).all())
            idx = verify_recovery_code(code, unused)
            if idx is not None:
                rows = db.scalars(
                    select(RecoveryCode)
                    .where(RecoveryCode.user_id == user.id, RecoveryCode.used_at.is_(None))
                    .order_by(RecoveryCode.id)
                ).all()
                guard = db.execute(
                    update(RecoveryCode)
                    .where(RecoveryCode.id == rows[idx].id, RecoveryCode.used_at.is_(None))
                    .values(used_at=utcnow())
                )
                consumed = guard.rowcount == 1
                ok = consumed
        if not ok:
            record_auth_event(db, user.id, "step_up_failed", outcome="denied", channel="totp",
                              client_tag=client_tag(request))
            raise HTTPException(status_code=401, detail=_GENERIC_AUTH_FAILURE)
        used_factor = "totp"
    elif factor in ("phone_otp", "verified_email") and challenge_ref:
        channel = "sms" if factor == "phone_otp" else "email"
        challenge = consume_challenge(
            db, challenge_ref, code, channel=channel, purpose="recovery_stepup", request=request,
        )
        if challenge.user_id != user.id:
            raise HTTPException(status_code=401, detail=_GENERIC_AUTH_FAILURE)
        used_factor = factor
    else:
        raise HTTPException(status_code=422, detail="Provide a factor and verification code")
    session.scope = SCOPE_FULL
    session.step_up_at = utcnow()
    session.refresh_jti = uuid.uuid4().hex
    session.refresh_used_at = None
    session.access_expires_at = utcnow() + timedelta(minutes=get_settings().cookie_access_minutes)
    db.commit()
    access = create_access_token(
        user.id, jti=session.jti, session_version=user.session_version,
        client_tag_value=session.client_tag, scope=SCOPE_FULL,
        minutes=get_settings().cookie_access_minutes,
    )
    refresh = create_refresh_token(
        user.id, jti=session.refresh_jti, session_version=user.session_version,
        scope=SCOPE_FULL, client_tag_value=session.client_tag, session_jti=session.jti,
    )
    csrf = generate_csrf_token()
    set_auth_cookies(response, access_token=access, refresh_token=refresh, csrf_token=csrf)
    record_auth_event(db, user.id, "step_up_completed", channel=used_factor, client_tag=client_tag(request))
    record_security_audit(db, user.id, "step_up_completed", details={"factor": used_factor})
    _notify_verified_contacts(db, user, "Full access was restored to your account after additional verification.")
    return {
        "ok": True, "session_scope": SCOPE_FULL,
        "access_token": access, "csrf_token": csrf,
        "user": public_user_view(db, user),
    }


# ---------- Secure phone-number change & SIM-swap protection ----------

def request_phone_change(db: Session, user: User, payload: dict[str, Any], request: Request) -> dict[str, Any]:
    """Require full session + recent step-up before sending OTP to the new number."""
    if not event_since(db, user.id, "step_up_completed", get_settings().step_up_valid_minutes):
        raise HTTPException(status_code=403, detail=STEP_UP_REQUIRED_DETAIL)
    e164 = normalize_phone(payload.get("phone_number"), payload.get("country_code") or "+91")
    if e164 is None:
        raise HTTPException(status_code=422, detail="Enter a valid mobile number in E.164 format")
    current = _active_phone(db, user.id)
    if current and current.phone_e164 == e164:
        raise HTTPException(status_code=409, detail="This is already your verified phone number")
    owner = _phone_owner(db, e164)
    if owner is not None or _recycled_phone_blocked(db, e164):
        record_auth_event(db, user.id, "phone_change_denied", outcome="denied", channel="sms",
                          client_tag=client_tag(request), details={"reason": "number_unavailable"})
        raise HTTPException(status_code=409, detail="This phone number cannot be used")
    risk, signals = assess_recovery_risk(db, user, request)
    challenge, dev_otp = create_challenge(
        db, purpose="phone_change", channel="sms", target=e164, user_id=user.id, request=request,
    )
    waiting_until = None
    if risk >= 25:
        waiting_until = utcnow() + timedelta(hours=get_settings().phone_change_risk_wait_hours)
        create_security_alert(db, user.id, "phone_change_delay", "medium",
                              "A security waiting period applies to your phone-number change.")
    db.add(PhoneChangeRequest(
        user_id=user.id,
        old_phone_hash=target_hash(current.phone_e164) if current else None,
        new_phone_hash=challenge.target_hash,
        challenge_ref=challenge.ref,
        status="pending",
        risk_score=risk,
        waiting_until=waiting_until,
    ))
    db.commit()
    record_auth_event(db, user.id, "phone_change_started", channel="sms", client_tag=client_tag(request),
                      risk_score=risk, details=signals)
    return {
        **challenge_response(challenge, dev_otp),
        "new_phone_masked": mask_phone(e164),
        "waiting_until": waiting_until,
        "risk_based_wait": waiting_until is not None,
    }


def confirm_phone_change(
    db: Session, user: User, challenge_ref: str, code: str, request: Request, response: Response
) -> dict[str, Any]:
    challenge = consume_challenge(
        db, challenge_ref, code, channel="sms", purpose="phone_change", request=request,
    )
    if challenge.user_id != user.id:
        raise HTTPException(status_code=401, detail=_GENERIC_AUTH_FAILURE)
    change = db.scalar(
        select(PhoneChangeRequest)
        .where(PhoneChangeRequest.user_id == user.id, PhoneChangeRequest.challenge_ref == challenge.ref)
        .order_by(PhoneChangeRequest.id.desc())
    )
    if change is None or change.status != "pending":
        raise HTTPException(status_code=401, detail=_GENERIC_AUTH_FAILURE)
    now = utcnow()
    if change.waiting_until and change.waiting_until > now:
        raise HTTPException(status_code=429, detail={"code": "waiting_period", "message": "A security waiting period is still active for this phone change."})
    new_e164 = decrypt_secret(challenge.target_ciphertext)
    if _phone_owner(db, new_e164) is not None:
        raise HTTPException(status_code=409, detail="This phone number cannot be used")
    old = _active_phone(db, user.id)
    notifications: tuple[str | None, str | None] = (
        (_verified_email_rows(db, user.id)[0].email if _verified_email_rows(db, user.id) else None),
        old.phone_e164 if old else None,
    )
    if old is not None:
        old.is_active = False
        old.released_at = now
    db.add(UserPhoneNumber(
        user_id=user.id, phone_e164=new_e164,
        country_code=dial_code_for_e164(new_e164), is_verified=True, is_active=True, verified_at=now,
    ))
    change.status = "completed"
    change.completed_at = now
    db.commit()
    current_jti = getattr(request.state, "session_jti", "")
    revoked = revoke_all_sessions(db, user.id, except_jti=current_jti or None)
    security_notification_service(
        email=notifications[0], phone_e164=notifications[1],
        message="Your Kanjoos account phone number was changed. If this was not you, contact support immediately.",
    )
    record_auth_event(db, user.id, "phone_changed", channel="sms", client_tag=client_tag(request),
                      risk_score=change.risk_score, details={"revoked_sessions": revoked})
    record_security_audit(db, user.id, "phone_changed", details={"revoked_sessions": revoked})
    create_security_alert(db, user.id, "phone_changed", "info",
                          "Your verified phone number was changed and other sessions were signed out.")
    # Issue fresh cookie credentials on the current session to prevent fixation.
    session = db.scalar(select(UserSession).where(UserSession.jti == current_jti)) if current_jti else None
    if session is not None:
        access = create_access_token(user.id, jti=session.jti, session_version=user.session_version,
                                     client_tag_value=session.client_tag, scope=SCOPE_FULL,
                                     minutes=get_settings().cookie_access_minutes)
        session.refresh_jti = uuid.uuid4().hex
        session.access_expires_at = now + timedelta(minutes=get_settings().cookie_access_minutes)
        db.commit()
        refresh = create_refresh_token(user.id, jti=session.refresh_jti, session_version=user.session_version,
                                       scope=SCOPE_FULL, client_tag_value=session.client_tag,
                                       session_jti=session.jti)
        csrf = generate_csrf_token()
        set_auth_cookies(response, access_token=access, refresh_token=refresh, csrf_token=csrf)
        return {
            "ok": True,
            "phone": {"masked": mask_phone(new_e164), "verified": True},
            "account_uuid": user.public_id,
            "revoked_sessions": revoked,
            "access_token": access,
            "csrf_token": csrf,
            "user": public_user_view(db, user),
        }
    issued = issue_session(db, user, request, with_cookies=True, response=response)
    return {
        "ok": True,
        "phone": {"masked": mask_phone(new_e164), "verified": True},
        "account_uuid": user.public_id,
        "revoked_sessions": revoked,
        "access_token": issued.access_token,
        "csrf_token": issued.csrf_token,
        "user": public_user_view(db, user),
    }


# ---------- Session & device security ----------

def _device_label(session: UserSession, current_jti: str | None) -> str:
    if session.jti == current_jti:
        return "This device (current session)"
    tag = (session.client_tag or "unknown")[:8]
    return f"Session {tag}"


def list_sessions(db: Session, request: Request) -> dict[str, Any]:
    resolved = resolve_session(request, db)
    if resolved is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    user, _, _ = resolved
    rows = db.scalars(
        select(UserSession).where(UserSession.user_id == user.id).order_by(UserSession.id.desc())
    ).all()
    current_jti = getattr(request.state, "session_jti", "")
    now = utcnow()
    items = [
        {
            "jti": r.jti,
            "created_at": r.created_at,
            "last_seen_at": r.last_seen_at,
            "expires_at": r.expires_at,
            "device_label": _device_label(r, current_jti),
            "current": r.jti == current_jti,
            "session_scope": r.scope,
            "revoked": r.revoked_at is not None or r.expires_at <= now,
        }
        for r in rows
    ]
    return {"items": items}


def revoke_one_session(db: Session, user: User, jti: str, request: Request) -> dict[str, Any]:
    ok = revoke_session(db, jti, user.id)
    if not ok:
        raise HTTPException(status_code=404, detail="Session not found")
    record_auth_event(db, user.id, "session_revoked", client_tag=client_tag(request), details={"target": "single"})
    return {"ok": True}


def logout_all(db: Session, user: User, request: Request, response: Response) -> dict[str, Any]:
    revoked = revoke_all_sessions(db, user.id)
    clear_auth_cookies(response)
    record_auth_event(db, user.id, "logout_all", client_tag=client_tag(request), details={"revoked_sessions": revoked})
    return {"ok": True, "revoked_sessions": revoked}


def security_overview(db: Session, user: User, request: Request) -> dict[str, Any]:
    phone = _active_phone(db, user.id)
    emails = _verified_email_rows(db, user.id)
    pending_emails = list(db.scalars(
        select(UserEmailAddress).where(
            UserEmailAddress.user_id == user.id,
            UserEmailAddress.is_active.is_(True),
            UserEmailAddress.is_verified.is_(False),
        )
    ).all())
    changes = db.scalars(
        select(PhoneChangeRequest).where(PhoneChangeRequest.user_id == user.id)
        .order_by(PhoneChangeRequest.id.desc()).limit(8)
    ).all()
    resolved = resolve_session(request, db)
    return {
        "account_uuid": user.public_id,
        "phone": (
            {"masked": mask_phone(phone.phone_e164), "verified": True, "country_code": phone.country_code}
            if phone else None
        ),
        "email": (
            {"id": emails[0].id, "masked": mask_email(emails[0].email), "verified": True}
            if emails else None
        ),
        "pending_email": (
            {"id": pending_emails[0].id, "masked": mask_email(pending_emails[0].email), "verified": False}
            if pending_emails else None
        ),
        "primary_method": "phone_otp" if phone else "password",
        "mfa_enabled": _active_mfa(db, user.id) is not None,
        "recovery_methods": (
            (["phone_otp"] if phone else [])
            + (["authenticator_app"] if _active_mfa(db, user.id) else [])
            + (["verified_email"] if emails else [])
        ),
        "step_up_required": resolved is not None and resolved[1].scope != SCOPE_FULL,
        "session_scope": resolved[1].scope if resolved else SCOPE_FULL,
        "recent_events": recent_events(db, user.id),
        "recent_contact_changes": [
            {
                "id": c.id, "kind": "phone_change", "status": c.status,
                "risk_score": c.risk_score, "created_at": c.created_at,
                "new_phone_masked": mask_phone(
                    decrypt_secret(ciphertext)
                ) if (ciphertext := db.scalar(
                    select(AuthenticationChallenge.target_ciphertext)
                    .where(AuthenticationChallenge.ref == c.challenge_ref)
                )) else None,
            }
            for c in changes
        ],
        "sessions": list_sessions(db, request)["items"],
        "alerts": recent_alerts(db, user.id),
    }


def refresh_session(db: Session, request: Request, response: Response) -> dict[str, Any]:
    token = request.cookies.get(COOKIE_REFRESH)
    if not token:
        raise HTTPException(status_code=401, detail="Refresh token required")
    result = rotate_refresh_session(db, token, request, response)
    if result is None:
        clear_auth_cookies(response)
        raise HTTPException(status_code=401, detail="Session has been revoked or expired")
    user, issued = result
    return {
        "access_token": issued.access_token,
        "csrf_token": issued.csrf_token,
        "token_type": "bearer",
        "session_scope": issued.scope,
        "user": public_user_view(db, user),
    }
