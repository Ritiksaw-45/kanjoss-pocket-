"""Invest & Learn Financial Learning Chatbot.

Combines:
1. Sarvam Prism decision-tree routing (POST /v2/systemone, model: sarvam-prism)
2. Mayura translation layer (POST /translate, model: mayura:v1)
3. Structured educational knowledge & safe portfolio explanation.
Strictly educational — never executes trades, never gives guaranteed returns or buy/sell advice.
"""

from typing import Any

from app.ai import mayura, prism

DECISION_TREE: dict[str, dict[str, Any]] = {
    "root": {
        "prompt": "What would you like to understand in the stock market today?",
        "options": [
            {"id": "candlesticks", "label": "Candlestick charts"},
            {"id": "trends", "label": "Price trends"},
            {"id": "volume", "label": "Trading volume"},
            {"id": "sr", "label": "Support and resistance"},
            {"id": "portfolio", "label": "My virtual portfolio P&L"},
        ],
    },
    "candlesticks": {
        "prompt": "Great choice! What part of candlesticks would you like to explore?",
        "options": [
            {"id": "ohlc", "label": "Open, High, Low & Close (OHLC)"},
            {"id": "doji_hammer", "label": "Doji & Hammer patterns"},
        ],
    },
    "ohlc": {
        "explanation": (
            "Each candlestick summarizes a time period with 4 prices: Open (start), High (peak), "
            "Low (bottom), and Close (end). Green means Close > Open (buyers led); red means Close < Open."
        ),
        "recommended_lesson": {"id": "alchemy-2-ohlc", "title": "Level 2: OHLC"},
        "options": [{"id": "root", "label": "Ask another topic"}],
    },
    "doji_hammer": {
        "explanation": (
            "A Doji has Open and Close nearly equal (indecision). A Hammer has a small body and long lower "
            "wick after a decline, showing buyers stepped in. Neither pattern guarantees a reversal!"
        ),
        "recommended_lesson": {"id": "alchemy-3-doji-hammer", "title": "Level 3: Doji & Hammer"},
        "options": [{"id": "root", "label": "Ask another topic"}],
    },
    "trends": {
        "explanation": (
            "An uptrend makes higher highs and higher lows. A downtrend makes lower highs and lower lows. "
            "A sideways market moves in a horizontal range. Always zoom out to see the broader trend."
        ),
        "recommended_lesson": {"id": "alchemy-4-sr-trends", "title": "Level 4: Trends & S/R"},
        "options": [{"id": "root", "label": "Ask another topic"}],
    },
    "volume": {
        "explanation": (
            "Volume is the number of shares traded in a period. High volume shows strong participation "
            "behind a price move; low volume means fewer participants."
        ),
        "recommended_lesson": {"id": "alchemy-4-volume-ma", "title": "Level 4: Volume & Moving Averages"},
        "options": [{"id": "root", "label": "Ask another topic"}],
    },
    "sr": {
        "explanation": (
            "Support is a price zone where falling prices previously paused as buyers stepped in. "
            "Resistance is where rising prices previously faced sellers. These are zones, not guarantees."
        ),
        "recommended_lesson": {"id": "alchemy-4-sr-trends", "title": "Level 4: Support & Resistance"},
        "options": [{"id": "root", "label": "Ask another topic"}],
    },
    "portfolio": {
        "explanation": (
            "Your virtual portfolio shows Unrealized P&L (paper gain/loss on shares you still hold) and "
            "Realized P&L (gain/loss locked in after selling). A loss can happen when the latest delayed "
            "price is below your average purchase price."
        ),
        "recommended_lesson": {"id": "alchemy-5-practice", "title": "Level 5: Practical Chart Reading"},
        "options": [{"id": "root", "label": "Ask another topic"}],
    },
}

CONCEPT_FAQ: dict[str, tuple[str, str, str | None]] = {
    "candlestick": ("Candlestick", "A candlestick shows Open, High, Low, and Close prices for one time period. Green means Close > Open; red means Close < Open.", "alchemy-2-ohlc"),
    "bullish": ("Bullish", "Bullish means an optimistic expectation that prices may rise, or a period where buyers dominated.", "alchemy-1-prices"),
    "bearish": ("Bearish", "Bearish means a cautious expectation that prices may fall, or a period where sellers dominated.", "alchemy-1-prices"),
    "dividend": ("Dividend", "A dividend is a portion of a company's profit distributed to shareholders, usually per share. Dividends are not guaranteed.", "alchemy-1-stock"),
    "market cap": ("Market Capitalization", "Market cap is Share Price × Total Outstanding Shares. It estimates a company's total market value (Large, Mid, or Small cap).", "alchemy-1-stock"),
    "p/e": ("P/E Ratio", "Price-to-Earnings (P/E) compares a company's share price to its earnings per share. It helps compare valuation, not predict returns.", "alchemy-1-stock"),
    "investing": ("Investing vs Trading", "Investing focuses on long-term ownership and compounding (years). Trading focuses on shorter-term price movements (days/weeks) and typically carries higher risk.", "alchemy-1-stock"),
    "support": ("Support & Resistance", "Support is a zone where falling prices previously bounced; resistance is where rising prices previously stalled. Levels can break anytime.", "alchemy-4-sr-trends"),
    "loss": ("Portfolio Loss", "A loss appears when the current market price is below your average buy price (unrealized) or when you sell below your buy price (realized).", "alchemy-5-practice"),
}

SAFETY_NOTE = (
    "Educational assistant only — not financial advice. Simulations use virtual money and may "
    "reflect delayed market data. No returns are guaranteed."
)

_OPTION_TRANSLATIONS: dict[tuple[str, str], str] = {}


def _translate_options(options: list[dict[str, Any]], target_language: str) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    """Localize guided option labels with Mayura; keep English labels if translation fails."""
    if target_language == "en-IN" or not options:
        return options, None
    out: list[dict[str, Any]] = []
    error = None
    for opt in options:
        label = str(opt.get("label") or "")
        key = (target_language, label)
        if key not in _OPTION_TRANSLATIONS:
            tr = mayura.english_to_language(label, target_language)
            if tr.get("applied") and tr.get("translated_text"):
                _OPTION_TRANSLATIONS[key] = tr["translated_text"]
            else:
                error = error or tr.get("error")
        out.append({**opt, "label": _OPTION_TRANSLATIONS.get(key, label)})
    if len(_OPTION_TRANSLATIONS) > 500:
        _OPTION_TRANSLATIONS.clear()
    return out, error


def answer_game_chat(
    message: str,
    node_id: str | None = None,
    target_language: str = "en-IN",
    portfolio_context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Process either a decision-tree node selection or a free-form educational question."""
    # 1. Guided decision-tree branch
    if node_id and node_id in DECISION_TREE:
        node = DECISION_TREE[node_id]
        reply_en = node.get("explanation") or node.get("prompt", "")
        translated = None
        translation_error = None
        if target_language != "en-IN" and reply_en:
            tr = mayura.english_to_language(reply_en, target_language)
            translated = tr.get("translated_text") if tr.get("applied") else None
            translation_error = tr.get("error")
        options, option_error = _translate_options(node.get("options", []), target_language)
        return {
            "mode": "decision_tree",
            "node_id": node_id,
            "term": None,
            "reply": reply_en,
            "translated_reply": translated,
            "target_language": target_language,
            "translation_error": translation_error or option_error,
            "options": options,
            "recommended_lesson": node.get("recommended_lesson"),
            "prism_source": "decision_tree",
            "safety_note": SAFETY_NOTE,
        }

    # 2. Free-form question (optionally translate input to English via Mayura)
    text_en = message.strip()
    if target_language != "en-IN" and text_en:
        in_tr = mayura.language_to_english(text_en, "auto" if target_language != "en-IN" else "en-IN")
        if in_tr.get("applied") and in_tr.get("translated_text"):
            text_en = in_tr["translated_text"]

    # Classify intent with Sarvam Prism (graceful fallback if API key is missing/unreachable)
    prism_res = prism.classify("intent", text=text_en)
    lowered = text_en.lower()

    term = None
    reply_en = None
    rec_lesson = None
    for kw, (label, explanation, lesson_id) in CONCEPT_FAQ.items():
        if kw in lowered:
            term = label
            reply_en = f"{label}: {explanation}"
            if lesson_id:
                rec_lesson = {"id": lesson_id, "title": f"Related lesson: {label}"}
            break

    if not reply_en:
        if "portfolio" in lowered or "p&l" in lowered or "profit" in lowered:
            term = "Virtual Portfolio"
            if portfolio_context:
                reply_en = (
                    f"Your virtual portfolio currently has ₹{portfolio_context.get('cash', '0.00')} cash, "
                    f"total value ₹{portfolio_context.get('total_value', '0.00')}, and overall P&L "
                    f"₹{portfolio_context.get('total_pnl', '0.00')}. Remember this uses delayed/sample "
                    "prices for learning only."
                )
            else:
                reply_en = CONCEPT_FAQ["loss"][1]
            rec_lesson = {"id": "alchemy-5-practice", "title": "Level 5: Practical Chart Reading"}
        else:
            reply_en = (
                "I can help explain stock market terms (like candlestick, bullish, dividend, P/E ratio, "
                "support & resistance), your simulated portfolio, or guide you step-by-step. "
                "Choose a topic below to start!"
            )

    translated = None
    translation_error = None
    if target_language != "en-IN":
        tr = mayura.english_to_language(reply_en, target_language)
        translated = tr.get("translated_text") if tr.get("applied") else None
        translation_error = tr.get("error")

    return {
        "mode": "free_form",
        "node_id": "root",
        "term": term,
        "reply": reply_en,
        "translated_reply": translated,
        "target_language": target_language,
        "translation_error": translation_error,
        "options": DECISION_TREE["root"]["options"],
        "recommended_lesson": rec_lesson,
        "prism_intent": prism_res.get("predicted"),
        "prism_source": prism_res.get("source"),
        "safety_note": SAFETY_NOTE,
    }
