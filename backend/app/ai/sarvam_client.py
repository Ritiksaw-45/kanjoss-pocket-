"""Shared HTTP transport for Sarvam APIs.

Auth: `api-subscription-key` header (see docs.sarvam.ai/api/developer-tools/build-with-ai.md).
No key is ever sent to the browser.
"""

from typing import Any

import httpx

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


def post_sarvam(path: str, payload: dict[str, Any], timeout: float | None = None) -> dict[str, Any]:
    settings = get_settings()
    if not settings.sarvam_configured:
        raise SarvamError(
            "missing_configuration",
            "SARVAM_API_KEY is not configured on the server. Set it in .env to enable Sarvam AI.",
            503,
        )
    url = f"{SARVAM_BASE}{path}"
    headers = {
        "api-subscription-key": settings.sarvam_api_key.strip(),
        "Content-Type": "application/json",
    }
    try:
        with httpx.Client(timeout=timeout or settings.sarvam_timeout_seconds) as client:
            response = client.post(url, json=payload, headers=headers)
    except httpx.TimeoutException as exc:
        raise SarvamError("timeout", "Sarvam API request timed out. Please try again.", 504) from exc
    except httpx.HTTPError as exc:
        raise SarvamError("network_error", "Could not reach Sarvam API. Check network connectivity.", 502) from exc

    status = response.status_code
    try:
        body = response.json()
    except ValueError:
        body = {}
    error_obj = body.get("error", {}) if isinstance(body, dict) else {}
    request_id = error_obj.get("request_id") if isinstance(error_obj, dict) else body.get("request_id")

    if status == 403:
        raise SarvamError("invalid_api_key", "Sarvam API key is invalid or missing.", 502, request_id)
    if status == 402:
        raise SarvamError("insufficient_quota", "Sarvam API credit balance is empty.", 502, request_id)
    if status == 429:
        raise SarvamError("rate_limit", "Sarvam API rate limit reached. Please retry shortly.", 429, request_id)
    if status in (502, 503):
        raise SarvamError("service_unavailable", "Sarvam model is temporarily overloaded.", 502, request_id)
    if status >= 400:
        msg = error_obj.get("message") if isinstance(error_obj, dict) else None
        raise SarvamError(
            error_obj.get("code", "api_error") if isinstance(error_obj, dict) else "api_error",
            msg or f"Sarvam API returned HTTP {status}.",
            502,
            request_id,
        )
    if not isinstance(body, dict):
        raise SarvamError("invalid_response", "Sarvam API returned an unexpected response body.", 502, request_id)
    return body
