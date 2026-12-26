"""In-app notifications + optional SMTP email alerts (never mandatory for wallet use)."""

import smtplib
from datetime import date, timedelta
from email.message import EmailMessage
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.financial.engine import get_budget, get_preferences
from app.models.entities import Notification, PlannedPayment, User

_email_sent: dict[int, float] = {}
EMAIL_MIN_INTERVAL_SECONDS = 300  # at most one email per user per 5 minutes


def add_notification(db: Session, user_id: int, title: str, message: str, kind: str = "info") -> Notification:
    import time
    note = Notification(user_id=user_id, title=title, message=message, type=kind)
    db.add(note)
    db.commit()
    db.refresh(note)
    prefs = get_preferences(db, user_id)
    user = db.get(User, user_id)
    if prefs.email_notifications and user and get_settings().email_provider_key and get_settings().smtp_host:
        now = time.monotonic()
        if now - _email_sent.get(user_id, 0) >= EMAIL_MIN_INTERVAL_SECONDS:
            try:
                send_email(user.email, title, message)
                _email_sent[user_id] = now
            except Exception:
                pass  # Email is optional; in-app notification still succeeds
    return note


def send_email(to: str, subject: str, body: str) -> None:
    settings = get_settings()
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = settings.smtp_from
    msg["To"] = to
    msg.set_content(body)
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
        smtp.starttls()
        if settings.smtp_user and settings.email_provider_key:
            smtp.login(settings.smtp_user, settings.email_provider_key)
        smtp.send_message(msg)


def evaluate_alerts(db: Session, user_id: int, today: date | None = None) -> list[Notification]:
    """Create actionable in-app alerts from real DB state (idempotent per day)."""
    ref = today or date.today()
    prefs = get_preferences(db, user_id)
    created: list[Notification] = []
    existing_titles = set(
        db.scalars(
            select(Notification.title).where(
                Notification.user_id == user_id, Notification.created_at >= ref
            )
        ).all()
    )

    if prefs.budget_alerts:
        budget = get_budget(db, user_id, ref)
        if budget:
            from app.financial.engine import budget_out
            data = budget_out(db, budget)
            if data["utilization_pct"] >= 85:
                title = "Budget alert: approaching or over limit"
                msg = f"You have used {data['utilization_pct']}% of your {data['limit']} budget ({data['remaining']} remains)."
                if title not in existing_titles:
                    created.append(add_notification(db, user_id, title, msg, "warning"))

    if prefs.payment_reminders:
        upcoming = db.scalars(
            select(PlannedPayment).where(
                PlannedPayment.user_id == user_id,
                PlannedPayment.status == "planned",
                PlannedPayment.due_date >= ref,
                PlannedPayment.due_date <= ref + timedelta(days=7),
            )
        ).all()
        for p in upcoming:
            title = f"Upcoming payment: {p.title}"
            msg = f"₹{p.amount} is due on {p.due_date}. Reserve it in your remaining-money plan."
            if title not in existing_titles:
                created.append(add_notification(db, user_id, title, msg, "payment"))
    return created


def notifications_out(db: Session, user_id: int) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(Notification).where(Notification.user_id == user_id).order_by(Notification.created_at.desc()).limit(50)
    ).all()
    return [
        {
            "id": n.id, "title": n.title, "message": n.message, "type": n.type,
            "is_read": n.is_read, "created_at": n.created_at,
        }
        for n in rows
    ]
