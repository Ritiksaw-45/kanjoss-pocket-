"""Sarvam Prism decision intelligence via POST /v2/systemone (model: sarvam-prism).

Prism returns calibrated probabilities for typed questions; it does not generate text.
All numerical financial calculations are performed by Python (app.financial.engine);
Prism only supplies supplementary structured classification and routing.
"""

import re
from typing import Any

from app.ai.sarvam_client import SarvamError, post_sarvam

CONFIDENCE_THRESHOLD = 0.72  # Below this, ask the user to confirm rather than acting automatically.

EXPENSE_CRITERIA = {
    "Food": "Meals, snacks, groceries, canteen, coffee, lunch, dinner, ordered food",
    "Travel": "Bus, train, metro, cab, fuel, auto-rickshaw, ticket, commute",
    "Education": "Books, college fees, stationery, course, tuition, notebook, lab",
    "Shopping": "Clothes, shoes, gadgets, accessories, online shopping, electronics",
    "Entertainment": "Movies, games, subscription, concert, streaming, outing",
    "Other": "None of the above, unclear, bills, medical, miscellaneous",
}
BUDGET_CRITERIA = {
    "within_planned_budget": "Spending is below the planned limit with comfortable headroom",
    "approaching_planned_limit": "Spending is close to the planned limit and needs attention",
    "exceeded_planned_budget": "Spending has gone beyond the planned limit",
}
GAME_CRITERIA = {
    "Balanced planning": "Essential needs covered with controlled discretionary spending and remaining balance",
    "Budget exceeded": "Total simulated expenses are greater than the starting allowance",
    "Insufficient planned-payment coverage": "Upcoming commitments cannot be covered by remaining funds",
    "High discretionary spending": "A large share of the allowance went to optional / non-essential items",
}
INTENT_CRITERIA = {
    "wallet_balance": "User asks how much money they have or their tracked wallet balance",
    "remaining_budget": "User asks how much money is left this month or their remaining budget",
    "expenses_breakdown": "User asks where their money went, spending graph, or category breakdown",
    "upcoming_payments": "User asks about upcoming planned payments or due dates",
    "pocket_strength": "User asks about their Pocket Strength score or financial indicators",
    "planning_advice": "User asks how to plan remaining budget or daily allowance",
    "savings_goals": "User asks about savings goals or saving progress",
    "financial_concept": "User asks to explain a general financial concept such as stocks, bonds, diversification",
    "other": "General greeting, unrelated question, or unclear intent",
}

FALLBACK_KEYWORDS: dict[str, tuple[str, ...]] = {
    "Food": ("lunch", "dinner", "breakfast", "snack", "food", "canteen", "coffee", "tea", "grocer", "pizza", "meal", "khana", "chai"),
    "Travel": ("bus", "train", "metro", "cab", "taxi", "fuel", "petrol", "auto", "ticket", "uber", "oly", "commute"),
    "Education": ("book", "college", "fee", "tuition", "stationery", "course", "notebook", "pen", "study", "exam"),
    "Shopping": ("shirt", "shoes", "clothes", "dress", "gadget", "headphone", "amazon", "flipkart", "shop", "buy"),
    "Entertainment": ("movie", "game", "netflix", "spotify", "subscription", "concert", "cinema", "streaming"),
}


def deterministic_category(text: str) -> dict[str, Any]:
    lowered = (text or "").lower()
    scores = {cat: sum(1 for kw in kws if kw in lowered) for cat, kws in FALLBACK_KEYWORDS.items()}
    best = max(scores, key=scores.get)
    hit = scores[best]
    if hit == 0:
        probs = {c: round(1 / len(EXPENSE_CRITERIA), 4) for c in EXPENSE_CRITERIA}
        predicted = "Other"
        confidence = 0.0
    else:
        total = sum(scores.values()) + 0.6
        probs = {c: round((scores.get(c, 0) + (0.6 if c == "Other" else 0.0)) / total, 4) for c in EXPENSE_CRITERIA}
        predicted = best
        confidence = round(probs[best], 4)
    return {
        "predicted": predicted,
        "probabilities": probs,
        "confidence": confidence,
        "requires_confirmation": True,  # keyword heuristics are uncalibrated; always ask user to confirm
        "source": "deterministic_fallback",
        "error": {"code": "fallback_used", "message": "Prism unavailable; deterministic keyword suggestion shown for confirmation."},
    }


def _build_request(kind: str, text: str | None, state: dict[str, Any] | None) -> tuple[Any, dict[str, Any]]:
    if kind == "expense_category":
        if not text:
            raise ValueError("text is required for expense_category classification")
        return text[:4000], {"category": {"type": "choice", "instructions": "Which spending category best describes this transaction?", "criteria": EXPENSE_CRITERIA}}
    if kind == "budget_status":
        s = state or {}
        return s, {"status": {"type": "choice", "instructions": "Classify the budget situation using the computed utilization numbers.", "criteria": BUDGET_CRITERIA}}
    if kind == "game_outcome":
        return state or {"description": text or ""}, {"outcome": {"type": "choice", "instructions": "Classify this simulated monthly money game outcome.", "criteria": GAME_CRITERIA}}
    if kind == "intent":
        if not text:
            raise ValueError("text is required for intent classification")
        return text[:4000], {"intent": {"type": "choice", "instructions": "What is the user's intent?", "criteria": INTENT_CRITERIA}}
    raise ValueError(f"Unknown classification kind: {kind}")


def _validate_choice_answer(answer: dict[str, Any], question_key: str) -> dict[str, Any]:
    probs = answer.get("probabilities")
    predicted = answer.get("choice")
    if not isinstance(probs, dict) or not probs or not isinstance(predicted, str):
        raise SarvamError("invalid_response", "Prism returned malformed choice probabilities.", 502)
    if any(not isinstance(v, (int, float)) or v < 0 or v > 1 for v in probs.values()):
        raise SarvamError("invalid_response", "Prism returned out-of-range probabilities.", 502)
    total = sum(probs.values())
    if abs(total - 1.0) > 0.02:
        raise SarvamError("invalid_response", "Prism probabilities do not sum to 1.", 502)
    if predicted not in probs:
        raise SarvamError("invalid_response", "Prism predicted choice missing from probabilities.", 502)
    top_p = float(probs[predicted])
    return {
        "predicted": predicted,
        "probabilities": {k: round(float(v), 4) for k, v in probs.items()},
        "confidence": round(float(answer.get("confidence", top_p)), 4),
        "top_probability": round(top_p, 4),
        "requires_confirmation": top_p < CONFIDENCE_THRESHOLD,
        "source": "sarvam-prism",
        "error": None,
        "question_key": question_key,
    }


def classify(
    kind: str,
    text: str | None = None,
    state: dict[str, Any] | None = None,
    db: Any = None,
    user_id: int | None = None,
) -> dict[str, Any]:
    """Call real Prism Decisions API; fall back only on failure, never fabricate a Prism result."""
    try:
        prism_state, questions = _build_request(kind, text, state)
        body = post_sarvam(
            "/v2/systemone",
            {"model": "sarvam-prism", "state": prism_state, "questions": questions},
        )
        answers = body.get("answers")
        if not isinstance(answers, dict) or not answers:
            raise SarvamError("invalid_response", "Prism returned no answers.", 502, body.get("request_id"))
        qkey, qdef = next(iter(questions.items()))
        ans = answers.get(qkey)
        if not isinstance(ans, dict) or ans.get("type") != "choice":
            raise SarvamError("invalid_response", "Prism response missing expected choice answer.", 502)
        result = _validate_choice_answer(ans, qkey)
        result["usage"] = body.get("usage")
        result["kind"] = kind
        return result
    except (SarvamError, ValueError) as exc:
        err = exc.to_dict() if isinstance(exc, SarvamError) else {"code": "invalid_request", "message": str(exc)}
        fallback = deterministic_category(text or "") if kind == "expense_category" else {
            "predicted": None,
            "probabilities": {},
            "confidence": 0.0,
            "requires_confirmation": True,
            "source": "deterministic_fallback",
            "error": err,
            "kind": kind,
        }
        if kind == "expense_category":
            keyword_hint = fallback["predicted"]
            suggestion = None
            if db is not None and user_id is not None:
                from app.ml.model import suggest_category
                try:
                    suggestion = suggest_category(db, user_id, text or "")
                except Exception:  # noqa: BLE001 - model fallback must never break classification
                    suggestion = None
            if suggestion:
                fallback = {
                    **fallback,
                    **suggestion,
                    "keyword_hint": keyword_hint,
                    "error": err,
                    "kind": kind,
                }
            else:
                fallback["kind"] = kind
                fallback["error"] = err  # preserve the real failure reason instead of hiding it
        return fallback
