"""Rate limiting, OTP-bombing protection, provider cost caps and authentication risk scoring."""

from collections import defaultdict, deque
from datetime import timedelta
import threading
import time

from fastapi import HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.rate_limit import _hits, _lock, _MAX_TRACKED_KEYS
from app.core.security import client_tag, risk_ip_tag
from app.models.entities import (
    AuthenticationChallenge, AuthenticationEvent, PhoneChangeRequest, SecurityAlert, User, utcnow,
)

_provider_daily: dict[str, int] = defaultdict(int)
_provider_day = time.time() // 86400
_provider_lock = threading.Lock()


def _bump(window_key: str, limit: int, window_seconds: float, detail: str) -> int:
    now = time.monotonic()
    with _lock:
        if len(_hits) > _MAX_TRACKED_KEYS:
            for old in [k for k, q in _hits.items() if not q or now - q[-1] > window_seconds]:
                _hits.pop(old, None)
        bucket = _hits[window_key]
        while bucket and now - bucket[0] > window_seconds:
            bucket.popleft()
        count = len(bucket)
        if count >= limit:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={"code": "otp_rate_limited", "message": detail},
                headers={"Retry-After": str(int(window_seconds))},
            )
        bucket.append(now)
        return count + 1


def check_otp_request_limits(request: Request, target_hash: str, channel: str) -> int:
    """Per-phone, per-IP, per-device and global throttling; returns this target's window count."""
    s = get_settings()
    ip = risk_ip_tag(request) or "unknown"
    device = client_tag(request) or "unknown"
    _bump(f"otp:global:{channel}", max(30, s.rate_limit_per_minute), 60.0, "Too many verification requests. Please try again shortly.")
    _bump(f"otp:ip:{ip}", 10, 600.0, "Too many verification requests from this network. Please try again later.")
    _bump(f"otp:device:{device}", 8, 600.0, "Too many verification requests from this device. Please try again later.")
    return _bump(
        f"otp:target:{target_hash}",
        s.otp_max_requests_per_10m,
        600.0,
        "Too many codes requested for this contact. Please wait before trying again.",
    )


def progressive_cooldown_seconds(target_count: int) -> int:
    """Resend cooldown grows after repeated requests (never a permanent account lock)."""
    base = max(15, get_settings().otp_resend_cooldown_seconds)
    return min(600, base * (2 ** max(0, target_count - 2)))


def check_verification_limit(request: Request, target_hash: str) -> None:
    ip = risk_ip_tag(request) or "unknown"
    _bump(f"verify:ip:{ip}", 30, 600.0, "Too many verification attempts. Please try again later.")
    _bump(f"verify:target:{target_hash}", 20, 600.0, "Too many verification attempts. Please try again later.")


def enforce_provider_cost_limit(channel: str) -> None:
    """Daily provider request cap to limit abuse and SMS/email pumping costs."""
    global _provider_day
    today = time.time() // 86400
    limit = get_settings().auth_provider_daily_limit
    with _provider_lock:
        if today != _provider_day:
            _provider_daily.clear()
            _provider_day = today
        if _provider_daily[channel] >= limit:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={"code": "provider_cost_limit", "message": "Authentication service is temporarily unavailable. Please try again later."},
            )
        _provider_daily[channel] += 1


def resend_cooldown_remaining(challenge: AuthenticationChallenge) -> int:
    elapsed = (utcnow() - challenge.last_sent_at).total_seconds()
    return max(0, int(get_settings().otp_resend_cooldown_seconds - elapsed))


def assess_recovery_risk(db: Session, user: User, request: Request) -> tuple[int, dict]:
    """Return 0-100 risk score and reasons; uses minimal pseudonymous signals only."""
    now = utcnow()
    score = 0
    reasons: list[str] = []
    tag = client_tag(request)

    recent_tags = db.scalars(
        select(AuthenticationEvent.client_tag)
        .where(
            AuthenticationEvent.user_id == user.id,
            AuthenticationEvent.outcome == "success",
            AuthenticationEvent.created_at >= now - timedelta(days=30),
        )
        .order_by(AuthenticationEvent.id.desc())
        .limit(20)
    ).all()
    if tag and recent_tags and tag not in recent_tags:
        score += 25
        reasons.append("unfamiliar_device")

    recovery_count = db.scalar(
        select(AuthenticationEvent.id)
        .where(
            AuthenticationEvent.user_id == user.id,
            AuthenticationEvent.event_type == "recovery_session_created",
            AuthenticationEvent.created_at >= now - timedelta(days=7),
        )
        .limit(1)
    )
    if recovery_count:
        score += 25
        reasons.append("recent_recovery")

    phone_changes = db.scalar(
        select(PhoneChangeRequest.id)
        .where(
            PhoneChangeRequest.user_id == user.id,
            PhoneChangeRequest.status == "completed",
            PhoneChangeRequest.completed_at >= now - timedelta(days=30),
        )
        .limit(1)
    )
    if phone_changes:
        score += 30
        reasons.append("recent_phone_change")

    if int(user.failed_login_count or 0) >= 3 or (user.locked_until and user.locked_until > now):
        score += 20
        reasons.append("recent_login_failures")

    high_alerts = db.scalar(
        select(SecurityAlert.id)
        .where(
            SecurityAlert.user_id == user.id,
            SecurityAlert.severity == "high",
            SecurityAlert.created_at >= now - timedelta(days=30),
        )
        .limit(1)
    )
    if high_alerts:
        score += 20
        reasons.append("active_security_alert")

    return min(100, score), {"reasons": reasons, "require_step_up": score >= 25}
