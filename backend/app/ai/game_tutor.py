"""Game-only financial learning chatbot: Mayura translate + Sarvam Prism decision tree.

Guardrails:
  - Educational only. Never executes real or simulated trades from chat.
  - Never predicts prices or promises returns; past patterns do not guarantee future prices.
  - Every personal figure comes from the database, computed in Python.
  - Sarvam API key stays server-side (SARVAM_API_KEY) via app.ai.sarvam_client.
"""

import json
from typing import Any

from sqlalchemy.orm import Session

from app.ai import gateway, mayura, prism
from app.ai.assistant import CONCEPTS
from app.ai.sarvam_client import SarvamError, get_settings, post_sarvam
from app.financial.engine import remaining_money
from app.models.entities import GameAccount, GameHolding, GameTrade
from app.services.market_data import ALLOWED_SYMBOLS

GAME_INTENT_CRITERIA = {
    "concept_explanation": "User asks to explain a financial or market concept, such as stocks, volatility, diversification, candlesticks, indices, or risk",
    "portfolio_review": "User asks about their virtual game cash, holdings, portfolio value, P&L, or trade history",
    "market_data_explanation": "User asks about a stock price, delayed market data, sample data, or how historical charts work",
    "simulation_guide": "User asks how the virtual trading simulation works, how to buy or sell virtual shares, or how the game balance was chosen",
    "other": "Greeting, unrelated topic, or unclear question",
}

ADVICE_CRITERIA = {
    "true": "Requests a price prediction, guaranteed profit, buy/sell recommendation, or real-money investment advice",
    "false": "Asks for a definition, explains a concept, reviews recorded virtual portfolio figures, or asks how the simulation works",
}

GUARDRAIL_MESSAGE = (
    "I can only provide financial education inside this virtual simulation. I cannot predict stock prices, "
    "guarantee returns, or tell you what to buy or sell with real money. Past patterns do not guarantee future "
    "prices, and all trading here is simulated with delayed or historical educational data. Try asking what a "
    "concept means, how the game works, or for a summary of your virtual portfolio."
)

ADVICE_KEYWORDS = (
    "predict", "price will", "guaranteed return", "guaranteed profit", "double my money",
    "should i buy", "should i sell", "recommend a stock", "which stock should",
    "invest my real", "real money investment", "buy now and sell",
)

MINIMAL_GAME_FACT_KEYS = (
    "is_virtual", "cash", "starting_balance", "holdings_count", "invested",
    "holdings_value_at_last_execution_price", "unrealized_pnl_at_last_execution_price",
    "realized_pnl_from_sells", "total_trades", "available_after_commitments", "market_data_note",
)

SUGGESTED_QUESTIONS = [
    "What is a stock?",
    "How does the virtual trading game work?",
    "Summarize my virtual portfolio.",
    "Why is the market data delayed?",
    "What is diversification?",
]


def _game_facts(db: Session, user_id: int) -> dict[str, Any]:
    account = db.query(GameAccount).filter(GameAccount.user_id == user_id).first()
    holdings = db.query(GameHolding).filter(GameHolding.user_id == user_id).all()
    sells = db.query(GameTrade).filter(GameTrade.user_id == user_id, GameTrade.action == "sell").all()
    buys = db.query(GameTrade).filter(GameTrade.user_id == user_id, GameTrade.action == "buy").all()
    rem = remaining_money(db, user_id)
    cash = float(account.cash) if account else 0.0
    starting = float(account.starting_balance) if account else 0.0
    invested = sum(float(h.invested) for h in holdings)
    current_value = sum(float(h.quantity) * float(h.current_price) for h in holdings)
    realized = sum(float(t.realized_pnl or 0) for t in sells)
    return {
        "is_virtual": True,
        "cash": round(cash, 2),
        "starting_balance": round(starting, 2),
        "holdings_count": len(holdings),
        "holdings": [
            {"symbol": h.symbol, "quantity": float(h.quantity), "avg_price": float(h.avg_price),
             "last_execution_price": float(h.current_price)}
            for h in holdings
        ],
        "invested": round(invested, 2),
        "holdings_value_at_last_execution_price": round(current_value, 2),
        "unrealized_pnl_at_last_execution_price": round(current_value - invested, 2),
        "realized_pnl_from_sells": round(realized, 2),
        "total_trades": len(buys) + len(sells),
        "available_after_commitments": str(rem["available_after_commitments"]),
        "market_data_note": "Delayed/historical daily closing prices; sample fallback is clearly labelled is_sample=true.",
        "available_symbols": sorted(ALLOWED_SYMBOLS.keys()),
    }


def _deterministic_answer(intent: str, facts: dict[str, Any], question: str) -> str:
    lowered = question.lower()
    if intent == "portfolio_review":
        return (
            f"In your virtual game account, cash is ₹{facts['cash']:.2f} out of a ₹{facts['starting_balance']:.2f} "
            f"starting balance, with {facts['holdings_count']} holding(s) and {facts['total_trades']} simulated trade(s). "
            f"Realized P&L from completed sells is ₹{facts['realized_pnl_from_sells']:.2f}, and unrealized P&L at the "
            f"last execution price is ₹{facts['unrealized_pnl_at_last_execution_price']:.2f}. "
            "Current market values use delayed/historical prices and can change. No real money is involved."
        )
    if intent == "market_data_explanation":
        return (
            "Invest & Learn uses historical daily closing prices from public market data providers (delayed, never "
            "real-time). If the provider cannot be reached, the app clearly labels a fictional SAMPLE educational "
            "dataset instead of inventing live prices. Charts and past patterns are for learning only and do not "
            "guarantee future prices."
        )
    if intent == "simulation_guide":
        return (
            f"The game starts with virtual cash equal to your remaining unplanned monthly money "
            f"(₹{facts['available_after_commitments']} at initialization). It is stored separately from your real "
            "tracked wallet and never spends real money. Choose a symbol in Explore Stocks or Buy / Sell, then place "
            "a simulated buy or sell at the latest delayed closing price. Holdings, weighted average cost, realized "
            "and unrealized P&L, watchlist, and trade history are saved across sessions. If you change your monthly "
            "expense plan, the app asks whether to reset or keep your existing game — it never resets automatically."
        )
    if intent == "concept_explanation":
        for phrases, explanation in CONCEPTS:
            if any(p in lowered for p in phrases):
                return explanation
        return (
            "Ask about stocks, bonds, diversification, volatility, market indices, mutual funds, emergency funds, "
            "compounding, or budgeting. All market content here is educational and simulated — never investment advice."
        )
    return (
        "I'm the Invest & Learn assistant. I can explain financial concepts, your virtual portfolio, delayed market "
        "data, and how the simulation works. I cannot predict prices or recommend real investments. "
        "Educational only — past patterns do not guarantee future prices."
    )


def _minimal_game_facts(facts: dict[str, Any]) -> dict[str, Any]:
    return {key: facts[key] for key in MINIMAL_GAME_FACT_KEYS if key in facts}


def _llm_answer(english_question: str, intent: str, facts: dict[str, Any]) -> tuple[str | None, dict[str, Any] | None]:
    settings = get_settings()
    if not settings.sarvam_configured:
        return None, {"code": "missing_configuration", "message": "SARVAM_API_KEY not configured; deterministic explainer used."}
    minimal = _minimal_game_facts(facts)
    system = (
        gateway.system_preamble()
        + "You are Mayura, the educational assistant for the virtual Invest & Learn stock market simulation "
        "inside Kanjoos Pocket AI for students.\n"
        "Strict rules:\n"
        "(1) Answer in simple, friendly English, 2-5 short sentences.\n"
        "(2) Use ONLY the verified game facts JSON below for any personal portfolio numbers. Never invent prices, "
        "holdings, balances, or returns.\n"
        "(3) State clearly that all trading is virtual/simulated with delayed or historical educational data and "
        "that no real money moves.\n"
        "(4) Never give price predictions, guaranteed returns, or buy/sell recommendations. Always include the "
        "warning that past patterns do not guarantee future prices when discussing market movements.\n"
        "(5) Do not suggest real-world investment actions.\n"
        f"Decision-tree intent: {intent}\n"
        + gateway.facts_block(minimal)
    )
    payload = {
        "model": settings.sarvam_chat_model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": gateway.wrap_untrusted_question(english_question)},
        ],
        "temperature": 0.2,
        "max_tokens": 500,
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


def _prism_decide(english_question: str) -> tuple[str, dict[str, Any], dict[str, Any]]:
    """Run the Prism decision tree: intent choice + advice-safety yes/no on the same state."""
    try:
        body = post_sarvam(
            "/v2/systemone",
            {
                "model": "sarvam-prism",
                "state": english_question[:4000],
                "questions": {
                    "intent": {
                        "type": "choice",
                        "instructions": "Which learning intent best describes this question about the virtual stock game?",
                        "criteria": GAME_INTENT_CRITERIA,
                    },
                    "asks_for_advice": {
                        "type": "noul",
                        "instructions": "Does this request ask for a price prediction, guaranteed profit, or real investment advice?",
                        "criteria": ADVICE_CRITERIA,
                    },
                },
            },
        )
        answers = body.get("answers") or {}
        intent_ans = answers.get("intent") or {}
        guard_ans = answers.get("asks_for_advice") or {}
        probs = intent_ans.get("probabilities") or {}
        intent = intent_ans.get("choice") if intent_ans.get("type") == "choice" else None
        if intent not in GAME_INTENT_CRITERIA or not isinstance(probs, dict) or not probs:
            raise SarvamError("invalid_response", "Prism returned an unknown intent choice or malformed probabilities.", 502)
        if any(not isinstance(v, (int, float)) or v < 0 or v > 1 for v in probs.values()) or abs(sum(probs.values()) - 1.0) > 0.02:
            raise SarvamError("invalid_response", "Prism returned out-of-range or unnormalised probabilities.", 502)
        if guard_ans.get("type") != "noul":
            raise SarvamError("invalid_response", "Prism response missing expected noul advice guardrail.", 502)
        advice_prob = float(guard_ans.get("noul"))
        if not 0.0 <= advice_prob <= 1.0:
            raise SarvamError("invalid_response", "Prism returned an out-of-range advice probability.", 502)
        intent_info = {
            "source": "sarvam-prism",
            "predicted": intent,
            "confidence": round(float(probs.get(intent, 0.0)), 4),
            "probabilities": {k: round(float(v), 4) for k, v in probs.items()},
        }
        guard_info = {
            "source": "sarvam-prism",
            "asks_for_advice_probability": round(advice_prob, 4),
            "blocked": advice_prob >= 0.65,
        }
        return intent, intent_info, guard_info
    except (SarvamError, ValueError, TypeError) as exc:
        err = exc.to_dict() if isinstance(exc, SarvamError) else {"code": "invalid_request", "message": str(exc)}
        return None, {"source": "deterministic_fallback", "predicted": None, "confidence": 0.0, "error": err}, {
            "source": "deterministic_fallback",
            "asks_for_advice_probability": 0.0,
            # A malformed guardrail answer must fail closed, never silently disable the check.
            "blocked": err.get("code") == "invalid_response",
            "error": err,
        }


def respond(db: Session, user_id: int, message: str, language: str) -> dict[str, Any]:
    """Mayura → Prism decision tree → computed game facts → Sarvam 105B → Mayura."""
    user_display = message
    detected = language
    translation_in: dict[str, Any] = {"applied": False, "direction": None, "model": None, "error": None}
    translation_out: dict[str, Any] = {"applied": False, "direction": None, "model": None, "error": None}

    sanitized = gateway.sanitize_user_input(message)
    if gateway.detect_prompt_injection(sanitized):
        return {
            "user_message": user_display,
            "assistant_message": gateway.REFUSAL_MESSAGE,
            "english_answer": gateway.REFUSAL_MESSAGE,
            "language": language,
            "detected_language": detected,
            "intent": "safety_refusal",
            "translation": {"applied": False, "direction": None, "model": None, "error": None},
            "generation_source": "prompt_injection_guardrail",
            "generation_error": {"code": "prompt_injection_blocked", "message": "Untrusted instructions were not sent to the model."},
            "computed_facts": {},
            "decision_tree": {
                "nodes": ["input_guardrail"],
                "educational_only": True,
                "executes_trades": False,
                "suggested_questions": SUGGESTED_QUESTIONS,
            },
        }

    # Node 1: Mayura translation into English
    incoming = mayura.language_to_english(sanitized, "auto" if language != "en-IN" else "en-IN")
    english_question = incoming["translated_text"] or sanitized
    detected = incoming.get("detected_language") or language
    if incoming.get("applied"):
        translation_in = {
            "applied": True, "direction": f"{detected} → en-IN",
            "model": incoming.get("model"), "error": None,
        }
    elif incoming.get("error"):
        translation_in = {
            "applied": False, "direction": f"{language} → en-IN",
            "model": None, "error": incoming["error"],
        }

    # Node 2: Prism decision tree (intent + advice guardrail)
    prism_intent, intent_info, guard_info = _prism_decide(english_question)

    # Fallback intent routing for deterministic behaviour when Prism is unavailable
    if prism_intent is None:
        lowered = english_question.lower()
        if any(k in lowered for k in ("portfolio", "my cash", "my holding", "my p&l", "my trade", "my balance")):
            prism_intent = "portfolio_review"
        elif any(k in lowered for k in ("delay", "sample", "price data", "historical", "chart data", "yahoo")):
            prism_intent = "market_data_explanation"
        elif any(k in lowered for k in ("how does", "how do i", "how to play", "simulation", "reset", "game work")):
            prism_intent = "simulation_guide"
        elif any(p in lowered for phrases, _ in CONCEPTS for p in phrases) or "what is" in lowered or "explain" in lowered:
            prism_intent = "concept_explanation"
        else:
            prism_intent = "other"
        intent_info["predicted"] = prism_intent
        intent_info["source"] = "deterministic_fallback"

    # Node 3: Python-computed verified game facts (no invented numbers)
    facts = _game_facts(db, user_id)

    # Node 4: Guardrail or grounded completions
    generation_source = "deterministic_grounded"
    gen_error = None
    # Fail-safe: deterministic keyword guard applies even if Prism is unavailable.
    local_advice = any(k in english_question.lower() for k in ADVICE_KEYWORDS)
    blocked = bool(guard_info.get("blocked")) or local_advice
    if local_advice:
        guard_info["blocked"] = True
        guard_info["source"] = "deterministic_advice_guardrail"
    if blocked:
        english_answer = GUARDRAIL_MESSAGE
        generation_source = "educational_guardrail"
    else:
        english_answer, gen_error = _llm_answer(english_question, prism_intent, facts)
        if english_answer:
            generation_source = "sarvam_chat"
        else:
            english_answer = _deterministic_answer(prism_intent, facts, english_question)

    # Node 5: Mayura translation back to the user's language
    final_answer = english_answer
    if language != "en-IN":
        outgoing = mayura.english_to_language(english_answer, language)
        if outgoing["translated_text"]:
            final_answer = outgoing["translated_text"]
            translation_out = {
                "applied": True, "direction": f"en-IN → {language}",
                "model": outgoing.get("model"), "error": None,
            }
        else:
            translation_out = {
                "applied": False, "direction": f"en-IN → {language}",
                "model": outgoing.get("model"), "error": outgoing.get("error"),
            }

    translation_errors = [e for e in (translation_in["error"], translation_out["error"]) if e]
    decision_tree = {
        "nodes": [
            "mayura_source_translation",
            "prism_intent_choice",
            "prism_advice_guardrail",
            "python_verified_game_facts",
            "sarvam_105b_grounded_explanation" if generation_source == "sarvam_chat" else generation_source,
            "mayura_target_translation",
        ],
        "prism_intent": intent_info,
        "guardrail": guard_info,
        "educational_only": True,
        "executes_trades": False,
        "suggested_questions": SUGGESTED_QUESTIONS,
    }

    return {
        "user_message": user_display,
        "assistant_message": final_answer,
        "english_answer": english_answer,
        "language": language,
        "detected_language": detected,
        "intent": "educational_guardrail" if blocked else prism_intent,
        "translation": {
            "applied": translation_in["applied"] or translation_out["applied"],
            "direction": (translation_in["direction"] if translation_in["applied"]
                          else translation_out["direction"] if translation_out["applied"] else None),
            "incoming": translation_in,
            "outgoing": translation_out,
            "model": translation_out["model"] or translation_in["model"],
            "error": translation_errors[0] if translation_errors else None,
        },
        "generation_source": generation_source,
        "generation_error": gen_error,
        "computed_facts": {
            "virtual_cash": facts["cash"],
            "starting_balance": facts["starting_balance"],
            "holdings_count": facts["holdings_count"],
            "realized_pnl": facts["realized_pnl_from_sells"],
            "is_virtual": True,
        },
        "decision_tree": decision_tree,
    }
