from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import log_action
from app.core.config import get_settings
from app.core.rate_limit import rate_limit
from app.core.security import create_access_token, get_current_user, hash_password, verify_password
from app.database import get_db
from app.database.base import q2
from app.models.entities import User, UserPreference
from app.schemas.models import LoginRequest, RegisterRequest, TokenResponse, UserOut
from app.services import qr_payments as qr_service
from app.services.demo import DEMO_ACCOUNT_PASSWORD, DEMO_QR_ACCOUNTS, ensure_demo_qr_accounts, ensure_demo_user, reset_demo_data

router = APIRouter(prefix="/api", tags=["auth"])


def _token_for(user: User) -> TokenResponse:
    return TokenResponse(access_token=create_access_token(user.id), user=UserOut.model_validate(user))


@router.post("/auth/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED, dependencies=[Depends(rate_limit())])
def register(payload: RegisterRequest, db: Session = Depends(get_db)):
    if db.scalar(select(User).where(User.email == payload.email)):
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    user = User(name=payload.name.strip(), email=payload.email, password_hash=hash_password(payload.password))
    db.add(user)
    db.flush()
    db.add(UserPreference(user_id=user.id, language="en-IN"))
    db.commit()
    db.refresh(user)
    log_action(db, user.id, "register", "users", user.id)
    return _token_for(user)


@router.post("/auth/login", response_model=TokenResponse, dependencies=[Depends(rate_limit())])
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == payload.email))
    if user is None or not verify_password(payload.password, user.password_hash) or not user.is_active:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    log_action(db, user.id, "login", "users", user.id)
    return _token_for(user)


@router.post("/auth/demo", response_model=TokenResponse, dependencies=[Depends(rate_limit())])
def demo_login(db: Session = Depends(get_db)):
    """Sign in to the clearly labelled fictional sample student account."""
    user = ensure_demo_user(db)
    return _token_for(user)


@router.post("/auth/demo-accounts", dependencies=[Depends(rate_limit())])
def demo_accounts(db: Session = Depends(get_db)):
    """Return tokens for both clearly labelled fictional QR demo accounts (simulated only)."""
    accounts = ensure_demo_qr_accounts(db)
    return {
        "accounts": [
            {
                "label": spec["label"],
                "email": spec["email"],
                "password": get_settings().demo_password or DEMO_ACCOUNT_PASSWORD,
                "token": create_access_token(user.id),
                "virtual_balance": str(q2(qr_service.find_profile(db, user.id).virtual_balance)),
            }
            for spec, user in zip(DEMO_QR_ACCOUNTS, accounts)
        ],
        "note": "SIMULATED — no real money moves",
    }


@router.post("/demo/reset", dependencies=[Depends(rate_limit())])
def demo_reset(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not current_user.is_demo:
        raise HTTPException(status_code=403, detail="Demo reset is only available on the sample student account")
    reset_demo_data(db)
    log_action(db, current_user.id, "demo_reset", "users", current_user.id)
    return {
        "ok": True,
        "user": UserOut.model_validate(db.get(User, current_user.id)),
        "message": "Fictional sample data restored to its starting scenario.",
    }


@router.get("/auth/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)):
    return UserOut.model_validate(current_user)


@router.post("/auth/logout")
def logout(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    log_action(db, current_user.id, "logout", "users", current_user.id)
    return {"ok": True, "message": "Signed out. Discard the local session token."}
