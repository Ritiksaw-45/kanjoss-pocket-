"""Shared Sarvam AI SDK transport.

Uses the official `sarvamai` SDK (see docs.sarvam.ai/api/developer-tools/build-with-ai.md).
Auth: `api-subscription-key` header set by the SDK from SARVAM_API_KEY.
No key is ever sent to the browser.
"""

import time
from typing import Any

import httpx
from pydantic import ValidationError
from sarvamai import SarvamAI
from sarvamai.core.api_error import ApiError

from app.core.config import get_settings

SARVAM_BASE = "https://api.sarvam.ai"
RETRYABLE_STATUSES = frozenset({429, 500, 502, 503})
RETRYABLE_CODES = frozenset({"rate_limit", "service_unavailable", "timeout", "network_error"})


class SarvamError(Exception):
    def __init__(self, code: str, message: str, status_code: int = 502, request_id: str | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.request_id = request_id

    def to_dict(self) -> dict[str, Any]:
        return {"code": self.code, "message": self.message, "status_code": self.status_code, "request_id": self.request_id}


def _client(timeout: float | None = None) -> SarvamAI:
    settings = get_settings()
    if not settings.sarvam_configured:
        raise SarvamError(
            "missing_configuration",
            "SARVAM_API_KEY is not configured on the server. Set it in .env to enable Sarvam AI.",
            503,
        )
    return SarvamAI(
        api_subscription_key=settings.sarvam_api_key.strip(),
        timeout=timeout or settings.sarvam_timeout_seconds,
    )


def _close_client(client: SarvamAI) -> None:
    """Release the underlying httpx.Client; SDK creates one per instance."""
    try:
        wrapper = getattr(client, "_client_wrapper", None)
        http = getattr(wrapper, "httpx_client", None)
        inner = getattr(http, "httpx_client", None)
        if inner is not None and hasattr(inner, "close"):
            inner.close()
    except Exception:  # noqa: BLE001 - cleanup must never mask an API result
        pass


def _as_dict(value: Any) -> Any:
    if hasattr(value, "model_dump"):
        return value.model_dump()
    if isinstance(value, dict):
        return value
    return value


def _map_api_error(exc: ApiError) -> SarvamError:
    """Branch on HTTP status before parsing the body; see Sarvam errors & troubleshooting."""
    status = getattr(exc, "status_code", 502) or 502
    body = getattr(exc, "body", None)
    if isinstance(body, str):
        body = {"message": body}
    body = body if isinstance(body, dict) else {}
    error_obj = body.get("error") if isinstance(body.get("error"), dict) else body
    request_id = error_obj.get("request_id")
    msg = error_obj.get("message")
    code = error_obj.get("code")

    if status in (401, 403):
        return SarvamError("invalid_api_key", "Sarvam API key is invalid or missing.", 502, request_id)
    if status == 402:
        return SarvamError("insufficient_quota", "Sarvam API credit balance is empty.", 502, request_id)
    if status == 429:
        return SarvamError("rate_limit", "Sarvam API rate limit reached. Please retry shortly.", 429, request_id)
    if status in (500, 502, 503):
        return SarvamError("service_unavailable", "Sarvam model is temporarily overloaded.", 502, request_id)
    if status in (400, 404, 413, 422):
        return SarvamError(
            "model_not_found" if status == 404 else "invalid_request",
            msg or f"Sarvam API rejected the request (HTTP {status}).",
            502,
            request_id,
        )
    return SarvamError(
        code or "api_error",
        msg or f"Sarvam API returned HTTP {status}.",
        502,
        request_id,
    )


def _once(path: str, payload: dict[str, Any], timeout: float | None) -> dict[str, Any]:
    settings = get_settings()
    opts = {
        "max_retries": 0,  # controlled retry lives here so 402/403/422 are never retried
        "timeout_in_seconds": timeout or settings.sarvam_timeout_seconds,
    }
    client = _client(timeout)
    try:
        if path == "/translate":
            res = client.text.translate(**payload, request_options=opts)
            return {
                "translated_text": res.translated_text,
                "source_language_code": res.source_language_code,
                "request_id": getattr(res, "request_id", None),
            }
        if path == "/v2/systemone":
            res = client.decisions.create(**payload, request_options=opts)
            return {
                "model": res.model,
                "answers": {k: _as_dict(v) for k, v in (res.answers or {}).items()},
                "usage": _as_dict(res.usage),
            }
        if path == "/v2/chat/completions":
            chat_payload = dict(payload)
            # Thinking traces count toward max_tokens and can leave choices[0].message.content
            # empty (finish_reason="length"). Disable reasoning on models that support "none".
            if chat_payload.get("model") in {
                "sarvam-105b", "sarvam-105b-conversations",
                "deepseekv4.1-flash-1017", "deepseekv4.1-flash-1017-interactive",
                "deepseekv4.1-flash-1214", "deepseekv4-pro", "qwen38-27b",
            }:
                chat_payload.setdefault("reasoning_effort", "none")
            res = client.chat.completions_v2(**chat_payload, request_options=opts)
            body = _as_dict(res)
            if not isinstance(body, dict) or not body:
                raise SarvamError("empty_response", "Sarvam chat returned an empty response.", 502)
            return body
        raise SarvamError("unsupported_endpoint", f"Unsupported Sarvam endpoint: {path}", 500)
    except ApiError as exc:
        raise _map_api_error(exc) from exc
    except ValidationError as exc:
        raise SarvamError("invalid_response", "Sarvam SDK could not validate the API response.", 502) from exc
    except httpx.TimeoutException as exc:
        raise SarvamError("timeout", "Sarvam API request timed out. Please try again.", 504) from exc
    except httpx.HTTPError as exc:
        raise SarvamError("network_error", "Could not reach Sarvam API. Check network connectivity.", 502) from exc
    finally:
        _close_client(client)


def post_sarvam(path: str, payload: dict[str, Any], timeout: float | None = None) -> dict[str, Any]:
    """Dispatch a Sarvam API call through the official SDK, returning a plain dict.

    Supported paths:
      - /translate               -> client.text.translate (mayura:v1 / sarvam-translate:v1)
      - /v2/systemone            -> client.decisions.create (sarvam-prism)
      - /v2/chat/completions     -> client.chat.completions_v2 (sarvam-105b)

    Per docs.sarvam.ai/api/getting-started/errors-troubleshooting.md, only 429, 500, 502,
    503 and timeouts/network errors are retried (short exponential backoff). 400, 402,
    403 and 422 are terminal: credits or request parameters must be fixed first.
    """
    settings = get_settings()
    attempts = 1 + max(0, min(settings.sarvam_max_retries, 2))
    backoff = max(0.05, min(settings.sarvam_retry_backoff_seconds, 2.0))
    for attempt in range(attempts):
        try:
            return _once(path, payload, timeout)
        except SarvamError as exc:
            # Retry on the original failure class only; mapped internal HTTP status (e.g. 502
            # for a 403 bad key) must never make a terminal error look retryable.
            retryable = exc.code in RETRYABLE_CODES
            if not retryable or attempt == attempts - 1:
                raise
            time.sleep(min(backoff * (2 ** attempt), 2.0))
    raise SarvamError("service_unavailable", "Sarvam API is unavailable.", 502)
