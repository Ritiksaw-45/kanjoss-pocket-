"""Authentication audit, security alerts and PII-redacted event recording."""

import json
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.entities import AuthenticationEvent, SecurityAlert, SecurityAuditLog, utcnow

FORBIDDEN_DETAIL_KEYS = frozenset({
    "otp", "code", "password", "secret", "token", "refresh_token", "access_token",
    "phone", "phone_number", "email", "phone_e164", "target", "target_ciphertext",
})


def redact(detail: dict[str, Any] | None) -> str:
    clean = {k: v for k, v in (detail or {}).items() if k not in FORBIDDEN_DETAIL_KEYS}
    return json.dumps(clean, default=str)


def record_auth_event(
    db: Session,
    user_id: int | None,
    event_type: str,
    *,
    outcome: str = "success",
    channel: str | None = None,
    client_tag: str | None = None,
    risk_score: int = 0,
    details: dict[str, Any] | None = None,
) -> AuthenticationEvent:
    row = AuthenticationEvent(
        user_id=user_id, event_type=event_type, outcome=outcome, channel=channel,
        client_tag=client_tag, risk_score=risk_score, details_json=redact(details),
    )
    db.add(row)
    db.commit()
    return row


def record_security_audit(
    db: Session,
    user_id: int | None,
    action: str,
    *,
    outcome: str = "success",
    client_tag: str | None = None,
    details: dict[str, Any] | None = None,
) -> SecurityAuditLog:
    row = SecurityAuditLog(
        user_id=user_id, action=action, outcome=outcome,
        client_tag=client_tag, details_json=redact(details),
    )
    db.add(row)
    db.commit()
    return row


def create_security_alert(
    db: Session,
    user_id: int,
    alert_type: str,
    severity: str = "info",
    message: str = "A security-relevant change was made to your account.",
) -> SecurityAlert:
    row = SecurityAlert(user_id=user_id, alert_type=alert_type, severity=severity, message=message)
    db.add(row)
    db.commit()
    return row


def recent_events(db: Session, user_id: int, limit: int = 12) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(AuthenticationEvent)
        .where(AuthenticationEvent.user_id == user_id)
        .order_by(AuthenticationEvent.id.desc())
        .limit(limit)
    ).all()
    return [
        {
            "id": r.id,
            "event_type": r.event_type,
            "outcome": r.outcome,
            "channel": r.channel,
            "created_at": r.created_at,
            "details": json.loads(r.details_json or "{}"),
        }
        for r in rows
    ]


def recent_alerts(db: Session, user_id: int, limit: int = 8) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(SecurityAlert)
        .where(SecurityAlert.user_id == user_id)
        .order_by(SecurityAlert.id.desc())
        .limit(limit)
    ).all()
    return [
        {
            "id": r.id, "alert_type": r.alert_type, "severity": r.severity,
            "message": r.message, "created_at": r.created_at,
        }
        for r in rows
    ]


def event_since(db: Session, user_id: int, event_type: str, minutes: int) -> bool:
    from datetime import timedelta

    cutoff = utcnow() - timedelta(minutes=minutes)
    row = db.scalar(
        select(AuthenticationEvent.id)
        .where(
            AuthenticationEvent.user_id == user_id,
            AuthenticationEvent.event_type == event_type,
            AuthenticationEvent.outcome == "success",
            AuthenticationEvent.created_at >= cutoff,
        )
        .limit(1)
    )
    return row is not None
