"""Configurable SMS/email provider abstractions with fail-closed delivery and no hardcoded vendors."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from email.message import EmailMessage
import json
import logging
import smtplib
from typing import Any

import httpx
from fastapi import HTTPException, status

from app.core.config import get_settings

_logger = logging.getLogger(__name__)


@dataclass
class DeliveryResult:
    delivered: bool
    provider: str
    message_id: str | None = None
    error: str | None = None


class SMSProvider(ABC):
    name: str
    is_mock: bool = False

    @abstractmethod
    def send(self, phone_e164: str, code: str, *, ref: str) -> DeliveryResult:
        """Send one OTP. Never log the code or phone number."""

    def send_notice(self, phone_e164: str, message: str) -> DeliveryResult:
        """Optional security notification; providers without a notice template simply skip."""
        return DeliveryResult(delivered=False, provider=self.name, error="notice_unsupported")


class EmailProvider(ABC):
    name: str
    is_mock: bool = False

    @abstractmethod
    def send(self, email: str, code: str, *, ref: str, subject: str = "Kanjoos verification code") -> DeliveryResult:
        """Send one verification code. Never log the code or email address."""

    def send_notice(self, email: str, subject: str, message: str) -> DeliveryResult:
        return DeliveryResult(delivered=False, provider=self.name, error="notice_unsupported")


def _delivery_from_response(resp: httpx.Response, provider: str, success_field: str) -> DeliveryResult:
    if resp.status_code < 200 or resp.status_code >= 300:
        _logger.warning("SMS provider rejected request (%s, status=%s)", provider, resp.status_code)
        return DeliveryResult(delivered=False, provider=provider, error="provider_rejected")
    message_id: str | None = None
    if success_field:
        try:
            data = resp.json()
            value = data.get(success_field) if isinstance(data, dict) else None
            if not value:
                return DeliveryResult(delivered=False, provider=provider, error="provider_rejected")
            message_id = str(data.get("message_id") or data.get("sid") or "")[:120] or None
        except (ValueError, AttributeError):
            return DeliveryResult(delivered=False, provider=provider, error="provider_bad_response")
    return DeliveryResult(delivered=True, provider=provider, message_id=message_id)


class MockSMSProvider(SMSProvider):
    """Development-only mock. Never used in production and never logs OTPs."""

    name = "development_mock_sms"
    is_mock = True

    def send(self, phone_e164: str, code: str, *, ref: str) -> DeliveryResult:
        return DeliveryResult(delivered=True, provider=self.name, message_id=f"mock-{ref[:16]}")


class HTTPOTPProvider(SMSProvider):
    """Vendor-neutral HTTP SMS gateway: configure URL, body template and auth header via environment."""

    def __init__(self) -> None:
        s = get_settings()
        self.name = (s.sms_provider_name or "configured_sms_provider").strip()
        self.url = s.sms_provider_url.strip()
        self.api_key = s.sms_provider_api_key.strip()
        self.template = s.sms_provider_body_template
        self.headers_template = s.sms_provider_headers
        self.success_field = s.sms_provider_success_field.strip()
        self.timeout = s.sms_provider_timeout_seconds

    def _post(self, payload: Any, ref: str) -> DeliveryResult:
        if not self.url:
            return DeliveryResult(delivered=False, provider=self.name, error="provider_not_configured")
        headers = {"Content-Type": "application/json", "X-Idempotency-Key": ref}
        if self.headers_template.strip():
            try:
                extra = json.loads(self.headers_template)
                if isinstance(extra, dict):
                    headers.update({str(k): str(v) for k, v in extra.items()})
            except json.JSONDecodeError:
                _logger.error("Invalid SMS_PROVIDER_HEADERS JSON; ignoring custom headers")
        if self.api_key and not any(k.lower() == "authorization" for k in headers):
            headers["Authorization"] = f"Bearer {self.api_key}"
        try:
            # No automatic retry: prevents duplicate OTP sends and duplicate provider charges.
            resp = httpx.post(self.url, json=payload, headers=headers, timeout=self.timeout)
        except (httpx.HTTPError, ValueError):
            _logger.warning("SMS provider transport failure (%s)", self.name)
            return DeliveryResult(delivered=False, provider=self.name, error="provider_unavailable")
        return _delivery_from_response(resp, self.name, self.success_field)

    def _render(self, template: str, **values: str) -> Any | None:
        try:
            body = template
            for key, value in values.items():
                body = body.replace("{" + key + "}", json.dumps(value))
            return json.loads(body)
        except json.JSONDecodeError:
            _logger.error("Invalid SMS provider body template JSON")
            return None

    def send(self, phone_e164: str, code: str, *, ref: str) -> DeliveryResult:
        payload = self._render(self.template, phone=phone_e164, otp=code, ref=ref)
        if payload is None:
            return DeliveryResult(delivered=False, provider=self.name, error="provider_config_error")
        return self._post(payload, ref)

    def send_notice(self, phone_e164: str, message: str) -> DeliveryResult:
        template = get_settings().sms_provider_notice_template.strip()
        if not template:
            return DeliveryResult(delivered=False, provider=self.name, error="notice_unsupported")
        payload = self._render(template, phone=phone_e164, message=message)
        if payload is None:
            return DeliveryResult(delivered=False, provider=self.name, error="provider_config_error")
        return self._post(payload, "security-notice")


class MockEmailProvider(EmailProvider):
    name = "development_mock_email"
    is_mock = True

    def send(self, email: str, code: str, *, ref: str, subject: str = "Kanjoos verification code") -> DeliveryResult:
        return DeliveryResult(delivered=True, provider=self.name, message_id=f"mock-{ref[:16]}")

    def send_notice(self, email: str, subject: str, message: str) -> DeliveryResult:
        return DeliveryResult(delivered=True, provider=self.name, message_id="mock-notice")


class SMTPEmailProvider(EmailProvider):
    """Stdlib SMTP/STARTTLS email verification provider; credentials stay server-side."""

    name = "smtp"

    def _send_raw(self, to: str, subject: str, body: str, ref: str) -> DeliveryResult:
        s = get_settings()
        if not s.smtp_host.strip():
            return DeliveryResult(delivered=False, provider=self.name, error="provider_not_configured")
        msg = EmailMessage()
        msg["From"] = s.smtp_from
        msg["To"] = to
        msg["Subject"] = subject
        msg["X-Kanjoos-Challenge"] = ref
        msg.set_content(body)
        try:
            with smtplib.SMTP(s.smtp_host.strip(), s.smtp_port, timeout=s.sms_provider_timeout_seconds) as smtp:
                smtp.ehlo()
                smtp.starttls()
                if s.smtp_user.strip():
                    smtp.login(s.smtp_user.strip(), s.smtp_password)
                refused = smtp.send_message(msg)
            if refused:
                return DeliveryResult(delivered=False, provider=self.name, error="provider_rejected")
            return DeliveryResult(delivered=True, provider=self.name, message_id=ref[:120])
        except (smtplib.SMTPException, OSError, ValueError):
            _logger.warning("Email provider delivery failure (%s)", self.name)
            return DeliveryResult(delivered=False, provider=self.name, error="provider_unavailable")

    def send(self, email: str, code: str, *, ref: str, subject: str = "Kanjoos verification code") -> DeliveryResult:
        return self._send_raw(
            email, subject,
            f"Your Kanjoos Pocket AI verification code is {code}.\n\n"
            "It expires shortly and can be used only once. Never share this code with anyone, "
            "including support staff.",
            ref,
        )

    def send_notice(self, email: str, subject: str, message: str) -> DeliveryResult:
        return self._send_raw(email, subject, f"{message}\n\nIf you did not make this change, contact support immediately.", "security-notice")


def sms_provider() -> SMSProvider:
    settings = get_settings()
    name = settings.sms_provider.strip().lower()
    if name == "http":
        return HTTPOTPProvider()
    if settings.is_production:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="SMS provider is not configured")
    return MockSMSProvider()


def email_provider() -> EmailProvider:
    settings = get_settings()
    name = settings.email_provider.strip().lower()
    if name == "smtp":
        return SMTPEmailProvider()
    if settings.is_production:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="Email provider is not configured")
    return MockEmailProvider()


def security_notification_service(
    email: str | None = None,
    phone_e164: str | None = None,
    message: str = "A security-relevant change was made to your Kanjoos account.",
    *,
    subject: str = "Kanjoos security notice",
) -> None:
    """Best-effort notifications over previously verified channels; never includes secrets or codes."""
    if email:
        email_provider().send_notice(email, subject, message)
    if phone_e164:
        sms_provider().send_notice(phone_e164, message)
