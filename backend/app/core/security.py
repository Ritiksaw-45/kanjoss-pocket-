from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets
import uuid

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database import get_db
from app.models.entities import User, UserSession, utcnow

bearer_scheme = HTTPBearer(auto_error=False)

TOKEN_TYPE = "access"
REFRESH_TYPE = "refresh"
JWT_ISSUER = "kanjoos-pocket-ai"
JWT_AUDIENCE = "kanjoos-pocket-ai-client"
COMMON_PASSWORDS = frozenset({
    "password", "password123", "password1234", "1234567890", "qwertyuiop",
    "admin12345", "welcome123", "letmein123", "iloveyou123", "student123",
})

COOKIE_SESSION = "kanjoos_session"
COOKIE_REFRESH = "kanjoos_refresh"
COOKIE_CSRF = "kanjoos_csrf"

SCOPE_FULL = "full"
SCOPE_RECOVERY = "recovery_restricted"

STEP_UP_REQUIRED_DETAIL = {
    "code": "step_up_required",
    "message": "Additional verification is required before you can perform this action.",
}

# Paths a recovery-restricted session is allowed to call for step-up or sign-out.
_RESTRICTED_EXEMPT_PATHS = frozenset({
    "/api/auth/recovery/step-up",
    "/api/auth/recovery/step-up/verify",
    "/api/auth/logout",
    "/api/auth/refresh",
    "/api/auth/me",
    "/api/auth/security/overview",
    "/api/auth/sessions",
})


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("utf-8")


def verify_password(password: str, hashed: str | None) -> bool:
    if not hashed:
        return False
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
    """Salted hash of the user-agent only; avoids raw IP/UA storage and survives mobile network changes."""
    if request is None:
        return None
    ua = (request.headers.get("user-agent") or "")[:128]
    material = f"{get_settings().auth_secret}|ua|{ua}".encode("utf-8")
    return hashlib.sha256(material).hexdigest()[:32]


def risk_ip_tag(request: Request | None) -> str | None:
    """Salted hash of peer IP for rate-limited abuse signals; never stores raw IP."""
    if request is None or request.client is None:
        return None
    material = f"{get_settings().auth_secret}|ip|{request.client.host}".encode("utf-8")
    return hashlib.sha256(material).hexdigest()[:24]


def generate_csrf_token() -> str:
    return secrets.token_urlsafe(32)


def create_access_token(
    user_id: int,
    *,
    jti: str | None = None,
    session_version: int = 1,
    client_tag_value: str | None = None,
    scope: str = SCOPE_FULL,
    minutes: int | None = None,
) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    ttl = minutes if minutes is not None else settings.access_token_expire_minutes
    payload = {
        "sub": str(user_id),
        "typ": TOKEN_TYPE,
        "scope": scope,
        "iss": JWT_ISSUER,
        "aud": JWT_AUDIENCE,
        "jti": jti or uuid.uuid4().hex,
        "sv": session_version,
        "ct": client_tag_value,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=ttl)).timestamp()),
    }
    return jwt.encode(payload, settings.auth_secret, algorithm="HS256")


def create_refresh_token(
    user_id: int,
    *,
    jti: str,
    session_version: int,
    scope: str = SCOPE_FULL,
    client_tag_value: str | None = None,
    session_jti: str | None = None,
) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "typ": REFRESH_TYPE,
        "scope": scope,
        "iss": JWT_ISSUER,
        "aud": JWT_AUDIENCE,
        "jti": jti,
        "sid": session_jti or jti,
        "sv": session_version,
        "ct": client_tag_value,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=settings.refresh_token_expire_days)).timestamp()),
    }
    return jwt.encode(payload, settings.auth_secret, algorithm="HS256")


@dataclass
class IssuedAuth:
    access_token: str
    refresh_token: str
    csrf_token: str
    session_jti: str
    scope: str


def issue_session(
    db: Session,
    user: User,
    request: Request | None = None,
    *,
    scope: str = SCOPE_FULL,
    with_cookies: bool = False,
    response: Response | None = None,
) -> str | IssuedAuth:
    """Create a persisted, revocable session. Legacy callers get a bearer token string."""
    settings = get_settings()
    now = utcnow()
    jti = uuid.uuid4().hex
    tag = client_tag(request)
    if scope == SCOPE_RECOVERY:
        access_minutes = min(settings.cookie_access_minutes, settings.recovery_session_expire_minutes)
        session_expires = now + timedelta(minutes=settings.recovery_session_expire_minutes)
    else:
        access_minutes = settings.access_token_expire_minutes if not with_cookies else settings.cookie_access_minutes
        session_expires = now + timedelta(days=settings.refresh_token_expire_days)
    refresh_jti = uuid.uuid4().hex if with_cookies else None
    db.add(
        UserSession(
            user_id=user.id,
            jti=jti,
            session_version=user.session_version,
            created_at=now,
            expires_at=session_expires,
            last_seen_at=now,
            client_tag=tag,
            scope=scope,
            refresh_jti=refresh_jti,
            access_expires_at=now + timedelta(minutes=access_minutes),
        )
    )
    db.commit()
    access_token = create_access_token(
        user.id, jti=jti, session_version=user.session_version,
        client_tag_value=tag, scope=scope, minutes=access_minutes,
    )
    if not with_cookies:
        return access_token
    refresh_token = create_refresh_token(
        user.id, jti=refresh_jti, session_version=user.session_version,
        scope=scope, client_tag_value=tag, session_jti=jti,
    )
    csrf_token = generate_csrf_token()
    if response is not None:
        set_auth_cookies(response, access_token=access_token, refresh_token=refresh_token, csrf_token=csrf_token)
    return IssuedAuth(
        access_token=access_token,
        refresh_token=refresh_token,
        csrf_token=csrf_token,
        session_jti=jti,
        scope=scope,
    )


def _cookie_kwargs(max_age: int) -> dict:
    settings = get_settings()
    kwargs = {
        "secure": settings.cookie_secure or settings.is_production,
        "httponly": True,
        "samesite": "strict",
        "max_age": max_age,
        "path": "/",
    }
    if settings.cookie_domain.strip():
        kwargs["domain"] = settings.cookie_domain.strip()
    return kwargs


def set_auth_cookies(response: Response, *, access_token: str, refresh_token: str, csrf_token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        COOKIE_SESSION, access_token,
        **{**_cookie_kwargs(settings.cookie_access_minutes * 60), "samesite": "lax", "httponly": True},
    )
    refresh_kwargs = _cookie_kwargs(settings.refresh_token_expire_days * 86400)
    response.set_cookie(COOKIE_REFRESH, refresh_token, **{**refresh_kwargs, "path": "/api/auth"})
    response.set_cookie(COOKIE_CSRF, csrf_token, **{**refresh_kwargs, "httponly": False})


def clear_auth_cookies(response: Response) -> None:
    for name, path in ((COOKIE_SESSION, "/"), (COOKIE_REFRESH, "/api/auth"), (COOKIE_CSRF, "/")):
        response.delete_cookie(name, path=path, samesite="strict")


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


def revoke_all_sessions(db: Session, user_id: int, except_jti: str | None = None) -> int:
    stmt = select(UserSession).where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
    if except_jti:
        stmt = stmt.where(UserSession.jti != except_jti)
    rows = db.scalars(stmt).all()
    now = utcnow()
    for row in rows:
        row.revoked_at = now
    if rows:
        db.commit()
    return len(rows)


def decode_token_payload(token: str, *, expected_type: str = TOKEN_TYPE) -> dict:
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
    if payload.get("typ") != expected_type or not payload.get("jti") or not payload.get("sub"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session token")
    try:
        payload["uid"] = int(payload["sub"])
    except (TypeError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session token")
    return payload


def decode_access_token(token: str) -> int:
    return int(decode_token_payload(token)["uid"])


def resolve_session(request: Request, db: Session) -> tuple[User, UserSession, dict] | None:
    """Resolve a verified bearer or HttpOnly-cookie session; sets request.state security context."""
    auth = request.headers.get("authorization", "")
    via_cookie = not auth.lower().startswith("bearer ")
    if via_cookie:
        token = request.cookies.get(COOKIE_SESSION)
    else:
        token = auth[7:].strip()
    if not token:
        return None
    payload = decode_token_payload(token)
    uid = int(payload["uid"])
    session = db.scalar(select(UserSession).where(UserSession.jti == payload["jti"], UserSession.user_id == uid))
    if session is None or session.revoked_at is not None or session.expires_at <= utcnow():
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session has been revoked or expired")
    if via_cookie:
        if session.access_expires_at is not None and session.access_expires_at <= utcnow():
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session has expired")
        if payload.get("ct") and session.client_tag and not hmac.compare_digest(str(payload["ct"]), session.client_tag):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session is no longer valid")
    scope = payload.get("scope", session.scope)
    if scope not in (SCOPE_FULL, SCOPE_RECOVERY) or scope != session.scope:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session is no longer valid")
    user = db.get(User, uid)
    if user is None or not user.is_active or int(payload.get("sv", -1)) != user.session_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session is no longer valid")
    session.last_seen_at = utcnow()
    db.commit()
    request.state.user_id = uid
    request.state.session_jti = payload["jti"]
    request.state.session_scope = scope
    request.state.auth_via_cookie = via_cookie
    return user, session, payload


def get_current_user(
    request: Request,
    db: Session = Depends(get_db),
    _credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> User:
    resolved = resolve_session(request, db)
    if resolved is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    return resolved[0]


def require_full_session(request: Request, db: Session = Depends(get_db)) -> User:
    resolved = resolve_session(request, db)
    if resolved is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    if resolved[1].scope != SCOPE_FULL:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=STEP_UP_REQUIRED_DETAIL)
    return resolved[0]


def enforce_csrf_and_scope(request: Request, db: Session = Depends(get_db)) -> None:
    """Global guard for mutating /api calls: double-submit CSRF for cookies + recovery scope ceiling."""
    path = request.url.path
    if not path.startswith("/api") or request.method not in ("POST", "PATCH", "PUT", "DELETE"):
        return
    bearer = request.headers.get("authorization", "")
    has_cookie = bool(request.cookies.get(COOKIE_SESSION) or request.cookies.get(COOKIE_REFRESH))
    if has_cookie and not bearer.lower().startswith("bearer "):
        csrf_cookie = request.cookies.get(COOKIE_CSRF, "")
        csrf_header = request.headers.get("x-csrf-token", "")
        if not csrf_cookie or not csrf_header or not hmac.compare_digest(csrf_cookie, csrf_header):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid or missing CSRF token")
    if path in _RESTRICTED_EXEMPT_PATHS:
        return
    try:
        resolved = resolve_session(request, db)
    except HTTPException:
        # A stale/revoked cookie must not prevent re-authentication on public endpoints;
        # protected endpoints still reject it through get_current_user.
        resolved = None
    if resolved is not None and resolved[1].scope != SCOPE_FULL:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=STEP_UP_REQUIRED_DETAIL)


def rotate_refresh_session(
    db: Session, refresh_token: str, request: Request, response: Response
) -> tuple[User, IssuedAuth] | None:
    """Rotate a refresh token on the same session; revoke all sessions on reuse detection."""
    payload = decode_token_payload(refresh_token, expected_type=REFRESH_TYPE)
    uid = int(payload["uid"])
    session = db.scalar(
        select(UserSession).where(UserSession.jti == payload.get("sid", payload["jti"]), UserSession.user_id == uid)
    )
    if session is None:
        return None
    # A presented refresh jti that no longer matches the session's current jti means
    # an already-rotated token was replayed: revoke every session for this account.
    if session.refresh_jti != payload["jti"]:
        revoked = revoke_all_sessions(db, uid)
        from app.services.phone_auth.audit import record_auth_event, create_security_alert
        record_auth_event(db, uid, "refresh_token_reuse", outcome="denied", client_tag=client_tag(request),
                          details={"revoked_sessions": revoked})
        create_security_alert(db, uid, "refresh_token_reuse", "high",
                              "Suspicious session activity detected; all sessions were signed out.")
        return None
    now = utcnow()
    if session.revoked_at is not None or session.expires_at <= now:
        return None
    user = db.get(User, uid)
    if user is None or not user.is_active or int(payload.get("sv", -1)) != user.session_version:
        return None
    new_refresh_jti = uuid.uuid4().hex
    session.refresh_jti = new_refresh_jti
    session.refresh_used_at = now
    session.last_seen_at = now
    session.access_expires_at = now + timedelta(minutes=get_settings().cookie_access_minutes)
    db.commit()
    tag = session.client_tag
    access_token = create_access_token(
        uid, jti=session.jti, session_version=user.session_version,
        client_tag_value=tag, scope=session.scope, minutes=get_settings().cookie_access_minutes,
    )
    refresh_token_new = create_refresh_token(
        uid, jti=new_refresh_jti, session_version=user.session_version,
        scope=session.scope, client_tag_value=tag, session_jti=session.jti,
    )
    csrf_token = generate_csrf_token()
    set_auth_cookies(response, access_token=access_token, refresh_token=refresh_token_new, csrf_token=csrf_token)
    return user, IssuedAuth(
        access_token=access_token,
        refresh_token=refresh_token_new,
        csrf_token=csrf_token,
        session_jti=session.jti,
        scope=session.scope,
    )
