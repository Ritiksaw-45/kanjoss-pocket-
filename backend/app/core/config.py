from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Kanjoos Pocket AI"
    environment: str = "development"
    database_url: str = f"sqlite:///{ROOT_DIR / 'kanjoos.db'}"
    auth_secret: str = "dev-only-insecure-secret-change-in-production-32chars"
    access_token_expire_minutes: int = 60 * 24 * 7
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    sarvam_api_key: str = ""
    sarvam_chat_model: str = "sarvam-105b"
    sarvam_translate_wider_languages: bool = False
    sarvam_timeout_seconds: float = 25.0

    email_provider_key: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_from: str = "noreply@kanjoospocket.local"
    market_data_api_key: str = ""

    rate_limit_per_minute: int = 120
    ai_rate_limit_per_minute: int = 30

    demo_email: str = "demo@kanjoospocket.local"
    demo_password: str = "DemoStudent@2026"

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def sarvam_configured(self) -> bool:
        return bool(self.sarvam_api_key.strip())


@lru_cache()
def get_settings() -> Settings:
    return Settings()
