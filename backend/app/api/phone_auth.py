"""Phone-first authentication, controlled recovery, contact change and session security endpoints."""

from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy.orm import Session

from app.core.rate_limit import auth_rate_limit
from app.core.security import (
    SCOPE_FULL, get_current_user, require_full_session, resolve_session, revoke_all_sessions,
)
from app.database import get_db
from app.schemas.models import (
    ChallengeRefRequest, EmailRequestModel, PhoneAuthResponse, PhoneChangeRequestModel,
    PhoneOTPRequest, PhoneOTPVerifyRequest, RecoveryStartRequest, RecoveryVerifyRequest,
    SessionRevokeRequest, StepUpRequest, StepUpVerifyRequest,
)
from app.services.phone_auth import identity
from app.services.phone_auth.audit import record_auth_event

router = APIRouter(prefix="/api/auth", tags=["phone-auth"])


@router.post("/phone/request-otp", dependencies=[Depends(auth_rate_limit())])
def phone_request_otp(payload: PhoneOTPRequest, request: Request, db: Session = Depends(get_db)):
    return identity.request_phone_otp(db, payload.model_dump(), request)


@router.post("/phone/resend", dependencies=[Depends(auth_rate_limit())])
def phone_resend_otp(payload: ChallengeRefRequest, request: Request, db: Session = Depends(get_db)):
    return identity.resend_phone_otp(db, payload.challenge_ref, request)


@router.post("/phone/verify", response_model=PhoneAuthResponse, dependencies=[Depends(auth_rate_limit())])
def phone_verify_otp(
    payload: PhoneOTPVerifyRequest, request: Request, response: Response, db: Session = Depends(get_db)
):
    return identity.verify_phone_otp(db, payload.model_dump(), request, response)


@router.post("/recovery/start", dependencies=[Depends(auth_rate_limit())])
def recovery_start(payload: RecoveryStartRequest, request: Request, db: Session = Depends(get_db)):
    return identity.start_recovery(db, payload.email, request)


@router.post("/recovery/verify", response_model=PhoneAuthResponse, dependencies=[Depends(auth_rate_limit())])
def recovery_verify(
    payload: RecoveryVerifyRequest, request: Request, response: Response, db: Session = Depends(get_db)
):
    return identity.verify_recovery(db, payload.challenge_ref, payload.code, request, response)


@router.post("/recovery/step-up", dependencies=[Depends(auth_rate_limit())])
def recovery_step_up(
    payload: StepUpRequest, request: Request, db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return identity.step_up(db, current_user, payload.factor, request)


@router.post("/recovery/step-up/verify", dependencies=[Depends(auth_rate_limit())])
def recovery_step_up_verify(
    payload: StepUpVerifyRequest, request: Request, response: Response, db: Session = Depends(get_db),
):
    return identity.verify_step_up(db, request, response, payload.factor, payload.code, payload.challenge_ref)


@router.post("/refresh")
def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    return identity.refresh_session(db, request, response)


@router.get("/security/overview")
def security_overview(request: Request, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    return identity.security_overview(db, current_user, request)


@router.get("/sessions")
def sessions(request: Request, db: Session = Depends(get_db), _user=Depends(get_current_user)):
    return identity.list_sessions(db, request)


@router.post("/sessions/revoke")
def revoke_session(
    payload: SessionRevokeRequest, request: Request, db: Session = Depends(get_db),
    current_user=Depends(require_full_session),
):
    return identity.revoke_one_session(db, current_user, payload.jti, request)


@router.post("/logout-all")
def logout_all(
    request: Request, response: Response, db: Session = Depends(get_db),
    current_user=Depends(require_full_session),
):
    return identity.logout_all(db, current_user, request, response)


@router.post("/phone/change/request", dependencies=[Depends(auth_rate_limit())])
def phone_change_request(
    payload: PhoneChangeRequestModel, request: Request, db: Session = Depends(get_db),
    current_user=Depends(require_full_session),
):
    return identity.request_phone_change(db, current_user, payload.model_dump(), request)


@router.post("/phone/change/confirm", dependencies=[Depends(auth_rate_limit())])
def phone_change_confirm(
    payload: RecoveryVerifyRequest, request: Request, response: Response, db: Session = Depends(get_db),
    current_user=Depends(require_full_session),
):
    return identity.confirm_phone_change(db, current_user, payload.challenge_ref, payload.code, request, response)


@router.post("/email/request", dependencies=[Depends(auth_rate_limit())])
def email_request(
    payload: EmailRequestModel, request: Request, db: Session = Depends(get_db),
    current_user=Depends(require_full_session),
):
    return identity.request_email_verification(db, current_user, payload.email, request)


@router.post("/email/verify", dependencies=[Depends(auth_rate_limit())])
def email_verify(
    payload: RecoveryVerifyRequest, request: Request, db: Session = Depends(get_db),
    current_user=Depends(require_full_session),
):
    return identity.verify_email(db, current_user, payload.challenge_ref, payload.code, request)


@router.delete("/email/{email_id}")
def email_remove(
    email_id: int, db: Session = Depends(get_db), current_user=Depends(require_full_session),
):
    return identity.remove_email(db, current_user, email_id)
