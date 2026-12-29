import json

from app.ai import mayura, prism
from app.ai.sarvam_client import SARVAM_BASE, SarvamError
from tests.conftest import FakeHTTPResponse


def test_mayura_exact_request_payload_and_chunking(client, user_headers, sarvam_calls):
    h, _ = user_headers
    sarvam_calls["responses"].extend([
        FakeHTTPResponse({"translated_text": "नमस्ते", "source_language_code": "en-IN", "request_id": "r1"}),
        FakeHTTPResponse({"translated_text": "दुसरा भाग", "source_language_code": "en-IN", "request_id": "r2"}),
        FakeHTTPResponse({"translated_text": "भाग 3", "source_language_code": "en-IN", "request_id": "r3"}),
        FakeHTTPResponse({"translated_text": "नमस्ते", "source_language_code": "en-IN", "request_id": "r4"}),
        FakeHTTPResponse({"translated_text": "दुसरा भाग", "source_language_code": "en-IN", "request_id": "r5"}),
        FakeHTTPResponse({"translated_text": "भाग 3", "source_language_code": "en-IN", "request_id": "r6"}),
    ])
    resp = client.post("/api/ai/translate", headers=h, json={
        "input": "word " * 180, "source_language_code": "en-IN", "target_language_code": "mr-IN"
    })
    assert resp.status_code == 200
    assert resp.json()["model"] == "mayura:v1"
    assert len(sarvam_calls["calls"]) == 1
    for call in sarvam_calls["calls"]:
        assert call["url"] == SARVAM_BASE + "/translate"
        assert call["headers"]["api-subscription-key"]
        assert call["json"]["model"] == "mayura:v1"
        assert call["json"]["source_language_code"] == "en-IN"
        assert call["json"]["target_language_code"] == "mr-IN"
        assert len(call["json"]["input"]) <= 1000

    # API enforces Mayura's 1000-char limit; the library splits longer text into <=1000-char chunks.
    assert client.post("/api/ai/translate", headers=h, json={
        "input": "word " * 260, "source_language_code": "en-IN", "target_language_code": "mr-IN"
    }).status_code == 422
    long_res = mayura.translate("word " * 260, "en-IN", "mr-IN")
    assert long_res["translated_text"] == "दुसरा भाग भाग 3"
    assert len(sarvam_calls["calls"]) == 3  # 1 API chunk + 2 long-text chunks
    assert all(len(c["json"]["input"]) <= 1000 for c in sarvam_calls["calls"])

    assert len(mayura.MAYURA_LANGUAGES) == 11
    assert "od-IN" in mayura.MAYURA_LANGUAGES
    assert mayura._chunks("a " * 1600)[-1].strip() != ""


def test_mayura_pivot_and_error_mapping(client, user_headers, sarvam_calls, monkeypatch):
    h, _ = user_headers
    monkeypatch.setenv("SARVAM_API_KEY", "test-key")
    from app.core.config import get_settings
    get_settings.cache_clear()
    try:
        sarvam_calls["responses"].append(FakeHTTPResponse({"detail": "bad key"}, status_code=403))
        res = mayura.translate("नमस्ते", "hi-IN", "en-IN")
        assert res["translated_text"] is None
        assert res["error"]["code"] == "invalid_api_key"
        assert sarvam_calls["calls"][-1]["headers"]["api-subscription-key"] == "test-key"

        sarvam_calls["responses"].append(FakeHTTPResponse({"detail": "quota"}, status_code=402))
        assert mayura.translate("नमस्ते", "hi-IN", "en-IN")["error"]["code"] == "insufficient_quota"

        before_429 = len(sarvam_calls["calls"])
        sarvam_calls["responses"].extend([
            FakeHTTPResponse({"detail": "slow"}, status_code=429),
            FakeHTTPResponse({"detail": "slow"}, status_code=429),
        ])
        assert mayura.translate("नमस्ते", "hi-IN", "en-IN")["error"]["code"] == "rate_limit"
        assert len(sarvam_calls["calls"]) - before_429 == 2  # 429 is retried once, then still rate-limited

        sarvam_calls["responses"].extend([
            FakeHTTPResponse({"translated_text": "Hello", "source_language_code": "hi-IN"}),
            FakeHTTPResponse({"translated_text": "नमस्कार", "source_language_code": "en-IN"}),
        ])
        pivot = mayura.pivot_translate("नमस्ते", "hi-IN", "mr-IN")
        assert pivot["translated_text"] == "नमस्कार"
        assert [c["json"]["source_language_code"] + "→" + c["json"]["target_language_code"] for c in sarvam_calls["calls"][-2:]] == [
            "hi-IN→en-IN", "en-IN→mr-IN"
        ]
    finally:
        monkeypatch.setenv("SARVAM_API_KEY", "")
        get_settings.cache_clear()


def test_prism_exact_request_and_confidence_threshold(client, user_headers, sarvam_calls):
    h, _ = user_headers
    sarvam_calls["responses"].append(FakeHTTPResponse({
        "model": "sarvam-prism",
        "answers": {"category": {
            "type": "choice", "choice": "Food", "confidence": 0.91,
            "probabilities": {"Food": 0.91, "Travel": 0.03, "Education": 0.02, "Shopping": 0.02, "Entertainment": 0.01, "Other": 0.01},
        }},
        "usage": {"input_tokens": 12, "output_tokens": 0},
    }))
    res = client.post("/api/ai/prism/classify", headers=h, json={
        "kind": "expense_category", "text": "Bought lunch at canteen"
    })
    assert res.status_code == 200
    body = res.json()
    assert body["source"] == "sarvam-prism"
    assert body["predicted"] == "Food"
    assert body["requires_confirmation"] is False
    call = sarvam_calls["calls"][-1]
    assert call["url"] == SARVAM_BASE + "/v2/systemone"
    assert call["json"]["model"] == "sarvam-prism"
    assert call["json"]["state"] == "Bought lunch at canteen"
    q = call["json"]["questions"]["category"]
    assert q["type"] == "choice" and "Food" in q["criteria"]

    # Low confidence requires user confirmation.
    sarvam_calls["responses"].append(FakeHTTPResponse({
        "model": "sarvam-prism",
        "answers": {"category": {
            "type": "choice", "choice": "Other", "confidence": 0.4,
            "probabilities": {"Food": 0.2, "Travel": 0.1, "Education": 0.1, "Shopping": 0.1, "Entertainment": 0.1, "Other": 0.4},
        }},
        "usage": {"input_tokens": 12, "output_tokens": 0},
    }))
    low = client.post("/api/ai/prism/classify", headers=h, json={"kind": "expense_category", "text": "Misc item"}).json()
    assert low["requires_confirmation"] is True

    # Invalid probabilities must reject the Prism response and label fallback explicitly.
    sarvam_calls["responses"].append(FakeHTTPResponse({
        "model": "sarvam-prism",
        "answers": {"category": {"type": "choice", "choice": "Food", "confidence": 0.5, "probabilities": {"Food": 0.5}}},
        "usage": {"input_tokens": 12, "output_tokens": 0},
    }))
    bad = client.post("/api/ai/prism/classify", headers=h, json={"kind": "expense_category", "text": "Lunch"}).json()
    assert bad["source"] == "deterministic_fallback"
    assert bad["error"]["code"] == "invalid_response"

    fb = prism.deterministic_category("college textbook")
    assert fb["source"] == "deterministic_fallback"
    assert fb["predicted"] == "Education"
    assert fb["requires_confirmation"] is True


def test_ai_chat_real_multilingual_pipeline_uses_verified_facts(client, user_headers, sarvam_calls):
    h, _ = user_headers
    client.patch("/api/settings", headers=h, json={"starting_balance": "2000.00"})
    client.post("/api/transactions", headers=h, json={
        "amount": "5000.00", "type": "income", "category": "Allowance", "description": "Allowance"
    })
    # Mock Mayura in (hi->en), Sarvam chat, Mayura out (en->mr).
    sarvam_calls["responses"].extend([
        FakeHTTPResponse({"translated_text": "How much money do I have?", "source_language_code": "hi-IN"}),
        FakeHTTPResponse({
            "id": "chatcmpl-test", "created": 1766784000, "model": "sarvam-105b", "object": "chat.completion",
            "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": "Your tracked wallet balance is ₹7000.00."}}],
            "usage": {"prompt_tokens": 40, "completion_tokens": 20, "total_tokens": 60},
        }),
        FakeHTTPResponse({"translated_text": "आपला tracked wallet शिल्लक ₹7000.00 आहे.", "source_language_code": "en-IN"}),
    ])
    res = client.post("/api/ai/chat", headers=h, json={
        "message": "मेरे पास कितने पैसे हैं?", "language": "mr-IN"
    })
    assert res.status_code == 200
    body = res.json()
    assert body["intent"] == "wallet_balance"
    assert body["generation_source"] == "sarvam_chat"
    assert body["computed_facts"]["wallet_balance"] == "7000.00"
    assert body["translation"]["applied"] is True
    assert "₹7000.00" in body["assistant_message"]
    assert body["detected_language"] == "hi-IN"
    urls = [c["url"] for c in sarvam_calls["calls"]]
    assert urls == [
        SARVAM_BASE + "/translate",
        SARVAM_BASE + "/v2/chat/completions",
        SARVAM_BASE + "/translate",
    ]
    assert sarvam_calls["calls"][1]["json"]["model"] == "sarvam-105b"
    assert "Verified facts" in sarvam_calls["calls"][1]["json"]["messages"][0]["content"]
    assert "7000.00" in sarvam_calls["calls"][1]["json"]["messages"][0]["content"]

    convs = client.get("/api/ai/conversations", headers=h).json()["items"]
    assert len(convs) == 1
    detail = client.get(f"/api/ai/conversations/{body['conversation_id']}", headers=h).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant"]
    assert detail["messages"][0]["content"] == "मेरे पास कितने पैसे हैं?"


def test_ai_chat_grounded_fallback_never_invents_numbers(client, user_headers, sarvam_calls):
    h, _ = user_headers
    sarvam_calls["responses"].extend([
        FakeHTTPResponse({}, status_code=403),  # invalid_api_key -> deterministic fallback
        FakeHTTPResponse({}, status_code=403),
    ])
    res = client.post("/api/ai/chat", headers=h, json={"message": "How much money do I have?", "language": "en-IN"})
    assert res.status_code == 200
    body = res.json()
    assert body["generation_source"] == "deterministic_grounded"
    assert body["generation_error"]["code"] in ("missing_configuration", "invalid_api_key")
    assert body["computed_facts"]["wallet_balance"] == "0.00"
    assert "₹0.00" in body["assistant_message"]

    concept = client.post("/api/ai/chat", headers=h, json={"message": "What is a stock?", "language": "en-IN"}).json()
    assert concept["intent"] == "financial_concept"
    assert "ownership" in concept["assistant_message"].lower()
    assert "no real trading" in concept["assistant_message"].lower()
