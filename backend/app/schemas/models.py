"""Pydantic request/response validation models."""

from datetime import date as DateType, datetime
from decimal import Decimal
from typing import Any, Literal

import json
import re

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.config import get_settings
from app.core.security import validate_password_strength

IDEMPOTENCY_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{4,120}$")

CATEGORIES = ("Food", "Travel", "Education", "Shopping", "Entertainment", "Other")
EXPENSE_CATEGORIES = CATEGORIES
INCOME_CATEGORIES = ("Allowance", "Salary", "Scholarship", "Freelance", "Gift", "Other Income")
MAYURA_LANGUAGES = (
    "en-IN", "hi-IN", "mr-IN", "bn-IN", "ta-IN", "te-IN",
    "gu-IN", "kn-IN", "ml-IN", "pa-IN", "od-IN",
)
WIDER_LANGUAGES = MAYURA_LANGUAGES + (
    "as-IN", "brx-IN", "doi-IN", "kok-IN", "ks-IN", "mai-IN",
    "mni-IN", "ne-IN", "sa-IN", "sat-IN", "sd-IN", "ur-IN",
)


def allowed_languages() -> tuple[str, ...]:
    return WIDER_LANGUAGES if get_settings().sarvam_translate_wider_languages else MAYURA_LANGUAGES


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class MoneyField(Decimal):
    pass


def _check_two_decimals(d: Decimal) -> None:
    if d.normalize().as_tuple().exponent < -2:
        raise ValueError("Amount supports at most 2 decimal places")
    if d > Decimal("99999999.99"):
        raise ValueError("Amount is too large")


def positive_money(v: Any) -> Decimal:
    d = Decimal(str(v))
    if d <= 0:
        raise ValueError("Amount must be greater than zero")
    _check_two_decimals(d)
    return d


def non_negative_money(v: Any) -> Decimal:
    d = Decimal(str(v))
    if d < 0:
        raise ValueError("Amount cannot be negative")
    _check_two_decimals(d)
    return d


# ---------- Auth ----------
class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=255)
    password: str = Field(min_length=10, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return v.strip().lower()

    @field_validator("password")
    @classmethod
    def check_password_strength(cls, v: str) -> str:
        return validate_password_strength(v)


class LoginRequest(BaseModel):
    email: str = Field(max_length=255)
    password: str = Field(min_length=1, max_length=128)
    mfa_code: str | None = Field(default=None, max_length=20)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return v.strip().lower()


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=10, max_length=128)

    @field_validator("new_password")
    @classmethod
    def check_password_strength(cls, v: str) -> str:
        return validate_password_strength(v)


class MFACodeRequest(BaseModel):
    code: str = Field(min_length=6, max_length=20)


class MFADisableRequest(BaseModel):
    password: str = Field(min_length=1, max_length=128)
    code: str = Field(min_length=6, max_length=20)


class MFASetupResponse(BaseModel):
    secret: str
    otpauth_uri: str
    recovery_codes: list[str]
    note: str = "Store these recovery codes offline; they are shown only once."


class MFAStatusResponse(BaseModel):
    enabled: bool
    pending_setup: bool = False


class UserOut(ORMModel):
    """Legacy-compatible user shape; new phone/recovery endpoints use PhoneUserOut (masked only)."""

    id: int
    public_id: str = ""
    name: str
    email: str | None = None
    phone_masked: str | None = None
    phone_verified: bool = False
    email_masked: str | None = None
    email_verified: bool = False
    primary_method: str = "password"
    is_demo: bool
    created_at: datetime


class PhoneUserOut(BaseModel):
    """PII-minimized user shape: masked contact details only, no raw phone or email."""

    id: int
    public_id: str
    name: str
    phone_masked: str | None = None
    phone_verified: bool = False
    email_masked: str | None = None
    email_verified: bool = False
    primary_method: str
    is_demo: bool
    created_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str | None = None
    csrf_token: str | None = None
    token_type: str = "bearer"
    session_scope: str = "full"
    user: UserOut


class PhoneAuthResponse(BaseModel):
    access_token: str
    refresh_token: str | None = None
    csrf_token: str | None = None
    token_type: str = "bearer"
    session_scope: str = "full"
    user: PhoneUserOut


class PhoneOTPRequest(BaseModel):
    phone_number: str = Field(min_length=6, max_length=24)
    country_code: str = Field(default="+91", max_length=8)
    purpose: Literal["login", "register"] = "login"


class ChallengeRefRequest(BaseModel):
    challenge_ref: str = Field(min_length=8, max_length=120)


class PhoneOTPVerifyRequest(BaseModel):
    challenge_ref: str = Field(min_length=8, max_length=120)
    code: str = Field(min_length=4, max_length=12)
    name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=255)
    accept_terms: bool = False
    accept_privacy: bool = False


class RecoveryStartRequest(BaseModel):
    email: str | None = Field(default=None, max_length=255)


class RecoveryVerifyRequest(BaseModel):
    challenge_ref: str = Field(min_length=8, max_length=120)
    code: str = Field(min_length=4, max_length=12)


class StepUpRequest(BaseModel):
    factor: Literal["phone_otp", "totp", "verified_email"]


class StepUpVerifyRequest(BaseModel):
    factor: Literal["phone_otp", "totp", "verified_email"] | None = None
    challenge_ref: str | None = Field(default=None, max_length=120)
    code: str = Field(min_length=4, max_length=20)


class PhoneChangeRequestModel(BaseModel):
    phone_number: str = Field(min_length=6, max_length=24)
    country_code: str = Field(default="+91", max_length=8)


class EmailRequestModel(BaseModel):
    email: str = Field(min_length=5, max_length=255)


class SessionRevokeRequest(BaseModel):
    jti: str = Field(min_length=8, max_length=64)


# ---------- Transactions ----------
class TransactionCreate(BaseModel):
    amount: Decimal
    type: Literal["income", "expense"]
    category: str = Field(min_length=1, max_length=80)
    date: DateType | None = None
    description: str = Field(min_length=1, max_length=255)
    payment_method: str = Field(default="Cash", max_length=60)
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: Decimal) -> Decimal:
        return positive_money(v)


class TransactionUpdate(BaseModel):
    amount: Decimal | None = None
    type: Literal["income", "expense"] | None = None
    category: str | None = Field(default=None, min_length=1, max_length=80)
    date: DateType | None = None
    description: str | None = Field(default=None, min_length=1, max_length=255)
    payment_method: str | None = Field(default=None, max_length=60)
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: Decimal | None) -> Decimal | None:
        return positive_money(v) if v is not None else None


class TransactionOut(ORMModel):
    id: int
    amount: Decimal
    type: str
    category: str
    date: DateType
    description: str
    payment_method: str
    notes: str | None
    created_at: datetime
    updated_at: datetime


# ---------- Budgets ----------
class BudgetCreate(BaseModel):
    period: Literal["weekly", "monthly"] = "monthly"
    period_start: DateType | None = None
    total_limit: Decimal
    category_limits: dict[str, Decimal] = Field(default_factory=dict)

    @field_validator("total_limit")
    @classmethod
    def check_limit(cls, v: Decimal) -> Decimal:
        return positive_money(v)

    @field_validator("category_limits")
    @classmethod
    def check_cat_limits(cls, v: dict[str, Decimal]) -> dict[str, Decimal]:
        return {k.strip(): positive_money(val) for k, val in v.items()}


class BudgetUpdate(BaseModel):
    total_limit: Decimal | None = None
    category_limits: dict[str, Decimal] | None = None

    @field_validator("total_limit")
    @classmethod
    def check_limit(cls, v: Decimal | None) -> Decimal | None:
        return positive_money(v) if v is not None else None


class CategoryBudgetOut(BaseModel):
    category: str
    limit: Decimal
    spent: Decimal
    remaining: Decimal


class BudgetOut(BaseModel):
    id: int
    period: str
    period_start: DateType
    period_end: DateType
    limit: Decimal
    spent: Decimal
    remaining: Decimal
    utilization_pct: float
    configured: bool = True
    by_category: list[CategoryBudgetOut] = Field(default_factory=list)


# ---------- Payments ----------
class PaymentCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    amount: Decimal
    category: str = Field(default="Other", max_length=80)
    due_date: DateType
    frequency: Literal["one_time", "weekly", "monthly"] = "one_time"
    description: str | None = Field(default=None, max_length=1000)

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: Decimal) -> Decimal:
        return positive_money(v)


class PaymentUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    amount: Decimal | None = None
    category: str | None = Field(default=None, max_length=80)
    due_date: DateType | None = None
    frequency: Literal["one_time", "weekly", "monthly"] | None = None
    description: str | None = Field(default=None, max_length=1000)

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: Decimal | None) -> Decimal | None:
        return positive_money(v) if v is not None else None


class PaymentOut(ORMModel):
    id: int
    title: str
    amount: Decimal
    category: str
    due_date: DateType
    frequency: str
    description: str | None
    status: str
    paid_at: datetime | None
    linked_transaction_id: int | None
    created_at: datetime


class MarkPaidRequest(BaseModel):
    create_transaction: bool = True


# ---------- Savings ----------
class GoalCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    target_amount: Decimal
    current_saved: Decimal = Decimal("0.00")
    target_date: DateType | None = None
    description: str | None = Field(default=None, max_length=1000)

    @field_validator("target_amount")
    @classmethod
    def check_target(cls, v: Decimal) -> Decimal:
        return positive_money(v)

    @field_validator("current_saved")
    @classmethod
    def check_saved(cls, v: Decimal) -> Decimal:
        return non_negative_money(v)


class GoalUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    target_amount: Decimal | None = None
    target_date: DateType | None = None
    description: str | None = None

    @field_validator("target_amount")
    @classmethod
    def check_target(cls, v: Decimal | None) -> Decimal | None:
        return positive_money(v) if v is not None else None


class ContributionCreate(BaseModel):
    amount: Decimal
    note: str | None = Field(default=None, max_length=255)

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: Decimal) -> Decimal:
        return positive_money(v)


class GoalSimulateRequest(BaseModel):
    goal_id: int | None = None
    target_amount: Decimal = Decimal("0.00")
    current_saved: Decimal = Decimal("0.00")
    monthly_contribution: Decimal
    months: int = Field(ge=1, le=120)

    @field_validator("monthly_contribution")
    @classmethod
    def check_amount(cls, v: Decimal) -> Decimal:
        return positive_money(v)


# ---------- AI ----------
class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    language: str = "en-IN"
    conversation_id: int | None = None

    @field_validator("language")
    @classmethod
    def check_language(cls, v: str) -> str:
        if v not in allowed_languages():
            raise ValueError(f"Unsupported language: {v}")
        return v


class TranslateRequest(BaseModel):
    input: str = Field(min_length=1, max_length=1000)
    source_language_code: str = "auto"
    target_language_code: str = "en-IN"
    mode: Literal["formal", "modern-colloquial", "classic-colloquial", "code-mixed"] | None = None

    @field_validator("source_language_code")
    @classmethod
    def check_source(cls, v: str) -> str:
        if v != "auto" and v not in allowed_languages():
            raise ValueError("Unsupported source language")
        return v

    @field_validator("target_language_code")
    @classmethod
    def check_target(cls, v: str) -> str:
        if v not in allowed_languages():
            raise ValueError("Unsupported target language")
        return v


class PrismClassifyRequest(BaseModel):
    kind: Literal["expense_category", "budget_status", "game_outcome", "intent"]
    text: str | None = Field(default=None, max_length=4000)
    state: dict[str, Any] | None = None

    @field_validator("state")
    @classmethod
    def check_state_size(cls, v: dict[str, Any] | None) -> dict[str, Any] | None:
        if v is not None and len(json.dumps(v, default=str)) > 4000:
            raise ValueError("Classification state is too large")
        return v


# ---------- Game ----------
class GameSessionCreate(BaseModel):
    difficulty: Literal["beginner", "intermediate", "advanced"] = "beginner"
    starting_allowance: Decimal = Decimal("5000.00")

    @field_validator("starting_allowance")
    @classmethod
    def check_allowance(cls, v: Decimal) -> Decimal:
        return positive_money(v)


class ScenarioDecisionRequest(BaseModel):
    session_id: int
    scenario_id: str
    decision: Literal["pay", "skip", "reduce"]
    custom_amount: Decimal | None = None


class PortfolioDecisionRequest(BaseModel):
    symbol: str = Field(min_length=1, max_length=20)
    action: Literal["buy", "sell"]
    quantity: Decimal
    price: Decimal

    @field_validator("quantity", "price")
    @classmethod
    def check_positive(cls, v: Decimal) -> Decimal:
        return positive_money(v)


class QuizAttemptRequest(BaseModel):
    quiz_id: int
    selected_index: int = Field(ge=0, le=5)


# ---------- Game (Virtual Stock Trading) ----------
class GameAccountOut(BaseModel):
    user_id: int
    cash: Decimal
    starting_balance: Decimal
    remaining_money_at_init: Decimal
    expense_plan_version: int
    game_initialized: bool
    initialized_at: datetime | None
    last_plan_check: datetime | None
    is_active: bool
    available_after_commitments: Decimal | None = None


class GameAccountInitRequest(BaseModel):
    force_reinit: bool = False


class GameHoldingOut(BaseModel):
    id: int
    symbol: str
    quantity: Decimal
    avg_price: Decimal
    current_price: Decimal
    invested: Decimal
    current_value: Decimal
    unrealized_pnl: Decimal
    unrealized_pnl_pct: float
    price_date: str | None = None
    price_is_sample: bool = False
    price_error: str | None = None


class GameTradeCreate(BaseModel):
    symbol: str = Field(min_length=1, max_length=20)
    action: Literal["buy", "sell"]
    quantity: Decimal
    idempotency_key: str | None = Field(default=None, min_length=4, max_length=120)

    @field_validator("quantity")
    @classmethod
    def check_quantity(cls, v: Decimal) -> Decimal:
        return positive_money(v)


class GameTradeOut(BaseModel):
    id: int
    reference: str
    symbol: str
    action: str
    quantity: Decimal
    price: Decimal
    total: Decimal
    realized_pnl: Decimal = Decimal("0.00")
    executed_at: datetime


class WatchlistAdd(BaseModel):
    symbol: str = Field(min_length=1, max_length=20)


class WatchlistOut(BaseModel):
    id: int
    symbol: str
    added_at: datetime


class PortfolioExtendedOut(BaseModel):
    cash: Decimal
    starting_balance: Decimal
    total_value: Decimal
    total_invested: Decimal
    cash_available: Decimal
    unrealized_pnl: Decimal
    realized_pnl: Decimal
    total_pnl: Decimal
    total_pnl_pct: float
    holdings: list[GameHoldingOut]
    recent_trades: list[GameTradeOut]
    is_virtual: bool = True


class GameResetRequest(BaseModel):
    confirm: bool = False


class ExpensePlanCheckOut(BaseModel):
    plan_changed: bool
    current_available: Decimal
    game_balance_at_init: Decimal
    expense_plan_version: int
    last_plan_version_seen: int
    message: str | None = None


class GameSnapshotOut(BaseModel):
    snapshot_date: DateType
    total_value: Decimal
    cash: Decimal
    invested: Decimal
    unrealized_pnl: Decimal
    realized_pnl: Decimal


class MarketSearchResult(BaseModel):
    symbol: str
    name: str
    exchange: str
    currency: str = "INR"


class MarketQuote(BaseModel):
    symbol: str
    name: str
    exchange: str
    currency: str = "INR"
    price: Decimal | None = None
    previous_close: Decimal | None = None
    change: Decimal | None = None
    change_pct: float | None = None
    as_of: str | None = None
    delayed: bool = True
    is_sample: bool = False
    data_source: str | None = None
    data_error: str | None = None


# ---------- Game Chatbot ----------
class GameChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    language: str = "en-IN"
    conversation_id: int | None = None

    @field_validator("language")
    @classmethod
    def check_language(cls, v: str) -> str:
        if v not in allowed_languages():
            raise ValueError(f"Unsupported language: {v}")
        return v


class GameChatResponse(BaseModel):
    user_message: str
    assistant_message: str
    english_answer: str | None
    language: str
    detected_language: str
    intent: str
    translation: dict[str, Any]
    generation_source: str
    generation_error: dict[str, Any] | None
    computed_facts: dict[str, Any] | None
    decision_tree: dict[str, Any] | None = None


class GameTranslateRequest(BaseModel):
    input: str = Field(min_length=1, max_length=1000)
    source_language_code: str = "auto"
    target_language_code: str = "en-IN"
    mode: Literal["formal", "modern-colloquial", "classic-colloquial", "code-mixed"] | None = None


# ---------- Settings ----------
class SettingsUpdate(BaseModel):
    language: str | None = None
    starting_balance: Decimal | None = None
    email_notifications: bool | None = None
    payment_reminders: bool | None = None
    budget_alerts: bool | None = None
    monthly_summary: bool | None = None

    @field_validator("language")
    @classmethod
    def check_language(cls, v: str | None) -> str | None:
        if v is not None and v not in allowed_languages():
            raise ValueError("Unsupported language")
        return v

    @field_validator("starting_balance")
    @classmethod
    def check_balance(cls, v: Decimal | None) -> Decimal | None:
        return non_negative_money(v) if v is not None else None


class WhatIfRequest(BaseModel):
    hypothetical_expense: Decimal
    category: str = "Shopping"

    @field_validator("hypothetical_expense")
    @classmethod
    def check_amount(cls, v: Decimal) -> Decimal:
        return positive_money(v)


class DeleteAccountRequest(BaseModel):
    password: str


# ---------- Simulated QR payments ----------
class QRScanRequest(BaseModel):
    qr_payload: str = Field(min_length=1, max_length=512)


class PhoneLookupRequest(BaseModel):
    phone_number: str = Field(min_length=6, max_length=32)
    country_code: str = Field(default="+91", max_length=8)


class PaymentInitiateRequest(BaseModel):
    receiver_id: int
    amount: Decimal
    description: str | None = Field(default=None, max_length=255)
    idempotency_key: str | None = Field(default=None, min_length=4, max_length=120)
    qr_token_id: int | None = None

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: Decimal) -> Decimal:
        return positive_money(v)

    @field_validator("idempotency_key")
    @classmethod
    def check_idempotency_key(cls, v: str | None) -> str | None:
        if v is not None and not IDEMPOTENCY_PATTERN.fullmatch(v):
            raise ValueError("Invalid idempotency key format")
        return v


class PaymentConfirmRequest(BaseModel):
    transaction_id: int
    idempotency_key: str | None = Field(default=None, min_length=4, max_length=120)

    @field_validator("idempotency_key")
    @classmethod
    def check_idempotency_key(cls, v: str | None) -> str | None:
        if v is not None and not IDEMPOTENCY_PATTERN.fullmatch(v):
            raise ValueError("Invalid idempotency key format")
        return v


class PaymentRequestCreate(BaseModel):
    receiver_id: int | None = None
    phone_number: str | None = Field(default=None, max_length=32)
    amount: Decimal
    description: str | None = Field(default=None, max_length=255)

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: Decimal) -> Decimal:
        return positive_money(v)


class ProviderWebhookEvent(BaseModel):
    provider: str = Field(default="external", min_length=1, max_length=40)
    event_id: str = Field(min_length=1, max_length=120)
    event_type: str | None = Field(default=None, max_length=60)
    status: str | None = Field(default=None, max_length=32)
    payload: dict[str, Any] = Field(default_factory=dict)
