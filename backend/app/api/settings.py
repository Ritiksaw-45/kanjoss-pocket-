from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import log_action
from app.core.security import get_current_user, verify_password
from app.database import get_db
from app.financial.engine import get_preferences, get_wallet_account
from app.models.entities import User
from app.schemas.models import DeleteAccountRequest, SettingsUpdate
from app.services.notifications import notifications_out

router = APIRouter(prefix="/api", tags=["settings"])


def settings_out(db: Session, user: User) -> dict:
    p = get_preferences(db, user.id)
    return {
        "user_id": user.id, "name": user.name, "email": user.email, "is_demo": user.is_demo,
        "language": p.language, "starting_balance": p.starting_balance,
        "email_notifications": p.email_notifications, "payment_reminders": p.payment_reminders,
        "budget_alerts": p.budget_alerts, "monthly_summary": p.monthly_summary,
        "email_verified": p.email_verified,
    }


@router.get("/settings")
def get_settings_endpoint(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return settings_out(db, current_user)


@router.patch("/settings")
def update_settings(payload: SettingsUpdate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_preferences(db, current_user.id)
    updates = payload.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(p, field, value)
    if "starting_balance" in updates:
        get_wallet_account(db, current_user.id).opening_balance = p.starting_balance
    db.commit()
    db.refresh(p)
    log_action(db, current_user.id, "update_settings", "user_preferences", p.id)
    return settings_out(db, current_user)


@router.get("/notifications")
def get_notifications(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"items": notifications_out(db, current_user.id)}


@router.patch("/notifications/{notification_id}/read")
def read_notification(notification_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.models.entities import Notification
    from app.api.deps import ensure_owner
    note = db.get(Notification, notification_id)
    ensure_owner(note, current_user.id)
    note.is_read = True
    db.commit()
    return {"ok": True, "items": notifications_out(db, current_user.id)}


@router.post("/notifications/read-all")
def read_all_notifications(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.models.entities import Notification
    rows = db.scalars(select(Notification).where(Notification.user_id == current_user.id, Notification.is_read.is_(False))).all()
    for n in rows:
        n.is_read = True
    db.commit()
    return {"ok": True, "items": notifications_out(db, current_user.id)}


@router.delete("/account")
def delete_account(payload: DeleteAccountRequest, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(payload.password, current_user.password_hash):
        raise HTTPException(status_code=403, detail="Incorrect password")
    if current_user.is_demo:
        raise HTTPException(status_code=403, detail="Sign in with a personal account to delete it; the demo account is reset-only")
    uid = current_user.id
    log_action(db, uid, "account_deletion_requested", "users", uid)
    from app.models.entities import MLModelArtifact, WalletAccount
    from app.services.qr_payments import purge_user_payment_data
    db.query(MLModelArtifact).filter(MLModelArtifact.user_id == uid).delete(synchronize_session="fetch")
    db.query(WalletAccount).filter(WalletAccount.user_id == uid).delete(synchronize_session="fetch")
    purge_user_payment_data(db, [uid])
    db.delete(current_user)
    db.commit()
    return {"ok": True, "message": "Your account and all associated records have been deleted."}
