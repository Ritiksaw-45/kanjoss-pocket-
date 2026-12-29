"""QR discovery and explicitly simulated peer-to-peer payment endpoints."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.rate_limit import rate_limit
from app.core.security import get_current_user
from app.database import get_db
from app.models.entities import User
from app.schemas.models import (
    PaymentConfirmRequest, PaymentInitiateRequest, PaymentRequestCreate,
    PhoneLookupRequest, ProviderWebhookEvent, QRScanRequest,
)
from app.services import qr_payments as qr_service

router = APIRouter(prefix="/api", tags=["qr-payments"])


def _request_origin(request: Request, explicit: str | None = None) -> str | None:
    for candidate in (explicit, request.headers.get("origin"), request.headers.get("referer")):
        origin = qr_service.safe_app_origin(candidate)
        if origin:
            return origin
    return None


@router.get("/payments/qr/me")
def get_my_qr(
    request: Request,
    origin: str | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return qr_service.qr_response(db, current_user, origin=_request_origin(request, origin))


@router.post("/payments/qr/generate", dependencies=[Depends(rate_limit())])
def generate_qr(
    request: Request,
    origin: str | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return qr_service.qr_response(
        db, current_user, regenerate=True, origin=_request_origin(request, origin)
    )


@router.get("/payments/qr/resolve/{token}", dependencies=[Depends(rate_limit(30))])
def resolve_public_qr(token: str, db: Session = Depends(get_db)):
    """Resolve a shareable /pay/{token} QR link while logged out; read-only, no sensitive data."""
    return qr_service.public_qr_resolution(db, token)


@router.post("/payments/qr/revoke")
def revoke_qr(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    qr_service.revoke_qr_tokens(db, current_user.id)
    return {"revoked": True}


@router.post("/payments/qr/scan")
def scan_qr(payload: QRScanRequest, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return qr_service.scan_qr_payload(db, payload.qr_payload, viewer_id=current_user.id)


@router.post("/payments/lookup-user", dependencies=[Depends(rate_limit(20))])
def lookup_user(payload: PhoneLookupRequest, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return qr_service.lookup_user_by_phone(db, payload.phone_number, payload.country_code)


@router.get("/payments/me")
def payment_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return qr_service.me_profile(db, current_user)


@router.post("/payments/initiate", dependencies=[Depends(rate_limit())])
def initiate_payment(payload: PaymentInitiateRequest, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return qr_service.initiate_payment(db, current_user, payload)


@router.post("/payments/confirm", dependencies=[Depends(rate_limit())])
def confirm_payment(payload: PaymentConfirmRequest, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return qr_service.confirm_payment(db, current_user, payload)


@router.get("/payments/history")
def payment_history(
    status: str | None = None,
    direction: str | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return qr_service.history_out(db, current_user, status_filter=status, direction=direction)


@router.get("/payments/requests")
def payment_requests(
    status: str | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return qr_service.requests_out(db, current_user, status_filter=status)


@router.post("/payments/request", dependencies=[Depends(rate_limit())])
def create_payment_request(payload: PaymentRequestCreate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return qr_service.create_payment_request(db, current_user, payload)


@router.post("/payments/provider/webhook", status_code=202)
async def provider_webhook(request: Request, db: Session = Depends(get_db)):
    """Disabled by default. Even when enabled, never claims a settlement without a signed event."""
    if not qr_service.live_provider_enabled():
        return JSONResponse(
            status_code=503,
            content={"detail": "Live payment provider is disabled", "code": "payment_provider_disabled"},
        )
    raw = await request.body()
    if len(raw) > 65536:
        raise HTTPException(status_code=413, detail="Webhook payload too large")
    try:
        event = ProviderWebhookEvent.model_validate_json(raw)
    except ValidationError:
        qr_service.log_provider_event(
            db, "unknown", f"invalid-{uuid.uuid4().hex[:16]}", {}, False, "rejected"
        )
        raise HTTPException(status_code=401, detail="Invalid provider signature")

    timestamp = request.headers.get("X-Provider-Timestamp")
    valid = qr_service.verify_provider_signature(
        raw,
        request.headers.get("X-Provider-Signature"),
        timestamp=timestamp,
    )
    qr_service.log_provider_event(
        db, event.provider, event.event_id, event.model_dump(), valid,
        "acknowledged" if valid else "rejected",
    )
    if not valid:
        raise HTTPException(status_code=401, detail="Invalid provider signature")
    return {"received": True, "status": "acknowledged", "event_id": event.event_id}


@router.get("/payments/{transaction_id}")
def payment_receipt(transaction_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return qr_service.get_receipt(db, current_user, transaction_id)


@router.post("/payments/{request_id}/accept", dependencies=[Depends(rate_limit())])
def accept_payment_request(request_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return qr_service.accept_payment_request(db, current_user, request_id)
