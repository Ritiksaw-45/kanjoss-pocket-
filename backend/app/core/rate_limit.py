"""In-memory sliding-window rate limiter (swap for Redis in multi-worker production)."""

import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request, status

from app.core.config import get_settings

_lock = threading.Lock()
_hits: dict[str, deque[float]] = defaultdict(deque)


def rate_limit(limit: int | None = None) -> None:
    """FastAPI dependency factory: raises 429 when the caller exceeds the window."""
    max_requests = limit or get_settings().rate_limit_per_minute

    def _check(request: Request) -> None:
        client = request.client.host if request.client else "unknown"
        user_part = str(getattr(request.state, "user_id", "anon"))
        key = f"{client}:{user_part}:{request.url.path.split('/')[2] if len(request.url.path.split('/')) > 2 else 'api'}"
        now = time.monotonic()
        with _lock:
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
