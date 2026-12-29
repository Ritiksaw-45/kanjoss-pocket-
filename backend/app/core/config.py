import logging
from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[3]
_logger = logging.getLogger(__name__)

DEV_ONLY_AUTH_SECRET = "dev-only-insecure-secret-change-in-production-32chars"
MIN_AUTH_SECRET_LENGTH = 32


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Kanjoos Pocket AI"
    environment: str = "development"
    database_url: str = f"sqlite:///{ROOT_DIR / 'kanjoos.db'}"
    auth_secret: str = DEV_ONLY_AUTH_SECRET
    access_token_expire_minutes: int = 60 * 24
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    allowed_hosts: str = ""
    security_headers_enabled: bool = True

    sarvam_api_key: str = ""
    sarvam_chat_model: str = "sarvam-105b"
    sarvam_translate_wider_languages: bool = False
    sarvam_timeout_seconds: float = 25.0
    sarvam_max_retries: int = 1
    sarvam_retry_backoff_seconds: float = 0.35
    sarvam_total_budget_seconds: float = 60.0

    email_provider_key: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = "noreply@kanjoospocket.local"
    market_data_api_key: str = ""

    # Phone-first authentication providers (no hardcoded vendor credentials).
    sms_provider: str = "mock"  # mock | http
    sms_provider_url: str = ""
    sms_provider_api_key: str = ""
    sms_provider_name: str = ""
    sms_provider_body_template: str = '{"to":"{phone}","message":"Your Kanjoos verification code is {otp}"}'
    sms_provider_notice_template: str = ""
    sms_provider_headers: str = ""
    sms_provider_success_field: str = ""
    sms_provider_timeout_seconds: float = 8.0
    email_provider: str = "mock"  # mock | smtp
    otp_expire_seconds: int = 300
    email_challenge_expire_seconds: int = 600
    otp_resend_cooldown_seconds: int = 60
    otp_max_attempts: int = 5
    otp_max_requests_per_10m: int = 4
    auth_provider_daily_limit: int = 500
    phone_change_risk_wait_hours: int = 24
    recycled_phone_block_days: int = 30
    refresh_token_expire_days: int = 30
    recovery_session_expire_minutes: int = 30
    step_up_valid_minutes: int = 10
    cookie_secure: bool = False
    cookie_domain: str = ""

    rate_limit_per_minute: int = 120
    ai_rate_limit_per_minute: int = 30
    auth_rate_limit_per_minute: int = 10

    demo_email: str = "demo@kanjoospocket.local"
    demo_password: str = "DemoStudent@2026"

    live_payment_provider_enabled: bool = False
    live_payment_provider_secret: str = ""

    # Simulated QR sharing: stable per-user token with explicit rotation/revocation.
    public_app_url: str = "http://localhost:5173"
    qr_token_ttl_hours: int = 24 * 30

    @model_validator(mode="after")
    def validate_secrets(self) -> "Settings":
        secret = self.auth_secret.strip()
        is_production = self.environment.strip().lower() in ("production", "prod")
        weak = (
            len(secret) < MIN_AUTH_SECRET_LENGTH
            or secret == DEV_ONLY_AUTH_SECRET
            or secret.lower().startswith(("replace-with", "change-me", "dev-only"))
        )
        if is_production and weak:
            raise ValueError(
                "AUTH_SECRET must be a unique random secret of at least 32 characters in production"
            )
        if not is_production and weak:
            _logger.warning(
                "Using development AUTH_SECRET; set a unique random AUTH_SECRET (>=32 chars) before deploying."
            )
        if self.live_payment_provider_enabled and (
            len(self.live_payment_provider_secret.strip()) < MIN_AUTH_SECRET_LENGTH
        ):
            raise ValueError(
                "LIVE_PAYMENT_PROVIDER_SECRET must be at least 32 characters when live provider is enabled"
            )
        if is_production:
            if self.sms_provider.strip().lower() != "http" or not self.sms_provider_url.strip():
                raise ValueError(
                    "Production requires a configured real SMS provider (SMS_PROVIDER=http and SMS_PROVIDER_URL)"
                )
            if self.email_provider.strip().lower() != "smtp":
                raise ValueError(
                    "Production requires a real email provider (EMAIL_PROVIDER=smtp and SMTP_HOST)"
                )
            if not self.smtp_host.strip():
                raise ValueError("SMTP_HOST is required when EMAIL_PROVIDER=smtp")
            if not self.cookie_secure:
                _logger.warning("Set COOKIE_SECURE=true and serve over HTTPS in production")
        return self

    @property
    def cookie_access_minutes(self) -> int:
        """Short-lived browser access cookie; bearer token TTL remains configurable for scripts."""
        return 15 if self.is_production else 60

    @property
    def mock_auth_providers(self) -> bool:
        return (
            self.sms_provider.strip().lower() == "mock"
            or self.email_provider.strip().lower() == "mock"
        )

    @property
    def is_production(self) -> bool:
        return self.environment.strip().lower() in ("production", "prod")

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def allowed_host_list(self) -> List[str]:
        hosts = [h.strip() for h in self.allowed_hosts.split(",") if h.strip()]
        return hosts or ["*"]

    @property
    def sarvam_configured(self) -> bool:
        return bool(self.sarvam_api_key.strip())


@lru_cache()
def get_settings() -> Settings:
    return Settings()
