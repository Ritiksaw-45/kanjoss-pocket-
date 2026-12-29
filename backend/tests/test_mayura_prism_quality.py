"""Part 2: Mayura / Prism response quality and Sarvam API handling."""

import json

from app.ai import assistant, gateway, mayura
from app.ai.sarvam_client import SARVAM_BASE, SarvamError, post_sarvam
from app.core.config import get_settings
from app.services import game_chatbot
from tests.conftest import FakeHTTPResponse


def test_retry_only_on_transient_errors(client, user_headers, sarvam_calls, monkeypatch):
    monkeypatch.setenv("SARVAM_API_KEY", "test-key")
    monkeypatch.setenv("SARVAM_MAX_RETRIES", "1")
    get_settings.cache_clear()
    try:
        for status, expected in [(403, "invalid_api_key"), (402, "insufficient_quota"), (422, "invalid_request")]:
            before = len(sarvam_calls["calls"])
            sarvam_calls["responses"].append(FakeHTTPResponse({"detail": "terminal"}, status_code=status))
            try:
                post_sarvam("/translate", {"input": "x", "source_language_code": "hi-IN",
                                           "target_language_code": "en-IN", "model": "mayura:v1"})
                assert False, "expected SarvamError"
            except SarvamError as exc:
                assert exc.code == expected
            assert len(sarvam_calls["calls"]) - before == 1, f"HTTP {status} must not be retried"

        before = len(sarvam_calls["calls"])
        sarvam_calls["responses"].extend([
            FakeHTTPResponse({"detail": "overloaded"}, status_code=503),
            FakeHTTPResponse({"translated_text": "Hello", "source_language_code": "hi-IN"}),
        ])
        out = post_sarvam("/translate", {"input": "नमस्ते", "source_language_code": "hi-IN",
                                         "target_language_code": "en-IN", "model": "mayura:v1"})
        assert out["translated_text"] == "Hello"
        assert len(sarvam_calls["calls"]) - before == 2  # transient 503 recovered on retry
    finally:
        get_settings.cache_clear()


def test_wider_languages_auto_pivot_and_long_word_chunks(client, user_headers, sarvam_calls, monkeypatch):
    monkeypatch.setenv("SARVAM_API_KEY", "test-key")
    monkeypatch.setenv("SARVAM_TRANSLATE_WIDER_LANGUAGES", "true")
    get_settings.cache_clear()
    try:
        assert mayura._model_for("auto", "mr-IN") == "mayura:v1"
        assert mayura._model_for("auto", "ur-IN") == "sarvam-translate:v1"
        assert mayura._model_for("en-IN", "ur-IN") == "sarvam-translate:v1"
        # auto + wider target must pivot via Mayura detection, never send source=auto to sarvam-translate:v1
        sarvam_calls["responses"].extend([
            FakeHTTPResponse({"translated_text": "Hello", "source_language_code": "hi-IN"}),
            FakeHTTPResponse({"translated_text": "سلام", "source_language_code": "en-IN"}),
        ])
        res = mayura.translate("नमस्ते", "auto", "ur-IN")
        assert res["translated_text"] == "سلام"
        assert res["source_language_code"] == "hi-IN"
        sent = [(c["json"]["source_language_code"], c["json"]["target_language_code"], c["json"]["model"]) for c in sarvam_calls["calls"][-2:]]
        assert sent == [("auto", "en-IN", "mayura:v1"), ("en-IN", "ur-IN", "sarvam-translate:v1")]

        # sarvam-translate:v1 supports 2000-char chunks; hard-slice a single 2500-char word.
        sarvam_calls["responses"].extend([
            FakeHTTPResponse({"translated_text": "A", "source_language_code": "en-IN"}),
            FakeHTTPResponse({"translated_text": "B", "source_language_code": "en-IN"}),
        ])
        long_res = mayura.translate("x" * 2500, "en-IN", "ur-IN")
        assert long_res["translated_text"] == "AB"
        assert [len(c["json"]["input"]) for c in sarvam_calls["calls"][-2:]] == [2000, 500]
        assert all(c["json"]["mode"] == "formal" for c in sarvam_calls["calls"][-2:])

        # Unsupported language fails locally with a clear structured error, no outbound call.
        before = len(sarvam_calls["calls"])
        bad = mayura.translate("Hello", "en-IN", "xx-XX")
        assert bad["error"]["code"] == "unsupported_language"
        assert len(sarvam_calls["calls"]) == before
    finally:
        get_settings.cache_clear()


def test_chat_auto_detects_typed_language_and_grounds_budget(client, user_headers, sarvam_calls):
    h, _ = user_headers
    client.patch("/api/settings", headers=h, json={"starting_balance": "1000.00"})
    assert client.post("/api/budgets", headers=h, json={"period": "monthly", "total_limit": "800.00"}).status_code == 201
    client.post("/api/transactions", headers=h, json={
        "amount": "200.00", "type": "expense", "category": "Food", "description": "Lunch"
    })
    client.post("/api/payments", headers=h, json={
        "title": "College fees", "amount": "300.00", "due_date": "2027-03-15"
    })
    sarvam_calls["responses"].extend([
        # Typed Hindi while UI language is Marathi -> auto detects Hindi, not Marathi.
        FakeHTTPResponse({"translated_text": "How much money is remaining this month?", "source_language_code": "hi-IN"}),
        FakeHTTPResponse({}, status_code=403),  # LLM unavailable -> deterministic grounded answer
        FakeHTTPResponse({"translated_text": "उरलेले बजेट", "source_language_code": "en-IN"}),
    ])
    res = client.post("/api/ai/chat", headers=h, json={
        "message": "इस महीने कितना पैसा बचा है?", "language": "mr-IN"
    })
    assert res.status_code == 200
    body = res.json()
    assert body["detected_language"] == "hi-IN"
    assert body["translation"]["incoming"]["direction"] == "hi-IN → en-IN"
    assert sarvam_calls["calls"][0]["json"]["source_language_code"] == "auto"
    assert body["translation"]["outgoing"]["applied"] is True
    assert "300.00" in body["english_answer"]  # real unpaid payments, not hardcoded 0.00


def test_output_guardrail_accepts_disclaimer_and_blocks_bare_rupee_figures():
    clean, err = gateway.validate_model_output(
        "As Mayura, I can only use your verified facts: your tracked wallet balance is ₹0.00. "
        "This is educational, not financial advice.",
        {"0.00"},
    )
    assert err is None and clean is not None
    blocked, err = gateway.validate_model_output("That costs 500 rupees.", {"0.00"})
    assert blocked is None and err["code"] == "output_guardrail"


def test_intent_routing_and_pocket_strength_single_compute(client, user_headers, db_session, monkeypatch):
    assert assistant.detect_intent("What is a credit score?", allow_prism=False) == "financial_concept"
    assert assistant.detect_intent("How do I plan my budget?", allow_prism=False) == "planning_advice"
    assert assistant.detect_intent("Explain what a mutual fund is", allow_prism=False) == "financial_concept"

    calls = {"n": 0}
    original = assistant.pocket_strength

    def counted(db, user_id):
        calls["n"] += 1
        return original(db, user_id)

    monkeypatch.setattr(assistant, "pocket_strength", counted)
    _, user = user_headers
    facts = assistant.gather_facts(db_session, user["id"], "pocket_strength")
    assert calls["n"] == 1
    assert "score" in facts["pocket_strength"]


def test_guided_options_localized_and_prism_guard_fails_closed(client, user_headers, sarvam_calls, monkeypatch):
    h, _ = user_headers
    game_chatbot._OPTION_TRANSLATIONS.clear()
    sarvam_calls["responses"].extend([
        FakeHTTPResponse({"translated_text": "काय समजायचे आहे?", "source_language_code": "en-IN"}),
    ] + [
        FakeHTTPResponse({"translated_text": f"पर्याय {i}", "source_language_code": "en-IN"})
        for i in range(5)
    ])
    res = client.post("/api/game/chat", headers=h, json={"node_id": "root", "target_language": "mr-IN"})
    assert res.status_code == 200
    body = res.json()
    assert body["translated_reply"] == "काय समजायचे आहे?"
    assert body["options"][0]["label"] == "पर्याय 0"
    # Translation failure is surfaced rather than silently ignored.
    game_chatbot._OPTION_TRANSLATIONS.clear()
    sarvam_calls["responses"].extend([
        FakeHTTPResponse({"translated_text": "पुढील", "source_language_code": "en-IN"}),
        FakeHTTPResponse({"detail": "bad key"}, status_code=403),
    ])
    err_res = client.post("/api/game/chat", headers=h, json={"node_id": "candlesticks", "target_language": "mr-IN"}).json()
    assert err_res["translation_error"] is not None
    assert err_res["options"][0]["label"]  # English fallback retained

    from app.ai import game_tutor
    malformed = FakeHTTPResponse({
        "model": "sarvam-prism",
        "answers": {
            "intent": {"type": "choice", "choice": "concept_explanation",
                       "probabilities": {"concept_explanation": 0.95}},
            "asks_for_advice": {"type": "noul", "noul": 5.0},
        },
    })
    sarvam_calls["responses"].append(malformed)
    intent, intent_info, guard_info = game_tutor._prism_decide("What is a candlestick?")
    assert intent is None
    assert intent_info["source"] == "deterministic_fallback"
    assert guard_info["blocked"] is True  # invalid guardrail fails closed


def test_chat_completions_disables_reasoning_to_avoid_empty_content(sarvam_calls, monkeypatch):
    """sarvam-105b reasoning traces count toward max_tokens and can leave content empty."""
    monkeypatch.setenv("SARVAM_API_KEY", "test-key")
    get_settings.cache_clear()
    try:
        sarvam_calls["responses"].append(FakeHTTPResponse({
            "id": "chatcmpl-test", "created": 1767000000, "model": "sarvam-105b", "object": "chat.completion",
            "choices": [{"index": 0, "message": {"content": "Diversification spreads risk.", "role": "assistant"},
                         "finish_reason": "stop"}],
        }))
        body = post_sarvam("/v2/chat/completions", {
            "model": "sarvam-105b",
            "messages": [{"role": "user", "content": "What is diversification?"}],
            "temperature": 0.2,
            "max_tokens": 600,
        })
        assert body["choices"][0]["message"]["content"] == "Diversification spreads risk."
        assert sarvam_calls["calls"][-1]["json"]["reasoning_effort"] == "none"
    finally:
        get_settings.cache_clear()
