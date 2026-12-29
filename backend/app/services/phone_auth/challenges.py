"""E.164 normalization, contact masking and single-use hashed OTP challenge lifecycle."""

from datetime import timedelta
import hashlib
import hmac
import re
import secrets
from typing import Literal

from fastapi import HTTPException, Request, status
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.mfa import decrypt_secret, encrypt_secret
from app.core.security import client_tag
from app.models.entities import AuthenticationChallenge, utcnow
from app.services.phone_auth.abuse import (
    check_otp_request_limits, check_verification_limit, enforce_provider_cost_limit,
    resend_cooldown_remaining,
)
from app.services.phone_auth.providers import email_provider, sms_provider

_EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$")


def normalize_phone(phone_number: str | None, country_code: str = "+91") -> str | None:
    """Normalize Indian and international numbers to strict E.164; never trust frontend formatting."""
    raw = re.sub(r"[\s\-()]", "", (phone_number or "").strip())
    if not raw or len(raw) > 24:
        return None
    if raw.startswith("00"):
        raw = "+" + raw[2:]
    if raw.startswith("+"):
        digits = raw[1:]
        cc = ""
    else:
        cc = re.sub(r"\D", "", country_code or "+91")
        if not (1 <= len(cc) <= 3):
            return None
        national = re.sub(r"\D", "", raw).lstrip("0")
        # Users often paste their full number (e.g. "919876543210" while "+91" is selected).
        # Strip a redundant leading dial code so the country code is never applied twice.
        if national.startswith(cc) and 8 <= len(national) - len(cc) <= 15:
            national = national[len(cc):].lstrip("0")
        digits = cc + national
    if not digits.isdigit() or not (8 <= len(digits) <= 15):
        return None
    if digits[0] == "0":
        return None
    return f"+{digits}"


# Common 3-digit ITU calling codes (the rest of the world uses 1- or 2-digit codes).
_THREE_DIGIT_DIAL_CODES = frozenset({
    "211", "212", "213", "216", "218", "351", "352", "353", "354", "355", "356", "357",
    "358", "359", "370", "371", "372", "373", "374", "375", "376", "377", "378", "379",
    "380", "381", "382", "383", "385", "386", "387", "389", "420", "421", "423",
    "500", "501", "502", "503", "504", "505", "506", "507", "508", "509",
    "590", "591", "592", "593", "594", "595", "596", "597", "598", "599",
    "670", "672", "673", "674", "675", "676", "677", "678", "679",
    "680", "681", "682", "683", "685", "686", "687", "688", "689",
    "690", "691", "692", "850", "852", "853", "855", "856", "880", "886",
    "960", "961", "962", "963", "964", "965", "966", "967", "968", "969",
    "970", "971", "972", "973", "974", "975", "976", "977", "979", "992", "993", "994",
})


def dial_code_for_e164(e164: str) -> str:
    """Best-effort country calling code for display; never exposes additional phone digits."""
    digits = (e164 or "").lstrip("+")
    if digits.startswith("1") or digits.startswith("7"):
        return "+" + digits[:1]
    if len(digits) >= 3 and digits[:3] in _THREE_DIGIT_DIAL_CODES:
        return "+" + digits[:3]
    return "+" + digits[:2]


def normalize_email(email: str | None) -> str | None:
    """Lowercase/trim only — no provider-specific alias or dot-stripping assumptions."""
    value = (email or "").strip().lower()
    if not (5 <= len(value) <= 254) or not _EMAIL_RE.match(value):
        return None
    return value


def mask_phone(phone_e164: str | None) -> str | None:
    if not phone_e164:
        return None
    clean = phone_e164.strip()
    prefix = clean[:3] if clean.startswith("+") and len(clean) > 7 else ""
    return prefix + "*" * max(0, len(clean) - len(prefix) - 4) + clean[-4:]


def mask_email(email: str | None) -> str | None:
    if not email or "@" not in email:
        return None
    local, domain = email.rsplit("@", 1)
    visible = local[0] if local else "*"
    masked_local = visible + "*" * max(1, min(4, len(local) - 1))
    parts = domain.split(".")
    masked_domain = (parts[0][0] if parts and parts[0] else "*") + "*" * max(1, len(parts[0]) - 1) if parts else "*"
    return f"{masked_local}@{masked_domain}" + ("." + ".".join(parts[1:]) if len(parts) > 1 else "")


def _keyed_hash(prefix: str, value: str) -> str:
    secret = get_settings().auth_secret.strip().encode("utf-8")
    return hmac.new(secret, f"{prefix}|{value}".encode("utf-8"), hashlib.sha256).hexdigest()


def target_hash(target: str) -> str:
    return _keyed_hash("kanjoos-challenge-target", target.strip().lower())


def code_hash(ref: str, code: str) -> str:
    return _keyed_hash("kanjoos-challenge-code", f"{ref}|{code.strip()}")


def generate_otp() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def _channel_provider(channel: str):
    return sms_provider() if channel == "sms" else email_provider()


def _expiry_seconds(channel: str) -> int:
    s = get_settings()
    return s.otp_expire_seconds if channel == "sms" else s.email_challenge_expire_seconds


def challenge_response(challenge: AuthenticationChallenge, dev_otp: str | None = None) -> dict:
    s = get_settings()
    data = {
        "challenge_ref": challenge.ref,
        "expires_in": _expiry_seconds(challenge.channel),
        "resend_after": max(15, s.otp_resend_cooldown_seconds),
        "delivery": "mock" if challenge.provider and "mock" in challenge.provider else "sent",
    }
    if dev_otp and not s.is_production and "mock" in (challenge.provider or ""):
        data["mock_provider"] = True
        data["dev_otp"] = dev_otp
    return data


def _outage_detail(channel: str) -> dict:
    code = "sms_unavailable" if channel == "sms" else "email_unavailable"
    return {
        "code": code,
        "message": (
            "We could not deliver your verification code right now. Please try again shortly"
            + (" or use your verified email as a fallback." if channel == "sms" else " or use an approved recovery route.")
        ),
    }


def create_challenge(
    db: Session,
    *,
    purpose: str,
    channel: str,
    target: str,
    user_id: int | None = None,
    request: Request | None = None,
) -> tuple[AuthenticationChallenge, str | None]:
    """Send via configured provider and persist ONLY after delivery confirmation."""
    check_otp_request_limits(request, target_hash(target), channel)
    enforce_provider_cost_limit(channel)
    ref = secrets.token_urlsafe(24)
    code = generate_otp()
    provider = _channel_provider(channel)
    result = provider.send(target, code, ref=ref)
    if not result.delivered:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=_outage_detail(channel),
        )
    now = utcnow()
    row = AuthenticationChallenge(
        ref=ref,
        user_id=user_id,
        purpose=purpose,
        channel=channel,
        target_hash=target_hash(target),
        target_ciphertext=encrypt_secret(target),
        code_hash=code_hash(ref, code),
        attempts=0,
        max_attempts=get_settings().otp_max_attempts,
        client_tag=client_tag(request),
        provider=result.provider[:32],
        provider_message_id=result.message_id,
        created_at=now,
        last_sent_at=now,
        expires_at=now + timedelta(seconds=_expiry_seconds(channel)),
        consumed_at=None,
    )
    db.add(row)
    db.commit()
    dev_otp = code if provider.is_mock else None
    return row, dev_otp


def resend_challenge(
    db: Session, challenge: AuthenticationChallenge, request: Request | None = None
) -> tuple[AuthenticationChallenge, str | None, int]:
    """Rotate ref and code after cooldown; invalidate the previous challenge reference."""
    now = utcnow()
    if challenge.consumed_at is not None or challenge.expires_at <= now:
        raise HTTPException(status_code=401, detail="Verification code has expired or was already used")
    cooldown = resend_cooldown_remaining(challenge)
    if cooldown > 0:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"code": "resend_cooldown", "message": "Please wait before requesting another code."},
            headers={"Retry-After": str(cooldown)},
        )
    target = decrypt_secret(challenge.target_ciphertext)
    check_otp_request_limits(request, target_hash(target), challenge.channel)
    enforce_provider_cost_limit(challenge.channel)
    new_ref = secrets.token_urlsafe(24)
    code = generate_otp()
    provider = _channel_provider(challenge.channel)
    result = provider.send(target, code, ref=new_ref)
    if not result.delivered:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=_outage_detail(challenge.channel))
    challenge.ref = new_ref
    challenge.code_hash = code_hash(new_ref, code)
    challenge.attempts = 0
    challenge.last_sent_at = now
    challenge.expires_at = now + timedelta(seconds=_expiry_seconds(challenge.channel))
    challenge.provider = result.provider[:32]
    challenge.provider_message_id = result.message_id
    db.commit()
    return challenge, (code if provider.is_mock else None), cooldown


def consume_challenge(
    db: Session,
    ref: str,
    code: str,
    *,
    channel: str | None = None,
    purpose: str | tuple[str, ...] | Literal["any"] | None = None,
    request: Request | None = None,
) -> AuthenticationChallenge:
    """Atomically increment attempts and consume a challenge exactly once (replay-safe)."""
    row = db.scalar(select_challenge(ref))
    if row is None:
        raise HTTPException(status_code=401, detail="Invalid or expired verification code")
    if channel and row.channel != channel:
        raise HTTPException(status_code=401, detail="Invalid or expired verification code")
    if purpose == "any":
        allowed_purposes = None
    elif isinstance(purpose, tuple):
        allowed_purposes = purpose
    elif purpose is not None:
        allowed_purposes = (purpose,)
    else:
        allowed_purposes = None
    if allowed_purposes is not None and row.purpose not in allowed_purposes:
        raise HTTPException(status_code=401, detail="Invalid or expired verification code")
    check_verification_limit(request, row.target_hash)
    now = utcnow()
    guard = db.execute(
        update(AuthenticationChallenge)
        .where(
            AuthenticationChallenge.id == row.id,
            AuthenticationChallenge.consumed_at.is_(None),
            AuthenticationChallenge.expires_at > now,
            AuthenticationChallenge.attempts < AuthenticationChallenge.max_attempts,
        )
        .values(attempts=AuthenticationChallenge.attempts + 1)
    )
    if guard.rowcount != 1:
        raise HTTPException(status_code=401, detail="Invalid or expired verification code")
    db.commit()
    db.refresh(row)
    if not hmac.compare_digest(row.code_hash, code_hash(row.ref, code or "")):
        raise HTTPException(status_code=401, detail="Invalid or expired verification code")
    consume = db.execute(
        update(AuthenticationChallenge)
        .where(AuthenticationChallenge.id == row.id, AuthenticationChallenge.consumed_at.is_(None))
        .values(consumed_at=utcnow())
    )
    if consume.rowcount != 1:
        raise HTTPException(status_code=401, detail="Invalid or expired verification code")
    db.commit()
    db.refresh(row)
    return row


def select_challenge(ref: str):
    from sqlalchemy import select

    return select(AuthenticationChallenge).where(AuthenticationChallenge.ref == ref)
