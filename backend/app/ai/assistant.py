"""Mayura AI Assistant — real data-grounded multilingual conversation.

Workflow:
  1. Receive question + target language.
  2. Translate to English with Mayura (`mayura:v1`) when source language is not English.
  3. Classify intent (deterministic routing + Prism for ambiguous cases).
  4. Retrieve user-specific data from the database and compute exact numbers in Python.
  5. Generate a plain-English answer via Sarvam chat (sarvam-105b) or a grounded deterministic
     explainer when the LLM is unavailable.
  6. Translate the answer to the target language with Mayura.
The assistant NEVER invents balances or transactions.
"""

import json
import time
from typing import Any

from sqlalchemy.orm import Session

from app.ai import gateway, mayura, prism
from app.ai.sarvam_client import SarvamError, get_settings, post_sarvam
from app.financial.engine import (
    budget_out,
    get_budget,
    payment_summary,
    pocket_strength,
    remaining_money,
    savings_summary,
    spending_analytics,
    wallet_summary,
)

CONCEPTS: list[tuple[tuple[str, ...], str]] = [
    (("stock", "share", "equity", "shares", "स्टॉक", "शेअर"),
     "A stock (or share) represents a small ownership piece of a company. If the company does well, the share price may rise; if it struggles, it may fall. Stocks do not guarantee profits. In Kanjoos Pocket AI, stocks are only used in a clearly labelled virtual learning simulation — there is no real trading."),
    (("bond", "debenture", "fixed income"),
     "A bond is a loan you give to a company or government. In return, the issuer usually pays periodic interest and returns the principal at maturity. Bonds are generally lower-risk than stocks but usually offer lower potential returns, and they still carry credit and interest-rate risk."),
    (("diversif", "spread risk", "विविधता"),
     "Diversification means spreading your money across different assets, sectors, or instruments instead of putting everything in one place. It reduces the impact if one investment performs badly, but it cannot eliminate all risk or guarantee a profit."),
    (("volatil", "swing", "up and down"),
     "Volatility describes how much a price moves up and down over time. Higher volatility means bigger and faster swings, which can create both larger gains and larger losses. It is a measure of past movement, not a prediction of future prices."),
    (("index", "nifty", "sensex", "market index"),
     "A market index is a basket of selected stocks used to track how a section of the market is moving, such as NIFTY 50 or SENSEX. It is a benchmark, not something you buy directly; mutual funds or index funds may track it."),
    (("mutual fund", "sip"),
     "A mutual fund pools money from many investors to buy a basket of stocks, bonds, or other assets managed by a fund manager. A SIP (Systematic Investment Plan) invests a fixed amount at regular intervals. Both involve risk and fees, and past performance does not guarantee future results."),
    (("emergency fund", "emergency savings", "rainy day"),
     "An emergency fund is money kept aside for unexpected costs such as medical bills, repairs, or sudden travel. For beginners, a small starter buffer (for example, one month of essential expenses) is often more realistic than a large target. Keep it separate from planned spending."),
    (("compound", "interest"),
     "Compounding means earning returns on your previous returns. Over long periods it can make savings grow faster, but the effect depends on the rate and time, and for borrowing it works against you by increasing interest owed."),
    (("budget", "allowance"),
     "A budget is a plan for how you will use the money available in a period. Start with your income or allowance, subtract essential needs and upcoming planned payments, then decide how much is left for optional spending and saving. A budget is a guide, not a restriction."),
    (("credit score", "cibil"),
     "A credit score is a separate measure used by lenders to assess borrowing risk. Kanjoos Pocket AI's Pocket Strength score is NOT a credit score — it is an explainable summary of your own recorded spending, budgeting, savings, and payment habits."),
]

FEATURE_PATTERNS: list[tuple[str, tuple[str, ...]]] = [
    ("wallet_balance", ("how much money do i have", "my balance", "wallet balance", "kitna paise", "kitne paise", "paisa kitna", "how much do i have", "मेरे पास कितने पैसे")),
    ("remaining_budget", ("remaining this month", "left this month", "remaining budget", "budget left", "month left", "abhi kitna bacha", "कितना बचा", "उरलेले")),
    ("expenses_breakdown", ("where did", "most of my money", "spending graph", "spending breakdown", "category breakdown", "by category", "kharch", "खर्च", "खर्चाचा")),
    ("upcoming_payments", ("upcoming", "due", "planned payment", "payment", "fees", "bill", "बिल", "भरणे")),
    ("pocket_strength", ("pocket strength", "my score", "financial health", "indicator", "स्कोर")),
    ("planning_advice", ("plan my", "how should i spend", "daily allowance", "remaining money", "how to budget", "योजना")),
    ("savings_goals", ("savings goal", "my goal", "total saved", "how much have i saved", "बचत")),
]
CONCEPT_MARKERS = ("what is", "what are", "explain", "define", "meaning of", "tell me about", "kya hai", "काय आहे", "क्या है")

SUGGESTED_QUESTIONS = [
    "How much money do I have?",
    "How much money is remaining this month?",
    "Where did most of my money go?",
    "What payments are upcoming?",
    "Explain my Pocket Strength score.",
    "What is a stock?",
    "What is diversification?",
    "Explain this financial concept in simple Marathi",
]


def detect_intent(text: str, allow_prism: bool = True) -> str:
    lowered = text.lower().strip()
    concept_ask = any(marker in lowered for marker in CONCEPT_MARKERS)
    concept_match = any(any(p in lowered for p in phrases) for phrases, _ in CONCEPTS)
    feature_match = next(
        (intent for intent, phrases in FEATURE_PATTERNS if any(p in lowered for p in phrases)),
        None,
    )
    # "What is a credit score?" is conceptual; "How do I plan my budget?" asks about the user's data.
    if concept_match and (concept_ask or feature_match is None):
        return "financial_concept"
    if feature_match:
        return feature_match
    if concept_match:
        return "financial_concept"
    if any(word in lowered for word in ("hello", "hi ", "hey", "namaste", "नमस्ते", "help")):
        return "other"
    if allow_prism and get_settings().sarvam_configured and len(lowered) > 25:
        result = prism.classify("intent", text=text[:1000])
        predicted = result.get("predicted")
        if (
            result["source"] == "sarvam-prism"
            and not result["requires_confirmation"]
            and predicted in prism.INTENT_CRITERIA
        ):
            return predicted
    return "other"


def gather_facts(db: Session, user_id: int, intent: str) -> dict[str, Any]:
    """Only include figures actually computed from the user's database rows."""
    wallet = wallet_summary(db, user_id)
    budget = budget_out(db, get_budget(db, user_id))
    payments = payment_summary(db, user_id)
    facts: dict[str, Any] = {"wallet": wallet, "budget": budget}
    if intent in ("remaining_budget", "planning_advice", "pocket_strength", "other"):
        facts["remaining_money"] = remaining_money(db, user_id)
    if intent in ("expenses_breakdown", "pocket_strength", "other"):
        facts["spending_analytics"] = spending_analytics(db, user_id)
    if intent in ("remaining_budget", "upcoming_payments", "pocket_strength", "other"):
        facts["payments"] = payments
    if intent in ("pocket_strength", "other"):
        strength = pocket_strength(db, user_id)
        facts["pocket_strength"] = {
            "score": strength["score"],
            "grade": strength["grade"],
            "insights": strength["insights"],
        }
    if intent in ("savings_goals", "other"):
        facts["savings"] = savings_summary(db, user_id)
    return facts


def _facts_to_text(facts: dict[str, Any]) -> str:
    return json.dumps(facts, default=str, ensure_ascii=False)


def deterministic_answer(intent: str, facts: dict[str, Any], question: str) -> str:
    wallet, budget = facts["wallet"], facts["budget"]
    rem = facts.get("remaining_money")
    if intent == "wallet_balance":
        return (
            f"Your tracked wallet balance is ₹{wallet['balance']}. This comes from a starting balance of "
            f"₹{wallet['starting_balance']} + ₹{wallet['total_income']} recorded income − "
            f"₹{wallet['total_expenses']} recorded expenses. "
            "This is a personal tracking wallet, not a bank account."
        )
    if intent == "remaining_budget":
        if not budget["configured"]:
            return "You have not set a budget for this period yet. Set one in the Budget section to see your remaining monthly budget."
        return (
            f"Your {budget['period']} budget is ₹{budget['limit']}, you have spent ₹{budget['spent']}, "
            f"so ₹{budget['remaining']} of the budget remains ({budget['utilization_pct']}% used). "
            f"Your tracked wallet balance is ₹{wallet['balance']} — a separate number — and "
            f"₹{facts.get('remaining_money', {}).get('unpaid_planned_payments', facts.get('payments', {}).get('unpaid_total', '0.00'))} "
            "is reserved for unpaid planned payments."
        )
    if intent == "expenses_breakdown":
        analytics = facts.get("spending_analytics") or {"by_category": [], "total_expenses": None}
        cats = analytics.get("by_category") or []
        if not cats:
            return "You have not recorded any expenses yet, so there is no spending breakdown to explain."
        top = ", ".join(f"{c['category']} ₹{c['amount']} ({c['pct']}%)" for c in cats[:6])
        return f"Your recorded expenses total ₹{analytics.get('total_expenses')}. Breakdown: {top}."
    if intent == "upcoming_payments":
        pay = facts.get("payments") or {"count_unpaid": 0, "unpaid_total": "0.00", "due_soon": []}
        if not pay.get("count_unpaid"):
            return "You have no unpaid planned payments right now."
        soon = ", ".join(f"{p['title']} ₹{p['amount']} on {p['due_date']}" for p in pay.get("due_soon", []))
        return (
            f"You have {pay['count_unpaid']} unpaid planned payment(s) totalling ₹{pay['unpaid_total']}. "
            + (f"Due within 7 days: {soon}. " if soon else "")
            + f"Your tracked wallet balance is ₹{wallet['balance']}."
        )
    if intent == "pocket_strength":
        ps = facts.get("pocket_strength") or {"score": 0, "grade": "Building", "insights": []}
        insights = " ".join(ps.get("insights", [])[:3])
        return (
            f"Your Pocket Strength score is {ps['score']}/100 ({ps['grade']}). It is an explainable summary "
            f"of recorded habits, not a credit score. {insights}"
        )
    if intent == "planning_advice":
        r = rem or {"available_after_commitments": wallet["balance"], "days_left": 30, "daily_allowance": "0.00", "warnings": []}
        msg = (
            f"After reserving ₹{r.get('unpaid_planned_payments', '0.00')} for unpaid planned payments from your "
            f"₹{r.get('wallet_balance', '0.00')} tracked wallet balance, ₹{r.get('available_after_commitments')} "
            f"is available across {r.get('days_left')} day(s) — an illustrative ₹{r.get('daily_allowance')} per day. "
            "This is a planning estimate, not a prediction."
        )
        if r.get("warnings"):
            msg += " " + " ".join(r["warnings"][:2])
        return msg
    if intent == "savings_goals":
        s = facts.get("savings") or {"items": [], "total_saved": "0.00", "total_target": "0.00"}
        if not s.get("items"):
            return "You have not created any savings goals yet. You can add a goal in the Savings Goals section."
        names = ", ".join(f"{g['name']} ({g['progress_pct']}%)" for g in s["items"])
        return f"You are saving toward {len(s['items'])} goal(s): {names}. Total saved: ₹{s['total_saved']} of ₹{s['total_target']}."
    if intent == "financial_concept":
        lowered = question.lower()
        for phrases, explanation in CONCEPTS:
            if any(p in lowered for p in phrases):
                return explanation
        return (
            "Here are beginner-friendly concepts you can ask about: stocks/shares, bonds, diversification, "
            "volatility, market indices, mutual funds, emergency funds, compounding, and budgeting. "
            "All market content in this app is educational and simulated — never real investment advice."
        )
    return (
        f"I can help explain your recorded money and financial concepts. Your tracked wallet balance is "
        f"₹{wallet['balance']}, and "
        + (f"₹{budget['remaining']} of your {budget['period']} budget remains." if budget["configured"] else "no budget is set yet.")
        + " Try asking about your expenses, upcoming payments, Pocket Strength, or what a stock is."
    )


def llm_answer(
    english_question: str, facts: dict[str, Any], *, intent: str = "other"
) -> tuple[str | None, dict[str, Any] | None]:
    settings = get_settings()
    if not settings.sarvam_configured:
        return None, {"code": "missing_configuration", "message": "SARVAM_API_KEY not configured; deterministic explainer used."}
    minimal = gateway.minimal_facts(intent, facts)
    system = (
        gateway.system_preamble()
        + "You are Mayura, a friendly financial-literacy assistant inside Kanjoos Pocket AI for students.\n"
        "Rules: (1) Use ONLY the verified user facts provided as JSON to answer personal money questions. "
        "Never invent, estimate, or guess balances, transactions, or payments. If a fact is missing, say so.\n"
        "(2) Clearly distinguish tracked wallet balance from remaining budget.\n"
        "(3) Give simple, short, encouraging explanations suitable for a beginner.\n"
        "(4) No real investment advice, no guaranteed returns, no predictions; market content is educational.\n"
        "(5) Your answer is in plain English and will be translated by a separate translation service.\n"
        + gateway.facts_block(minimal)
    )
    payload = {
        "model": settings.sarvam_chat_model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": gateway.wrap_untrusted_question(english_question)},
        ],
        "temperature": 0.2,
        "max_tokens": 600,
    }
    try:
        body = post_sarvam("/v2/chat/completions", payload)
        choices = body.get("choices")
        if not isinstance(choices, list) or not choices:
            raise SarvamError("invalid_response", "Sarvam chat returned no choices.", 502)
        content = (choices[0].get("message") or {}).get("content")
        if not isinstance(content, str) or not content.strip():
            raise SarvamError("invalid_response", "Sarvam chat returned empty content.", 502)
        return gateway.validate_model_output(content, gateway.verified_amounts(minimal))
    except SarvamError as exc:
        return None, exc.to_dict()


def respond(db: Session, user_id: int, message: str, language: str) -> dict[str, Any]:
    """Full Mayura pipeline with explicit error reporting and no invented figures."""
    user_display = message
    detected = language
    translation_in = {"applied": False, "direction": None, "model": None, "error": None}
    translation_out = {"applied": False, "direction": None, "model": None, "error": None}

    # Step 1: input guardrail before any outbound model call.
    sanitized = gateway.sanitize_user_input(message)
    if gateway.detect_prompt_injection(sanitized):
        return {
            "user_message": user_display,
            "assistant_message": gateway.REFUSAL_MESSAGE,
            "english_answer": gateway.REFUSAL_MESSAGE,
            "language": language,
            "source_language": language,
            "detected_language": detected,
            "intent": "safety_refusal",
            "translation": {
                "applied": False, "direction": None, "model": None,
                "incoming": translation_in, "outgoing": translation_out, "error": None,
            },
            "generation_source": "prompt_injection_guardrail",
            "generation_error": {"code": "prompt_injection_blocked", "message": "Untrusted instructions were not sent to the model."},
            "computed_facts": {},
        }

    settings = get_settings()
    started = time.monotonic()

    def within_budget() -> bool:
        return time.monotonic() - started < settings.sarvam_total_budget_seconds

    # Step 2: auto-detect the actual input language -> English (Mayura mayura:v1).
    # Using "auto" avoids mistranslation when the typed language differs from the UI selection.
    incoming = mayura.language_to_english(sanitized, "auto" if language != "en-IN" else "en-IN")
    english_question = incoming["translated_text"] or sanitized
    detected = incoming.get("detected_language") or language
    if incoming.get("applied"):
        translation_in = {
            "applied": True,
            "direction": f"{detected} → en-IN",
            "model": incoming.get("model"),
            "error": incoming.get("error"),
        }
    elif incoming.get("error") or language != "en-IN":
        translation_in = {
            "applied": False,
            "direction": f"{detected} → en-IN",
            "model": None,
            "error": incoming.get("error") or {"code": "translation_skipped", "message": "No translation was needed."},
        }

    # Step 3–4: intent + real DB facts
    intent = detect_intent(english_question, allow_prism=within_budget())
    facts = gather_facts(db, user_id, intent)

    # Step 5: explanation (minimal facts only, validated output)
    if within_budget():
        english_answer, gen_error = llm_answer(english_question, facts, intent=intent)
    else:
        english_answer, gen_error = None, {
            "code": "timeout_budget", "message": "AI response budget exceeded; showing a grounded local explanation."
        }
    generation_source = "sarvam_chat" if english_answer else "deterministic_grounded"
    if gen_error and gen_error.get("code") == "output_guardrail":
        generation_source = "output_guardrail_fallback"
    if not english_answer:
        english_answer = deterministic_answer(intent, facts, english_question)

    # Step 6: translate answer -> user's selected language
    final_answer = english_answer
    if language != "en-IN":
        if not within_budget():
            translation_out = {
                "applied": False,
                "direction": f"en-IN → {language}",
                "model": None,
                "error": {"code": "timeout_budget", "message": "Response budget exceeded; English explanation shown."},
            }
        else:
            outgoing = mayura.english_to_language(english_answer, language)
            if outgoing["translated_text"]:
                final_answer = outgoing["translated_text"]
                translation_out = {
                    "applied": True,
                    "direction": f"en-IN → {language}",
                    "model": outgoing.get("model"),
                    "error": None,
                }
            else:
                translation_out = {
                    "applied": False,
                    "direction": f"en-IN → {language}",
                    "model": outgoing.get("model"),
                    "error": outgoing.get("error"),
                }

    translation_errors = [e for e in (translation_in["error"], translation_out["error"]) if e]
    return {
        "user_message": user_display,
        "assistant_message": final_answer,
        "english_answer": english_answer,
        "language": language,
        "source_language": language,
        "detected_language": detected,
        "intent": intent,
        "translation": {
            "applied": translation_in["applied"] or translation_out["applied"],
            "direction": (translation_in["direction"] if translation_in["applied"]
                          else translation_out["direction"] if translation_out["applied"] else None),
            "incoming": translation_in,
            "outgoing": translation_out,
            "model": (translation_out["model"] or translation_in["model"]),
            "error": translation_errors[0] if translation_errors else None,
        },
        "generation_source": generation_source,
        "generation_error": gen_error,
        "computed_facts": {
            "wallet_balance": facts["wallet"]["balance"],
            "budget_remaining": facts["budget"]["remaining"] if facts["budget"]["configured"] else None,
            "upcoming_commitments": facts.get("payments", {}).get("unpaid_total", "0.00"),
        },
    }
