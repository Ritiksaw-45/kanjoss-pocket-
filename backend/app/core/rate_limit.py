"""In-memory sliding-window rate limiter (swap for Redis in multi-worker production)."""

import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request, status

from app.core.config import get_settings

_lock = threading.Lock()
_hits: dict[str, deque[float]] = defaultdict(deque)
_MAX_TRACKED_KEYS = 20000


def _caller_key(request: Request) -> str:
    """Prefer verified token subject so limits follow the user, not just the IP."""
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        try:
            from app.core.security import decode_token_payload

            payload = decode_token_payload(auth[7:].strip())
            return f"u{int(payload['uid'])}"
        except Exception:  # noqa: BLE001 - invalid tokens fall back to IP bucket
            pass
    client = request.client.host if request.client else "unknown"
    return f"ip:{client}"


def rate_limit(limit: int | None = None) -> None:
    """FastAPI dependency factory: raises 429 when the caller exceeds the window."""
    max_requests = limit or get_settings().rate_limit_per_minute

    def _check(request: Request) -> None:
        caller = _caller_key(request)
        bucket_name = request.url.path.split("/")[2] if len(request.url.path.split("/")) > 2 else "api"
        key = f"{caller}:{bucket_name}:{max_requests}"
        now = time.monotonic()
        with _lock:
            if len(_hits) > _MAX_TRACKED_KEYS:
                for old_key in [k for k, q in _hits.items() if not q or now - q[-1] > 60.0]:
                    _hits.pop(old_key, None)
            bucket = _hits[key]
            while bucket and now - bucket[0] > 60.0:
                bucket.popleft()
            if len(bucket) >= max_requests:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many requests. Please wait a minute and try again.",
                    headers={"Retry-After": "60"},
                )
            bucket.append(now)

    return _check


def ai_rate_limit(request: Request) -> None:
    rate_limit(get_settings().ai_rate_limit_per_minute)(request)


def auth_rate_limit() -> None:
    return rate_limit(get_settings().auth_rate_limit_per_minute)
