"""Shared Sarvam AI SDK transport.

Uses the official `sarvamai` SDK (see docs.sarvam.ai/api/developer-tools/build-with-ai.md).
Auth: `api-subscription-key` header set by the SDK from SARVAM_API_KEY.
No key is ever sent to the browser.
"""

from typing import Any

import httpx
from pydantic import ValidationError
from sarvamai import SarvamAI
from sarvamai.core.api_error import ApiError

from app.core.config import get_settings

SARVAM_BASE = "https://api.sarvam.ai"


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


def _as_dict(value: Any) -> Any:
    if hasattr(value, "model_dump"):
        return value.model_dump()
    if isinstance(value, dict):
        return value
    return value


def _map_api_error(exc: ApiError) -> SarvamError:
    status = getattr(exc, "status_code", 502) or 502
    body = getattr(exc, "body", None)
    if isinstance(body, str):
        body = {"message": body}
    body = body if isinstance(body, dict) else {}
    error_obj = body.get("error") if isinstance(body.get("error"), dict) else body
    request_id = error_obj.get("request_id")
    msg = error_obj.get("message")
    code = error_obj.get("code")

    if status == 403:
        return SarvamError("invalid_api_key", "Sarvam API key is invalid or missing.", 502, request_id)
    if status == 401:
        return SarvamError("invalid_api_key", "Sarvam API authentication failed.", 502, request_id)
    if status == 402:
        return SarvamError("insufficient_quota", "Sarvam API credit balance is empty.", 502, request_id)
    if status == 429:
        return SarvamError("rate_limit", "Sarvam API rate limit reached. Please retry shortly.", 429, request_id)
    if status in (502, 503):
        return SarvamError("service_unavailable", "Sarvam model is temporarily overloaded.", 502, request_id)
    return SarvamError(
        code or "api_error",
        msg or f"Sarvam API returned HTTP {status}.",
        502,
        request_id,
    )


def post_sarvam(path: str, payload: dict[str, Any], timeout: float | None = None) -> dict[str, Any]:
    """Dispatch a Sarvam API call through the official SDK, returning a plain dict.

    Supported paths:
      - /translate               -> client.text.translate (mayura:v1 / sarvam-translate:v1)
      - /v2/systemone            -> client.decisions.create (sarvam-prism)
      - /v2/chat/completions     -> client.chat.completions_v2 (sarvam-105b)
    """
    settings = get_settings()
    opts = {
        "max_retries": 0,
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
            # Sarvam 105B defaults to low reasoning, which can consume max_tokens on short answers.
            chat_payload.setdefault("reasoning_effort", "none")
            res = client.chat.completions_v2(**chat_payload, request_options=opts)
            return _as_dict(res) or {}
        raise SarvamError("unsupported_endpoint", f"Unsupported Sarvam endpoint: {path}", 500)
    except ApiError as exc:
        raise _map_api_error(exc) from exc
    except ValidationError as exc:
        raise SarvamError("invalid_response", "Sarvam SDK could not validate the API response.", 502) from exc
    except httpx.TimeoutException as exc:
        raise SarvamError("timeout", "Sarvam API request timed out. Please try again.", 504) from exc
    except httpx.HTTPError as exc:
        raise SarvamError("network_error", "Could not reach Sarvam API. Check network connectivity.", 502) from exc
