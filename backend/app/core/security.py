from datetime import datetime, timedelta, timezone
import hashlib
import uuid

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database import get_db
from app.models.entities import User, UserSession, utcnow

bearer_scheme = HTTPBearer(auto_error=False)

TOKEN_TYPE = "access"
JWT_ISSUER = "kanjoos-pocket-ai"
JWT_AUDIENCE = "kanjoos-pocket-ai-client"
COMMON_PASSWORDS = frozenset({
    "password", "password123", "password1234", "1234567890", "qwertyuiop",
    "admin12345", "welcome123", "letmein123", "iloveyou123", "student123",
})


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("utf-8")


def verify_password(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), hashed.encode("utf-8"))
    except (ValueError, TypeError):
        return False


def validate_password_strength(password: str) -> str:
    """Enforce minimum entropy on self-service credentials (demo credentials are managed server-side)."""
    if len(password) < 10 or len(password) > 128:
        raise ValueError("Password must be 10-128 characters long")
    if password.strip().lower() in COMMON_PASSWORDS:
        raise ValueError("This password is too common; choose a unique passphrase")
    if not (any(c.islower() for c in password) and any(c.isupper() for c in password) and any(c.isdigit() for c in password)):
        raise ValueError("Password must include uppercase, lowercase and a number")
    return password


def client_tag(request: Request | None) -> str | None:
    """Salted hash of user-agent + peer address; never stores raw IP or UA in the database."""
    if request is None:
        return None
    ua = (request.headers.get("user-agent") or "")[:128]
    host = request.client.host if request.client else ""
    material = f"{get_settings().auth_secret}|{host}|{ua}".encode("utf-8")
    return hashlib.sha256(material).hexdigest()[:32]


def create_access_token(
    user_id: int,
    *,
    jti: str | None = None,
    session_version: int = 1,
    client_tag_value: str | None = None,
) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "typ": TOKEN_TYPE,
        "iss": JWT_ISSUER,
        "aud": JWT_AUDIENCE,
        "jti": jti or uuid.uuid4().hex,
        "sv": session_version,
        "ct": client_tag_value,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.access_token_expire_minutes)).timestamp()),
    }
    return jwt.encode(payload, settings.auth_secret, algorithm="HS256")


def issue_session(db: Session, user: User, request: Request | None = None) -> str:
    """Create a persisted, revocable session and return its signed bearer token."""
    settings = get_settings()
    now = utcnow()
    jti = uuid.uuid4().hex
    expires_at = now + timedelta(minutes=settings.access_token_expire_minutes)
    tag = client_tag(request)
    db.add(
        UserSession(
            user_id=user.id,
            jti=jti,
            session_version=user.session_version,
            created_at=now,
            expires_at=expires_at,
            last_seen_at=now,
            client_tag=tag,
        )
    )
    db.commit()
    return create_access_token(
        user.id, jti=jti, session_version=user.session_version, client_tag_value=tag
    )


def revoke_session(db: Session, jti: str, user_id: int | None = None) -> bool:
    stmt = select(UserSession).where(UserSession.jti == jti)
    if user_id is not None:
        stmt = stmt.where(UserSession.user_id == user_id)
    row = db.scalar(stmt)
    if row is None or row.revoked_at is not None:
        return False
    row.revoked_at = utcnow()
    db.commit()
    return True


def revoke_all_sessions(db: Session, user_id: int) -> int:
    rows = db.scalars(
        select(UserSession).where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
    ).all()
    now = utcnow()
    for row in rows:
        row.revoked_at = now
    if rows:
        db.commit()
    return len(rows)


def decode_token_payload(token: str) -> dict:
    try:
        payload = jwt.decode(
            token,
            get_settings().auth_secret,
            algorithms=["HS256"],
            audience=JWT_AUDIENCE,
            issuer=JWT_ISSUER,
        )
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session token")
    if payload.get("typ") != TOKEN_TYPE or not payload.get("jti") or not payload.get("sub"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session token")
    try:
        payload["uid"] = int(payload["sub"])
    except (TypeError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session token")
    return payload


def decode_access_token(token: str) -> int:
    return int(decode_token_payload(token)["uid"])


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or not credentials.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    payload = decode_token_payload(credentials.credentials)
    uid = int(payload["uid"])
    session = db.scalar(select(UserSession).where(UserSession.jti == payload["jti"], UserSession.user_id == uid))
    if session is None or session.revoked_at is not None or session.expires_at <= utcnow():
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session has been revoked or expired")
    user = db.get(User, uid)
    if user is None or not user.is_active or int(payload.get("sv", -1)) != user.session_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session is no longer valid")
    request.state.user_id = uid
    request.state.session_jti = payload["jti"]
    return user
