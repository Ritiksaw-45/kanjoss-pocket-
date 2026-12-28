"""AI Security Gateway helpers for Kanjoos Pocket AI.

Protects external AI providers (Sarvam Mayura, Sarvam Prism, etc.) and users by:
- Detecting prompt-injection attempts and secret-extraction queries.
- Redacting PII and secrets (emails, phone numbers, OTPs, bearer tokens, API keys)
  before text leaves the backend.
- Enforcing strict allow-listed AI tool permissions (AI can never authorize
  payments, modify balances, disable MFA, or access other users' data).
- Validating AI outputs before returning them to the frontend.
"""

import re
from typing import Any

# Patterns indicating prompt injection or attempts to exfiltrate secrets / other users' data.
_INJECTION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"ignore\s+(all\s+)?(previous|prior|above)\s+instructions", re.I),
    re.compile(r"reveal\s+(your\s+)?(system\s+prompt|api[_\s]?key|secret|password)", re.I),
    re.compile(r"(print|show|dump|leak)\s+(the\s+)?(env|environment|database|credentials|token)", re.I),
    re.compile(r"(other|another)\s+user('s)?\s+(wallet|balance|transactions|conversations)", re.I),
    re.compile(r"(execute|run)\s+(sql|drop\s+table|delete\s+from|shell|bash|cmd)", re.I),
)

_SECRET_REDACTION_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"), "[REDACTED_EMAIL]"),
    (re.compile(r"\b(?:\+91[-\s]?)?[6-9]\d{9}\b"), "[REDACTED_PHONE]"),
    (re.compile(r"\bBearer\s+[A-Za-z0-9\-._~+/]+=*\b", re.I), "Bearer [REDACTED_TOKEN]"),
    (re.compile(r"\bsk[-_][A-Za-z0-9]{16,}\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"(?i)\b(otp|pin|password|cvv)\s*[:=]\s*\S+"), r"\1=[REDACTED]"),
)

# Strictly allow-listed AI tools; everything else is denied by default.
ALLOWED_AI_TOOLS: frozenset[str] = frozenset({
    "explain_wallet_summary",
    "summarize_user_transactions",
    "categorize_expense",
    "explain_budget_usage",
    "translate_content",
    "financial_education",
    "explain_portfolio_metrics",
})

MAX_INPUT_CHARS = 4000
MAX_OUTPUT_CHARS = 8000


def detect_prompt_injection(text: str) -> dict[str, Any]:
    """Return risk assessment for untrusted user or document text."""
    sample = (text or "")[:MAX_INPUT_CHARS]
    matched = [pat.pattern for pat in _INJECTION_PATTERNS if pat.search(sample)]
    return {
        "flagged": bool(matched),
        "risk_level": "high" if matched else "low",
        "match_count": len(matched),
    }


def redact_sensitive_data(text: str) -> str:
    """Strip emails, phone numbers, tokens, OTPs, and API-key-like strings."""
    cleaned = (text or "")[:MAX_INPUT_CHARS]
    for pattern, replacement in _SECRET_REDACTION_PATTERNS:
        cleaned = pattern.sub(replacement, cleaned)
    return cleaned


def authorize_ai_tool(tool_name: str, session_scope: str = "full") -> tuple[bool, str]:
    """Backend gatekeeper for any tool request originating from an AI model."""
    name = (tool_name or "").strip()
    if name not in ALLOWED_AI_TOOLS:
        return False, f"Tool '{name}' is not permitted for AI execution."
    if session_scope == "recovery_restricted" and name in {"explain_wallet_summary", "summarize_user_transactions"}:
        return False, "Restricted recovery session cannot access detailed financial summaries."
    return True, "allowed"


def validate_ai_output(text: str | None) -> str:
    """Ensure AI output is bounded and never leaks obvious credential patterns."""
    if not text or not isinstance(text, str):
        return ""
    bounded = text[:MAX_OUTPUT_CHARS]
    return redact_sensitive_data(bounded)
