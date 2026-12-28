from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.api.deps import log_action
from app.core.config import get_settings
from app.core.mfa import (
    decrypt_secret, encrypt_secret, generate_recovery_codes, generate_totp_secret,
    otpauth_uri, verify_recovery_code, verify_totp,
)
from app.core.rate_limit import auth_rate_limit, rate_limit
from app.core.security import (
    clear_auth_cookies, get_current_user, hash_password, revoke_all_sessions,
    revoke_session, verify_password,
)
from app.database import get_db
from app.database.base import q2
from app.models.entities import (
    MFAEnrollment, RecoveryCode, User, UserEmailAddress, UserPhoneNumber, UserPreference, utcnow,
)
from app.services.phone_auth.challenges import mask_email, mask_phone
from app.schemas.models import (
    ChangePasswordRequest, LoginRequest, MFACodeRequest, MFADisableRequest,
    MFASetupResponse, MFAStatusResponse, RegisterRequest, TokenResponse, UserOut,
)
from app.services import qr_payments as qr_service
from app.services.demo import DEMO_ACCOUNT_PASSWORD, DEMO_QR_ACCOUNTS, ensure_demo_qr_accounts, ensure_demo_user, reset_demo_data

router = APIRouter(prefix="/api", tags=["auth"])

LOCKOUT_THRESHOLD = 5
LOCKOUT_MINUTES = 15
_DUMMY_HASH = hash_password("UnusedDummyPassword@2026")


def _user_out(db: Session, user: User) -> UserOut:
    phone = db.scalar(
        select(UserPhoneNumber).where(
            UserPhoneNumber.user_id == user.id,
            UserPhoneNumber.is_active.is_(True), UserPhoneNumber.is_verified.is_(True),
        )
    )
    email_row = db.scalar(
        select(UserEmailAddress).where(
            UserEmailAddress.user_id == user.id,
            UserEmailAddress.is_active.is_(True), UserEmailAddress.is_verified.is_(True),
        )
    )
    return UserOut(
        id=user.id, public_id=user.public_id, name=user.name, email=user.email,
        phone_masked=mask_phone(phone.phone_e164) if phone else None,
        phone_verified=phone is not None,
        email_masked=mask_email(email_row.email) if email_row else None,
        email_verified=email_row is not None,
        primary_method="phone_otp" if phone else "password",
        is_demo=user.is_demo, created_at=user.created_at,
    )


def _token_for(db: Session, user: User, request: Request, response: Response | None = None) -> TokenResponse:
    from app.core.security import issue_session

    issued = issue_session(db, user, request, with_cookies=True, response=response)
    return TokenResponse(
        access_token=issued.access_token, refresh_token=issued.refresh_token,
        csrf_token=issued.csrf_token, session_scope=issued.scope,
        user=_user_out(db, user),
    )


def _active_mfa(db: Session, user_id: int) -> MFAEnrollment | None:
    return db.scalar(
        select(MFAEnrollment).where(MFAEnrollment.user_id == user_id, MFAEnrollment.enabled.is_(True))
    )


def _record_failed_login(db: Session, user: User) -> None:
    now = utcnow()
    count = int(user.failed_login_count or 0) + 1
    user.failed_login_count = count
    if count >= LOCKOUT_THRESHOLD:
        user.locked_until = now + timedelta(minutes=LOCKOUT_MINUTES)
        log_action(db, user.id, "auth_lockout", "users", user.id, {"failures": count})
    else:
        db.commit()
    log_action(db, user.id, "login_failed", "users", user.id, {"failures": count})


@router.post("/auth/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED, dependencies=[Depends(auth_rate_limit())])
def register(payload: RegisterRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    if db.scalar(select(User).where(User.email == payload.email)):
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    user = User(name=payload.name.strip(), email=payload.email, password_hash=hash_password(payload.password))
    db.add(user)
    db.flush()
    db.add(UserPreference(user_id=user.id, language="en-IN"))
    db.add(UserEmailAddress(
        user_id=user.id, email=payload.email, is_verified=False,
        is_active=True, verification_source="legacy_unverified",
    ))
    db.commit()
    db.refresh(user)
    log_action(db, user.id, "register", "users", user.id)
    return _token_for(db, user, request, response)


@router.post("/auth/login", response_model=TokenResponse, dependencies=[Depends(auth_rate_limit())])
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == payload.email))
    now = utcnow()
    if user is not None and user.is_demo and get_settings().is_production:
        raise HTTPException(status_code=403, detail="Demo accounts are disabled in production")
    if user is not None and user.locked_until is not None and user.locked_until > now:
        raise HTTPException(status_code=429, detail="Account temporarily locked; try again later")
    password_ok = verify_password(payload.password, user.password_hash if user else _DUMMY_HASH)
    if user is None or not user.is_active or not password_ok:
        if user is not None and user.is_active:
            _record_failed_login(db, user)
        raise HTTPException(status_code=401, detail="Invalid email or password")

    mfa = _active_mfa(db, user.id)
    if mfa is not None:
        code = (payload.mfa_code or "").strip()
        if not code:
            raise HTTPException(status_code=403, detail={"code": "mfa_required", "message": "MFA code required"})
        if not verify_totp(decrypt_secret(mfa.secret_ciphertext), code):
            code_index = verify_recovery_code(
                code,
                list(db.scalars(
                    select(RecoveryCode.code_hash)
                    .where(RecoveryCode.user_id == user.id, RecoveryCode.used_at.is_(None))
                    .order_by(RecoveryCode.id)
                )),
            )
            if code_index is None:
                log_action(db, user.id, "mfa_challenge_failed", "users", user.id)
                raise HTTPException(status_code=401, detail="Invalid MFA code")
            # Conditional single-use guard prevents concurrent recovery-code replay.
            rows = db.scalars(
                select(RecoveryCode)
                .where(RecoveryCode.user_id == user.id, RecoveryCode.used_at.is_(None))
                .order_by(RecoveryCode.id)
            ).all()
            guard = db.execute(
                update(RecoveryCode)
                .where(RecoveryCode.id == rows[code_index].id, RecoveryCode.used_at.is_(None))
                .values(used_at=utcnow())
            )
            if guard.rowcount != 1:
                raise HTTPException(status_code=401, detail="Invalid MFA code")
            log_action(db, user.id, "mfa_recovery_used", "users", user.id, {"remaining": max(0, len(rows) - 1)})
        else:
            log_action(db, user.id, "mfa_verified", "users", user.id)

    user.failed_login_count = 0
    user.locked_until = None
    db.commit()
    log_action(db, user.id, "login", "users", user.id)
    return _token_for(db, user, request, response)


@router.post("/auth/demo", response_model=TokenResponse, dependencies=[Depends(auth_rate_limit())])
def demo_login(request: Request, response: Response, db: Session = Depends(get_db)):
    """Sign in to the clearly labelled fictional sample student account (development only)."""
    if get_settings().is_production:
        raise HTTPException(status_code=403, detail="Demo accounts are disabled in production")
    user = ensure_demo_user(db)
    return _token_for(db, user, request, response)


@router.post("/auth/demo-accounts", dependencies=[Depends(auth_rate_limit())])
def demo_accounts(request: Request, db: Session = Depends(get_db)):
    """Return tokens for both clearly labelled fictional QR demo accounts (simulated only)."""
    if get_settings().is_production:
        raise HTTPException(status_code=403, detail="Demo account tokens are disabled in production")
    from app.core.security import issue_session
    accounts = ensure_demo_qr_accounts(db)
    return {
        "accounts": [
            {
                "label": spec["label"],
                "email": spec["email"],
                "password": get_settings().demo_password or DEMO_ACCOUNT_PASSWORD,
                "token": issue_session(db, user, request),
                "virtual_balance": str(q2(qr_service.find_profile(db, user.id).virtual_balance)),
            }
            for spec, user in zip(DEMO_QR_ACCOUNTS, accounts)
        ],
        "note": "SIMULATED — no real money moves",
    }


@router.post("/demo/reset", dependencies=[Depends(rate_limit())])
def demo_reset(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not current_user.is_demo or get_settings().is_production:
        raise HTTPException(status_code=403, detail="Demo reset is unavailable for this environment/account")
    reset_demo_data(db)
    log_action(db, current_user.id, "demo_reset", "users", current_user.id)
    return {
        "ok": True,
        "user": UserOut.model_validate(db.get(User, current_user.id)),
        "message": "Fictional sample data restored to its starting scenario.",
    }


@router.get("/auth/me", response_model=UserOut)
def me(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    return _user_out(db, current_user)


@router.post("/auth/logout")
def logout(
    request: Request, response: Response,
    current_user: User = Depends(get_current_user), db: Session = Depends(get_db),
):
    revoke_session(db, getattr(request.state, "session_jti", ""), current_user.id)
    clear_auth_cookies(response)
    log_action(db, current_user.id, "logout", "users", current_user.id)
    return {"ok": True, "message": "Signed out. The server-side session has been revoked."}


@router.post("/auth/change-password")
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.is_demo:
        raise HTTPException(status_code=403, detail="Demo account password cannot be changed")
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(status_code=403, detail="Incorrect current password")
    if verify_password(payload.new_password, current_user.password_hash):
        raise HTTPException(status_code=400, detail="New password must differ from the current password")
    current_user.password_hash = hash_password(payload.new_password)
    current_user.password_changed_at = utcnow()
    current_user.session_version += 1
    current_user.failed_login_count = 0
    current_user.locked_until = None
    db.commit()
    revoked = revoke_all_sessions(db, current_user.id)
    db.refresh(current_user)
    log_action(db, current_user.id, "password_changed", "users", current_user.id, {"revoked_sessions": revoked})
    return {"ok": True, "revoked_sessions": revoked, **_token_for(db, current_user, request, response).model_dump()}


@router.get("/auth/mfa/status", response_model=MFAStatusResponse)
def mfa_status(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.get(MFAEnrollment, current_user.id)
    return MFAStatusResponse(
        enabled=bool(row and row.enabled),
        pending_setup=bool(row and not row.enabled),
    )


@router.post("/auth/mfa/setup", response_model=MFASetupResponse, dependencies=[Depends(rate_limit(10))])
def mfa_setup(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if current_user.is_demo:
        raise HTTPException(status_code=403, detail="MFA is not available on the demo account")
    secret = generate_totp_secret()
    row = db.get(MFAEnrollment, current_user.id)
    if row is None:
        row = MFAEnrollment(user_id=current_user.id, secret_ciphertext=encrypt_secret(secret), enabled=False)
        db.add(row)
    else:
        row.secret_ciphertext = encrypt_secret(secret)
        row.enabled = False
        row.enabled_at = None
    db.query(RecoveryCode).filter(RecoveryCode.user_id == current_user.id).delete(synchronize_session="fetch")
    codes, hashes = generate_recovery_codes()
    db.add_all([RecoveryCode(user_id=current_user.id, code_hash=h) for h in hashes])
    db.commit()
    log_action(db, current_user.id, "mfa_setup_started", "users", current_user.id)
    return MFASetupResponse(
        secret=secret,
        otpauth_uri=otpauth_uri(secret, current_user.email or current_user.public_id),
        recovery_codes=codes,
    )


@router.post("/auth/mfa/enable", dependencies=[Depends(rate_limit(10))])
def mfa_enable(
    payload: MFACodeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    row = db.get(MFAEnrollment, current_user.id)
    if row is None or row.enabled or not verify_totp(decrypt_secret(row.secret_ciphertext), payload.code):
        raise HTTPException(status_code=400, detail="Invalid authenticator code or no pending MFA setup")
    row.enabled = True
    row.enabled_at = utcnow()
    db.commit()
    log_action(db, current_user.id, "mfa_enabled", "users", current_user.id)
    return {"ok": True, "enabled": True}


@router.post("/auth/mfa/disable", dependencies=[Depends(auth_rate_limit())])
def mfa_disable(
    payload: MFADisableRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.password, current_user.password_hash):
        raise HTTPException(status_code=403, detail="Incorrect password")
    row = _active_mfa(db, current_user.id)
    if row is None:
        raise HTTPException(status_code=400, detail="MFA is not enabled")
    secret = decrypt_secret(row.secret_ciphertext)
    valid_code = verify_totp(secret, payload.code)
    if not valid_code:
        unused = list(db.scalars(
            select(RecoveryCode.code_hash)
            .where(RecoveryCode.user_id == current_user.id, RecoveryCode.used_at.is_(None))
            .order_by(RecoveryCode.id)
        ))
        index = verify_recovery_code(payload.code, unused)
        if index is None:
            raise HTTPException(status_code=400, detail="Invalid authenticator or recovery code")
        rows = db.scalars(
            select(RecoveryCode)
            .where(RecoveryCode.user_id == current_user.id, RecoveryCode.used_at.is_(None))
            .order_by(RecoveryCode.id)
        ).all()
        guard = db.execute(
            update(RecoveryCode)
            .where(RecoveryCode.id == rows[index].id, RecoveryCode.used_at.is_(None))
            .values(used_at=utcnow())
        )
        if guard.rowcount != 1:
            raise HTTPException(status_code=400, detail="Invalid authenticator or recovery code")
    row.enabled = False
    row.enabled_at = None
    db.query(RecoveryCode).filter(RecoveryCode.user_id == current_user.id).delete(synchronize_session="fetch")
    db.commit()
    log_action(db, current_user.id, "mfa_disabled", "users", current_user.id)
    return {"ok": True, "enabled": False}
