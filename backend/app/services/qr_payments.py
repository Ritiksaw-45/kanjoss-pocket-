"""Simulated QR payment engine — virtual balances only; no real money ever moves."""

import base64
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any
from urllib.parse import parse_qs, urlparse

import qrcode
from fastapi import HTTPException
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.base import q2
from app.models.entities import (
    PaymentAuditLog, PaymentLedgerEntry, PaymentProfile, PaymentProviderEvent,
    PaymentQRToken, PaymentRequest, PaymentTransaction, Transaction, User,
    UserPhoneNumber, utcnow,
)

QR_SCHEME = "kanjoos-pocket-ai://v1/pay?token="
PUBLIC_PAY_PATH = "/pay/"
QR_VERSION = "1"
DEFAULT_QR_ORIGIN = "http://localhost:5173"
TOKEN_PATTERN = re.compile(r"^[A-Za-z0-9_-]{20,128}$")
SIMULATED_MODE = "simulated"
SIMULATED_NOTE = "SIMULATED PAYMENT"
TRANSFER_CATEGORY = "Transfer"


def _token_ttl() -> timedelta:
    hours = get_settings().qr_token_ttl_hours
    return timedelta(hours=max(1, min(hours, 24 * 365)))


def safe_app_origin(value: str | None) -> str | None:
    """Accept only a bare http(s) origin; never embed credentials, paths or scripts."""
    if not value:
        return None
    raw = value.strip().rstrip("/")
    try:
        parsed = urlparse(raw)
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return None
    if parsed.username or parsed.password or parsed.port and not (1 <= parsed.port <= 65535):
        return None
    if parsed.path or parsed.params or parsed.query or parsed.fragment:
        return None
    return f"{parsed.scheme}://{parsed.hostname}" + (f":{parsed.port}" if parsed.port else "")


def resolve_app_origin(origin: str | None = None) -> str:
    return (
        safe_app_origin(origin)
        or safe_app_origin(get_settings().public_app_url)
        or DEFAULT_QR_ORIGIN
    )


def extract_qr_token(qr_payload: str) -> str | None:
    """Accept both a public /pay/{token} link and the legacy app-scheme payload."""
    raw = (qr_payload or "").strip()
    if len(raw) > 512:
        return None
    if raw.startswith(QR_SCHEME):
        candidate = raw[len(QR_SCHEME):]
        return candidate if TOKEN_PATTERN.fullmatch(candidate) else None
    if "://" in raw:
        try:
            parsed = urlparse(raw)
        except ValueError:
            return None
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return None
        # Prefer the path segment after /pay/; also accept ?token= links.
        candidates: list[str] = []
        path = parsed.path.rstrip("/")
        marker = PUBLIC_PAY_PATH.rstrip("/")
        if marker in path:
            candidates.append(path.split(marker, 1)[1].lstrip("/").split("/", 1)[0])
        candidates.extend(parse_qs(parsed.query).get("token", []))
        for candidate in candidates:
            if TOKEN_PATTERN.fullmatch(candidate):
                return candidate
    return None


# ---------- identity & privacy helpers ----------
def payment_identity(user_id: int) -> str:
    """Stable, non-email simulated payment handle derived from the internal user id."""
    return f"kjp{user_id:06d}@simulated"


def mask_phone(phone: str | None) -> str | None:
    if not phone:
        return None
    clean = phone.strip()
    if len(clean) <= 4:
        return "*" * len(clean)
    prefix = clean[:3] if clean.startswith("+") and len(clean) > 7 else ""
    return prefix + "*" * max(0, len(clean) - len(prefix) - 4) + clean[-4:]


def normalize_phone(phone_number: str, country_code: str = "+91") -> str | None:
    raw = re.sub(r"[\s\-()]", "", (phone_number or "").strip())
    if not raw:
        return None
    if raw.startswith("+"):
        digits = raw[1:]
    else:
        cc = re.sub(r"\D", "", country_code or "+91")
        digits = cc + re.sub(r"\D", "", raw)
    if not digits.isdigit() or not (8 <= len(digits) <= 15):
        return None
    return f"+{digits}"


def public_user_info(user: User, profile: PaymentProfile | None) -> dict[str, Any]:
    return {
        "id": user.id,
        "full_name": user.name,
        "verified_phone_masked": mask_phone(profile.verified_phone if profile else None),
        "payment_identity": payment_identity(user.id),
    }


# ---------- profiles ----------
def find_profile(db: Session, user_id: int) -> PaymentProfile | None:
    return db.scalar(select(PaymentProfile).where(PaymentProfile.user_id == user_id))


def active_verified_phone(db: Session, user_id: int) -> str | None:
    """Return the user's current OTP-verified E.164 phone, if any."""
    row = db.scalar(
        select(UserPhoneNumber.phone_e164)
        .where(
            UserPhoneNumber.user_id == user_id,
            UserPhoneNumber.is_active.is_(True),
            UserPhoneNumber.is_verified.is_(True),
        )
        .order_by(UserPhoneNumber.id.desc())
    )
    return row


def get_or_create_profile(
    db: Session,
    user_id: int,
    initial_balance: Decimal | str = Decimal("0.00"),
    verified_phone: str | None = None,
) -> PaymentProfile:
    phone = verified_phone or active_verified_phone(db, user_id)
    profile = find_profile(db, user_id)
    if profile is None:
        profile = PaymentProfile(
            user_id=user_id,
            virtual_balance=q2(initial_balance),
            is_simulated=True,
            verified_phone=phone,
        )
        db.add(profile)
        db.flush()
    elif phone is not None and profile.verified_phone != phone:
        # Keeps phone lookup working after phone-first OTP verification or a phone change.
        profile.verified_phone = phone
        profile.updated_at = utcnow()
        db.flush()
    return profile


def me_profile(db: Session, user: User) -> dict[str, Any]:
    profile = get_or_create_profile(db, user.id)
    return {
        "user_id": user.id,
        "virtual_balance": str(q2(profile.virtual_balance)),
        "is_simulated": True,
        "payment_identity": payment_identity(user.id),
    }


def _audit(db: Session, user_id: int | None, action: str, details: dict[str, Any] | None = None) -> PaymentAuditLog:
    row = PaymentAuditLog(
        user_id=user_id,
        action=action,
        details_json=json.dumps(details or {}, default=str),
    )
    db.add(row)
    return row


# ---------- QR tokens ----------
def _new_token(db: Session) -> str:
    for _ in range(10):
        candidate = secrets.token_urlsafe(24)
        if db.scalar(select(PaymentQRToken.id).where(PaymentQRToken.token == candidate)) is None:
            return candidate
    raise RuntimeError("Unable to allocate a unique QR token")


def _new_reference(db: Session) -> str:
    for _ in range(10):
        candidate = f"KJP-{utcnow().strftime('%Y%m%d')}-{secrets.token_hex(3).upper()}"
        if db.scalar(select(PaymentTransaction.id).where(PaymentTransaction.reference == candidate)) is None:
            return candidate
    raise RuntimeError("Unable to allocate a unique payment reference")


def active_qr_token(db: Session, user_id: int, now: datetime | None = None) -> PaymentQRToken | None:
    now = now or utcnow()
    return db.scalar(
        select(PaymentQRToken)
        .where(
            PaymentQRToken.user_id == user_id,
            PaymentQRToken.revoked_at.is_(None),
            PaymentQRToken.expires_at > now,
        )
        .order_by(PaymentQRToken.id.desc())
    )


def make_qr_data_url(payload: str) -> str:
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=6, border=2)
    qr.add_data(payload)
    qr.make(fit=True)
    image = qr.make_image(fill_color="black", back_color="white")
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")


def qr_response(
    db: Session, user: User, regenerate: bool = False, origin: str | None = None
) -> dict[str, Any]:
    profile = get_or_create_profile(db, user.id)
    now = utcnow()
    token_row = active_qr_token(db, user.id, now)
    if regenerate or token_row is None:
        if regenerate:
            revoke_qr_tokens(db, user.id, commit=False)
        token_row = PaymentQRToken(
            user_id=user.id,
            token=_new_token(db),
            version=QR_VERSION,
            expires_at=now + _token_ttl(),
            created_at=now,
        )
        db.add(token_row)
        db.flush()
        _audit(db, user.id, "qr_generate" if regenerate else "qr_auto_create", {"token_id": token_row.id})
    db.commit()
    payload = QR_SCHEME + token_row.token
    public_path = PUBLIC_PAY_PATH + token_row.token
    share_url = resolve_app_origin(origin) + public_path
    return {
        "token": token_row.token,
        "version": token_row.version,
        "expires_at": token_row.expires_at,
        "payload": payload,
        "public_path": public_path,
        "share_url": share_url,
        # The QR image encodes the public link so any phone camera / WhatsApp opens
        # the resolution page even when the scanner is logged out.
        "qr_data_url": make_qr_data_url(share_url),
        "is_simulated": True,
        "profile_balance": str(q2(profile.virtual_balance)),
    }


def revoke_qr_tokens(db: Session, user_id: int, commit: bool = True) -> int:
    now = utcnow()
    rows = db.scalars(
        select(PaymentQRToken).where(PaymentQRToken.user_id == user_id, PaymentQRToken.revoked_at.is_(None))
    ).all()
    for row in rows:
        row.revoked_at = now
    _audit(db, user_id, "qr_revoke", {"revoked_count": len(rows)})
    if commit:
        db.commit()
    return len(rows)


def _scan_failure(reason: str, expires_at: datetime | None = None) -> dict[str, Any]:
    result: dict[str, Any] = {"valid": False, "reason": reason, "is_simulated": True}
    if expires_at is not None:
        result["expires_at"] = expires_at
    return result


def _resolve_token(db: Session, token_value: str, viewer_id: int | None = None) -> dict[str, Any]:
    row = db.scalar(select(PaymentQRToken).where(PaymentQRToken.token == token_value))
    if row is None:
        return _scan_failure("unknown_token")
    if row.revoked_at is not None:
        return _scan_failure("revoked", row.expires_at)
    if row.expires_at <= utcnow():
        return _scan_failure("expired", row.expires_at)
    if viewer_id is not None and row.user_id == viewer_id:
        return _scan_failure("self_payment", row.expires_at)
    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        return _scan_failure("unknown_token")
    return {
        "valid": True,
        "receiver": public_user_info(user, find_profile(db, user.id)),
        "qr_token_id": row.id,
        "expires_at": row.expires_at,
        "is_simulated": True,
    }


def scan_qr_payload(
    db: Session, qr_payload: str, viewer_id: int | None = None
) -> dict[str, Any]:
    """Read-only token validation; a scan never moves virtual or real money."""
    token_value = extract_qr_token(qr_payload)
    if token_value is None:
        return _scan_failure("invalid_format")
    return _resolve_token(db, token_value, viewer_id=viewer_id)


def public_qr_resolution(db: Session, token_value: str) -> dict[str, Any]:
    """Logged-out resolution of a shareable /pay/{token} link; never exposes sensitive data."""
    if not TOKEN_PATTERN.fullmatch((token_value or "").strip()):
        return _scan_failure("invalid_format")
    return _resolve_token(db, token_value.strip())


def lookup_user_by_phone(db: Session, phone_number: str, country_code: str = "+91") -> dict[str, Any]:
    """Privacy-safe discovery: only OTP-verified numbers resolve, with masked output."""
    normalized = normalize_phone(phone_number, country_code)
    if normalized is None:
        return {"found": False}
    profile = db.scalar(select(PaymentProfile).where(PaymentProfile.verified_phone == normalized))
    if profile is None:
        # Phone-first users may not have touched the payment subsystem since verifying.
        verified = db.scalar(
            select(UserPhoneNumber.user_id).where(
                UserPhoneNumber.phone_e164 == normalized,
                UserPhoneNumber.is_active.is_(True),
                UserPhoneNumber.is_verified.is_(True),
            )
        )
        if verified is None:
            return {"found": False}
        profile = get_or_create_profile(db, verified)
    user = db.get(User, profile.user_id)
    if user is None or not user.is_active:
        return {"found": False}
    return {"found": True, "user": public_user_info(user, profile)}


# ---------- simulated transfer lifecycle ----------
def _initiate_response(tx: PaymentTransaction, receiver: User) -> dict[str, Any]:
    return {
        "transaction_id": tx.id,
        "reference": tx.reference,
        "receiver": {
            "id": receiver.id,
            "full_name": receiver.name,
            "payment_identity": payment_identity(receiver.id),
        },
        "amount": str(q2(tx.amount)),
        "description": tx.description or "",
        "mode": SIMULATED_MODE,
        "status": tx.status,
        "requires_confirmation": True,
    }


def receipt_out(db: Session, tx: PaymentTransaction) -> dict[str, Any]:
    sender = db.get(User, tx.sender_id)
    receiver = db.get(User, tx.receiver_id)
    return {
        "reference": tx.reference,
        "sender_name": sender.name if sender else "",
        "receiver_name": receiver.name if receiver else "",
        "amount": str(q2(tx.amount)),
        "description": tx.description or "",
        "mode": tx.mode,
        "status": tx.status,
        "timestamp": tx.created_at,
    }


def initiate_payment(db: Session, sender: User, payload: Any) -> dict[str, Any]:
    if payload.receiver_id == sender.id:
        raise HTTPException(status_code=400, detail="You cannot send a simulated payment to yourself")
    receiver = db.get(User, payload.receiver_id)
    if receiver is None or not receiver.is_active:
        raise HTTPException(status_code=404, detail="Receiver not found")

    if payload.idempotency_key:
        existing = db.scalar(
            select(PaymentTransaction).where(PaymentTransaction.idempotency_key == payload.idempotency_key)
        )
        if existing is not None:
            if existing.sender_id != sender.id:
                raise HTTPException(status_code=409, detail="Idempotency key has already been used")
            if (
                existing.receiver_id != payload.receiver_id
                or q2(existing.amount) != q2(payload.amount)
                or (existing.description or "") != ((payload.description or "").strip() or None)
            ):
                raise HTTPException(status_code=409, detail="Idempotency key was reused with different payment details")
            return _initiate_response(existing, receiver)

    if payload.qr_token_id is not None:
        token_row = db.get(PaymentQRToken, payload.qr_token_id)
        if token_row is None or token_row.user_id != receiver.id:
            raise HTTPException(status_code=400, detail="QR token does not belong to the receiver")
        if token_row.revoked_at is not None or token_row.expires_at <= utcnow():
            raise HTTPException(status_code=400, detail="QR token is revoked or expired")

    get_or_create_profile(db, sender.id)
    get_or_create_profile(db, receiver.id)
    tx = PaymentTransaction(
        reference=_new_reference(db),
        sender_id=sender.id,
        receiver_id=receiver.id,
        amount=q2(payload.amount),
        description=(payload.description or "").strip() or None,
        status="pending",
        mode=SIMULATED_MODE,
        idempotency_key=payload.idempotency_key or uuid.uuid4().hex,
        qr_token_id=payload.qr_token_id,
    )
    db.add(tx)
    db.flush()
    _audit(db, sender.id, "payment_initiate", {
        "transaction_id": tx.id, "reference": tx.reference,
        "sender_id": sender.id, "receiver_id": receiver.id,
        "amount": str(q2(tx.amount)), "mode": SIMULATED_MODE,
    })
    db.commit()
    db.refresh(tx)
    return _initiate_response(tx, receiver)


def _transaction_for_update(db: Session, transaction_id: int) -> PaymentTransaction | None:
    stmt = select(PaymentTransaction).where(PaymentTransaction.id == transaction_id)
    if db.bind is not None and db.bind.dialect.name != "sqlite":
        stmt = stmt.with_for_update()
    return db.scalar(stmt)


def _settle_transaction(
    db: Session, tx: PaymentTransaction, actor_id: int
) -> tuple[Decimal, Decimal, list[int]]:
    """Atomically debit sender, credit receiver and write ledger + linked transactions.

    Uses a SAVEPOINT for rollback safety on SQLite and guarded conditional UPDATEs
    (status == 'pending' and balance >= amount) as a serializable double-spend guard.
    """
    amount = q2(tx.amount)
    sender_profile = get_or_create_profile(db, tx.sender_id)
    receiver_profile = get_or_create_profile(db, tx.receiver_id)
    if q2(sender_profile.virtual_balance) < amount:
        raise HTTPException(status_code=400, detail="Insufficient simulated balance")

    try:
        with db.begin_nested():
            guard = db.execute(
                update(PaymentTransaction)
                .where(PaymentTransaction.id == tx.id, PaymentTransaction.status == "pending")
                .values(status="successful")
            )
            if guard.rowcount != 1:
                raise HTTPException(status_code=409, detail="Payment is no longer pending; no duplicate debit was made")

            debit = db.execute(
                update(PaymentProfile)
                .where(PaymentProfile.user_id == tx.sender_id, PaymentProfile.virtual_balance >= amount)
                .values(virtual_balance=PaymentProfile.virtual_balance - amount, updated_at=utcnow())
            )
            if debit.rowcount != 1:
                raise HTTPException(status_code=400, detail="Insufficient simulated balance")
            db.execute(
                update(PaymentProfile)
                .where(PaymentProfile.user_id == tx.receiver_id)
                .values(virtual_balance=PaymentProfile.virtual_balance + amount, updated_at=utcnow())
            )
            db.flush()

            sender_after = q2(db.scalar(select(PaymentProfile.virtual_balance).where(PaymentProfile.user_id == tx.sender_id)))
            receiver_after = q2(db.scalar(select(PaymentProfile.virtual_balance).where(PaymentProfile.user_id == tx.receiver_id)))
            db.add_all([
                PaymentLedgerEntry(
                    payment_transaction_id=tx.id, user_id=tx.sender_id, direction="debit",
                    amount=amount, balance_after=sender_after,
                ),
                PaymentLedgerEntry(
                    payment_transaction_id=tx.id, user_id=tx.receiver_id, direction="credit",
                    amount=amount, balance_after=receiver_after,
                ),
            ])

            note = (tx.description or "QR payment").strip()
            linked_description = f"{SIMULATED_NOTE} {tx.reference}: {note}"[:255]
            sender_tx = Transaction(
                user_id=tx.sender_id, amount=amount, type="expense", category=TRANSFER_CATEGORY,
                date=date.today(), description=linked_description, payment_method="Simulated QR",
                notes=f"Linked to {tx.reference}",
            )
            receiver_tx = Transaction(
                user_id=tx.receiver_id, amount=amount, type="income", category=TRANSFER_CATEGORY,
                date=date.today(), description=linked_description, payment_method="Simulated QR",
                notes=f"Linked to {tx.reference}",
            )
            db.add_all([sender_tx, receiver_tx])
            db.flush()

            linked_ids = [sender_tx.id, receiver_tx.id]
            _audit(db, actor_id, "payment_confirm", {
                "transaction_id": tx.id, "reference": tx.reference,
                "sender_id": tx.sender_id, "receiver_id": tx.receiver_id,
                "amount": str(amount), "mode": SIMULATED_MODE,
                "sender_balance_after": str(sender_after), "receiver_balance_after": str(receiver_after),
                "linked_transaction_ids": linked_ids,
            })
    except HTTPException:
        db.expire_all()
        raise
    return sender_after, receiver_after, linked_ids


def _confirm_response(
    db: Session, tx: PaymentTransaction, sender_after: Decimal,
    receiver_after: Decimal, linked_ids: list[int],
) -> dict[str, Any]:
    return {
        "transaction_id": tx.id,
        "reference": tx.reference,
        "status": tx.status,
        "mode": tx.mode,
        "amount": str(q2(tx.amount)),
        "sender_balance_after": str(sender_after),
        "receiver_balance_after": str(receiver_after),
        "linked_transaction_ids": linked_ids,
        "receipt": receipt_out(db, tx),
    }


def confirm_payment(db: Session, sender: User, payload: Any) -> dict[str, Any]:
    tx = _transaction_for_update(db, payload.transaction_id)
    if tx is None:
        raise HTTPException(status_code=404, detail="Payment transaction not found")
    if tx.sender_id != sender.id:
        raise HTTPException(status_code=403, detail="Only the sender can confirm this payment")
    if payload.idempotency_key:
        other = db.scalar(
            select(PaymentTransaction).where(
                PaymentTransaction.idempotency_key == payload.idempotency_key,
                PaymentTransaction.id != tx.id,
            )
        )
        if other is not None:
            raise HTTPException(status_code=409, detail="Idempotency key has already been used")
    if tx.status != "pending":
        raise HTTPException(status_code=409, detail="This payment was already confirmed or is no longer pending")
    sender_after, receiver_after, linked_ids = _settle_transaction(db, tx, sender.id)
    db.commit()
    db.refresh(tx)
    return _confirm_response(db, tx, sender_after, receiver_after, linked_ids)


def history_out(
    db: Session, user: User, status_filter: str | None = None, direction: str | None = None
) -> dict[str, Any]:
    stmt = select(PaymentTransaction).where(
        or_(PaymentTransaction.sender_id == user.id, PaymentTransaction.receiver_id == user.id)
    )
    if direction == "sent":
        stmt = stmt.where(PaymentTransaction.sender_id == user.id)
    elif direction == "received":
        stmt = stmt.where(PaymentTransaction.receiver_id == user.id)
    if status_filter in ("pending", "successful", "failed", "cancelled"):
        stmt = stmt.where(PaymentTransaction.status == status_filter)
    rows = db.scalars(stmt.order_by(PaymentTransaction.created_at.desc(), PaymentTransaction.id.desc())).all()
    party_ids = {pid for tx in rows for pid in (tx.sender_id, tx.receiver_id)}
    names = {
        u.id: u.name
        for u in db.scalars(select(User).where(User.id.in_(party_ids))).all()
    } if party_ids else {}
    items = [
        {
            "id": tx.id,
            "reference": tx.reference,
            "direction": "sent" if tx.sender_id == user.id else "received",
            "counterparty_name": names.get(tx.receiver_id if tx.sender_id == user.id else tx.sender_id, ""),
            "amount": str(q2(tx.amount)),
            "description": tx.description or "",
            "status": tx.status,
            "mode": tx.mode,
            "created_at": tx.created_at,
        }
        for tx in rows
    ]
    return {"items": items, "total": len(items)}


def get_receipt(db: Session, user: User, transaction_id: int) -> dict[str, Any]:
    tx = db.get(PaymentTransaction, transaction_id)
    if tx is None or user.id not in (tx.sender_id, tx.receiver_id):
        raise HTTPException(status_code=404, detail="Payment transaction not found")
    return receipt_out(db, tx)


def requests_out(db: Session, user: User, status_filter: str | None = None) -> dict[str, Any]:
    """List payment requests the user sent or received (user-isolated)."""
    stmt = select(PaymentRequest).where(
        or_(PaymentRequest.requester_id == user.id, PaymentRequest.receiver_id == user.id)
    )
    if status_filter in ("pending", "accepted", "declined", "cancelled"):
        stmt = stmt.where(PaymentRequest.status == status_filter)
    rows = db.scalars(stmt.order_by(PaymentRequest.created_at.desc(), PaymentRequest.id.desc())).all()
    party_ids = {pid for pr in rows for pid in (pr.requester_id, pr.receiver_id)}
    names = {
        u.id: u.name
        for u in db.scalars(select(User).where(User.id.in_(party_ids))).all()
    } if party_ids else {}
    return {
        "items": [
            {
                "id": pr.id,
                "direction": "incoming" if pr.receiver_id == user.id else "outgoing",
                "counterparty_name": names.get(
                    pr.requester_id if pr.receiver_id == user.id else pr.receiver_id, ""
                ),
                "amount": str(q2(pr.amount)),
                "description": pr.description or "",
                "status": pr.status,
                "mode": SIMULATED_MODE,
                "requester_id": pr.requester_id,
                "receiver_id": pr.receiver_id,
                "created_at": pr.created_at,
                "responded_at": pr.responded_at,
            }
            for pr in rows
        ],
        "total": len(rows),
    }


def create_payment_request(db: Session, requester: User, payload: Any) -> dict[str, Any]:
    if payload.receiver_id is not None:
        receiver = db.get(User, payload.receiver_id)
    elif payload.phone_number:
        found = lookup_user_by_phone(db, payload.phone_number)
        receiver = db.get(User, found["user"]["id"]) if found["found"] else None
    else:
        raise HTTPException(status_code=400, detail="Provide receiver_id or phone_number")
    if receiver is None or not receiver.is_active:
        raise HTTPException(status_code=404, detail="Verified payment recipient not found")
    if receiver.id == requester.id:
        raise HTTPException(status_code=400, detail="You cannot request money from yourself")

    get_or_create_profile(db, requester.id)
    get_or_create_profile(db, receiver.id)
    pr = PaymentRequest(
        requester_id=requester.id,
        receiver_id=receiver.id,
        amount=q2(payload.amount),
        description=(payload.description or "").strip() or None,
        status="pending",
    )
    db.add(pr)
    db.flush()
    _audit(db, requester.id, "payment_request_create", {
        "request_id": pr.id, "requester_id": requester.id,
        "receiver_id": receiver.id, "amount": str(q2(pr.amount)),
    })
    db.commit()
    db.refresh(pr)
    return {
        "id": pr.id,
        "status": pr.status,
        "amount": str(q2(pr.amount)),
        "description": pr.description,
        "requester_id": pr.requester_id,
        "receiver_id": pr.receiver_id,
        "created_at": pr.created_at,
    }


def accept_payment_request(db: Session, receiver: User, request_id: int) -> dict[str, Any]:
    pr = db.get(PaymentRequest, request_id)
    if pr is None:
        raise HTTPException(status_code=404, detail="Payment request not found")
    if pr.receiver_id != receiver.id:
        raise HTTPException(status_code=403, detail="Only the requested receiver can accept this payment request")
    if pr.status != "pending":
        raise HTTPException(status_code=409, detail="This payment request has already been responded to")
    sender = db.get(User, pr.requester_id)
    if sender is None or not sender.is_active:
        raise HTTPException(status_code=404, detail="Requester not found")

    sender_profile = get_or_create_profile(db, sender.id)
    if q2(sender_profile.virtual_balance) < q2(pr.amount):
        raise HTTPException(status_code=400, detail="Insufficient simulated balance")

    try:
        with db.begin_nested():
            # Conditional status guard prevents concurrent double acceptance / double debit.
            guard = db.execute(
                update(PaymentRequest)
                .where(
                    PaymentRequest.id == pr.id,
                    PaymentRequest.receiver_id == receiver.id,
                    PaymentRequest.status == "pending",
                )
                .values(status="accepted", responded_at=utcnow())
            )
            if guard.rowcount != 1:
                raise HTTPException(status_code=409, detail="This payment request has already been responded to")
            tx = PaymentTransaction(
                reference=_new_reference(db),
                sender_id=pr.requester_id,
                receiver_id=pr.receiver_id,
                amount=q2(pr.amount),
                description=pr.description,
                status="pending",
                mode=SIMULATED_MODE,
                idempotency_key=f"request-{pr.id}-{uuid.uuid4().hex[:16]}",
            )
            db.add(tx)
            db.flush()
            sender_after, receiver_after, linked_ids = _settle_transaction(db, tx, receiver.id)
            _audit(db, receiver.id, "payment_request_accept", {
                "request_id": pr.id, "transaction_id": tx.id, "reference": tx.reference,
            })
    except HTTPException:
        db.expire_all()
        raise
    db.commit()
    db.refresh(tx)
    return _confirm_response(db, tx, sender_after, receiver_after, linked_ids)


# ---------- live provider webhook (disabled by default — no fake integration) ----------
def live_provider_enabled() -> bool:
    return os.getenv("LIVE_PAYMENT_PROVIDER_ENABLED", "").strip().lower() in ("1", "true", "yes", "on")


REDACTED_KEYS = re.compile(
    r"(password|secret|token|authorization|api[_-]?key|phone|email|card|upi|account[_-]?number)", re.I
)


def _redact_event_payload(value: Any, depth: int = 0) -> Any:
    if depth > 4:
        return "[truncated]"
    if isinstance(value, dict):
        return {
            str(k)[:60]: ("[redacted]" if REDACTED_KEYS.search(str(k)) else _redact_event_payload(v, depth + 1))
            for k, v in list(value.items())[:40]
        }
    if isinstance(value, list):
        return [_redact_event_payload(item, depth + 1) for item in value[:20]]
    if isinstance(value, str):
        return value[:300]
    return value


def verify_provider_signature(
    raw_body: bytes,
    signature: str | None,
    timestamp: str | None = None,
    *,
    now: float | None = None,
) -> bool:
    secret = os.getenv("LIVE_PAYMENT_PROVIDER_SECRET", "").strip()
    if len(secret) < 32 or not signature or len(signature) > 128:
        return False
    signed_body = raw_body
    if timestamp is not None:
        try:
            ts = int(timestamp)
        except (TypeError, ValueError):
            return False
        import time

        if abs((now if now is not None else time.time()) - ts) > 300:
            return False
        signed_body = f"{ts}.".encode("ascii") + raw_body
    expected = hmac.new(secret.encode("utf-8"), signed_body, hashlib.sha256).hexdigest()
    provided = signature.strip().removeprefix("sha256=")
    return hmac.compare_digest(expected, provided)


def log_provider_event(
    db: Session, provider: str, event_id: str, payload: dict[str, Any],
    signature_valid: bool, event_status: str,
) -> PaymentProviderEvent:
    existing = db.scalar(select(PaymentProviderEvent).where(PaymentProviderEvent.event_id == event_id))
    if existing is not None:
        return existing
    row = PaymentProviderEvent(
        provider=provider,
        event_id=event_id,
        payload_json=json.dumps(_redact_event_payload(payload), default=str)[:4000],
        signature_valid=signature_valid,
        status=event_status,
    )
    db.add(row)
    db.commit()
    return row


# ---------- cleanup / demo reset ----------
def purge_user_payment_data(db: Session, user_ids: list[int]) -> None:
    """Remove QR payment records and linked transfer transactions for the given users."""
    if not user_ids:
        return
    tx_ids = select(PaymentTransaction.id).where(
        or_(PaymentTransaction.sender_id.in_(user_ids), PaymentTransaction.receiver_id.in_(user_ids))
    )
    db.query(PaymentLedgerEntry).filter(
        or_(
            PaymentLedgerEntry.user_id.in_(user_ids),
            PaymentLedgerEntry.payment_transaction_id.in_(tx_ids),
        )
    ).delete(synchronize_session="fetch")
    db.query(PaymentAuditLog).filter(PaymentAuditLog.user_id.in_(user_ids)).delete(synchronize_session="fetch")
    db.query(PaymentRequest).filter(
        or_(PaymentRequest.requester_id.in_(user_ids), PaymentRequest.receiver_id.in_(user_ids))
    ).delete(synchronize_session="fetch")
    db.query(PaymentTransaction).filter(
        or_(PaymentTransaction.sender_id.in_(user_ids), PaymentTransaction.receiver_id.in_(user_ids))
    ).delete(synchronize_session="fetch")
    db.query(PaymentQRToken).filter(PaymentQRToken.user_id.in_(user_ids)).delete(synchronize_session="fetch")
    db.query(PaymentProfile).filter(PaymentProfile.user_id.in_(user_ids)).delete(synchronize_session="fetch")
    db.query(Transaction).filter(
        Transaction.user_id.in_(user_ids), Transaction.description.like(f"{SIMULATED_NOTE}%")
    ).delete(synchronize_session="fetch")
    db.commit()
