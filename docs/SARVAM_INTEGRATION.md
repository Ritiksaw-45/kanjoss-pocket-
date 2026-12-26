# Sarvam AI Integration

All Sarvam calls originate from the **backend only**. `SARVAM_API_KEY` is read from the server environment (or root `.env`) and sent via the `api-subscription-key` header. It is never returned in any API response or bundled into the frontend.

Reference rules followed: `https://docs.sarvam.ai/api/developer-tools/build-with-ai.md` ("Instructions for AI agents"), plus the endpoint API reference pages checked on 2026-12-26.

## Verified endpoints & models

| Purpose | Endpoint | Model | File |
|---|---|---|---|
| Translation (Mayura) | `POST https://api.sarvam.ai/translate` | `mayura:v1` | `backend/app/ai/mayura.py` |
| Decision classification (Prism) | `POST https://api.sarvam.ai/v2/systemone` | `sarvam-prism` | `backend/app/ai/prism.py` |
| Conversational assistant | `POST https://api.sarvam.ai/v2/chat/completions` | `sarvam-105b` | `backend/app/ai/assistant.py`, `backend/app/ai/game_tutor.py` |

Shared transport: `backend/app/ai/sarvam_client.py` (`post_sarvam`), which sets `api-subscription-key`, applies a 25 s timeout, and normalizes errors. Model ID for chat is configurable via `SARVAM_CHAT_MODEL` (default `sarvam-105b`).

## Mayura languages (11)

`en-IN`, `hi-IN`, `mr-IN`, `bn-IN`, `ta-IN`, `te-IN`, `gu-IN`, `kn-IN`, `ml-IN`, `pa-IN`, `od-IN`.

- `POST /api/ai/translate` accepts 1–1000 characters, `source_language_code` (`auto` or one of the 11), `target_language_code`, and optional `mode` (`formal`, `modern-colloquial`, `classic-colloquial`, `code-mixed`).
- Response: `{translated_text, source_language_code, target_language_code, model, direction, error?}`.
- The 1000-character cap is enforced at the API boundary (HTTP 422). The library helper `mayura.translate` splits longer text into ≤1000-character chunks and joins results.
- Optional `SARVAM_TRANSLATE_WIDER_LANGUAGES=true` enables 22 extra Indian codes via `sarvam-translate:v1` pivoting through English; Mayura itself remains the 11-language default.

## Prism classification

`POST /api/ai/prism/classify` sends typed `choice` questions with explicit criteria and calibrated probabilities:

- `kind: "expense_category"` — category from transaction text
- `kind: "budget_status"` — budget situation from computed utilization numbers
- `kind: "game_outcome"` — simulated allowance-game outcome
- `kind: "intent"` — assistant intent routing

Validation: probabilities must be numbers in `[0, 1]` summing to `1 ± 0.02`, and the predicted `choice` must appear in the probability map. `requires_confirmation` is `true` when the top probability is below `0.72`.

When Prism is unavailable, the response is explicitly `source: "deterministic_fallback"` with `error: {code, message}` and `requires_confirmation: true`; for `expense_category`, keyword heuristics provide a `keyword_hint`. If the user has a trained personal spending model (`spending-model-v2`), its cross-validated description classifier supplies the prediction with `source: "user_trained_classifier"` (still `requires_confirmation: true`, `stale`, `probabilities`, and the real `error` preserved). Prism never invents financial calculations — those come from `app.financial.engine`.

## Assistant pipeline (`POST /api/ai/chat`)

1. User's original message is persisted immediately (never lost on failure).
2. Mayura translates the message to English when the selected language is not `en-IN`.
3. Prism classifies intent (`sarvam-prism`) with confidence checks; low-confidence results are confirmed rather than silently trusted.
4. Python computes **verified facts** from the user's own database rows (wallet balance, budget remaining, upcoming commitments, spending breakdown, goals).
5. `sarvam-105b` receives a system prompt containing only those verified facts and the English question, and returns the English answer.
6. Mayura translates the answer back into the user's language.
7. Response includes `translation: {applied, direction, model, error, incoming, outgoing}`, `intent`, `computed_facts`, `generation_source`, and `generation_error`.

If any Sarvam step fails, `generation_source` becomes `deterministic_grounded` (or `error`) with an explicit `generation_error` code, and the answer is assembled from verified Python numbers only. No invented balances or fabricated API results.

## Game-only tutor (`POST /api/game/chat`, `POST /api/game/chat/translate`)

`backend/app/ai/game_tutor.py` powers the Invest & Learn chatbot using the same verified endpoints in a fixed decision tree:

1. Mayura translates non-English input to English (`mayura:v1`).
2. Prism (`sarvam-prism`) classifies the educational intent (`concept_explanation`, `portfolio_review`, `market_data_explanation`, `simulation_guide`, `other`) **and** scores an advice-request guardrail (`asks_for_advice_probability`).
3. If the guardrail triggers, the request is blocked with `generation_source: "educational_guardrail"` and an educational-only refusal — no stock picks or price predictions.
4. Python computes verified game facts (virtual cash, holdings, delayed quote prices, realized/unrealized P&L, lessons) — the model never invents numbers.
5. `sarvam-105b` (`reasoning_effort="none"`) writes a grounded explanation from those facts only.
6. Mayura translates the answer back to the selected language.

The tutor never calls `/api/game/trade/buy`, `/api/game/trade/sell`, or `/api/game/reset`, and is scoped strictly to the game account. `POST /api/game/chat/translate` exposes direct Mayura translation for game explanations with an explicit `applied`/`error` flag.

## Error mapping (`SarvamError.to_dict()`)

| HTTP status from Sarvam | Code | Meaning |
|---|---|---|
| missing key on server | `missing_configuration` (503) | Set `SARVAM_API_KEY` in `.env` |
| 403 | `invalid_api_key` | Bad or missing subscription key |
| 402 | `insufficient_quota` | Credit balance empty; retrying will not help |
| 429 | `rate_limit` | Retry shortly |
| 502 / 503 | `service_unavailable` | Model temporarily overloaded |
| timeout / network | `timeout` / `network_error` | Connectivity issue |

`GET /health` reports `sarvam_configured: true|false` without exposing the key.

## Verification status

- Mocked HTTP tests (`backend/tests/test_ai.py`) assert exact URLs, `api-subscription-key` header, model IDs (`mayura:v1`, `sarvam-prism`, `sarvam-105b`), request payloads, confidence gating, chunking, and deterministic fallback labelling.
- **Live calls verified on 2026-12-26** with `SARVAM_API_KEY` configured server-side in root `.env`: `/health` reports `sarvam_configured: true`; Mayura translated English↔Hindi in both game chat and `/api/ai/translate`; Prism classified expense categories (`Food`, 0.948) and game intents (`concept_explanation`, 0.9617); `sarvam-105b` produced grounded answers; and the game-tutor guardrail blocked an advice request (`asks_for_advice_probability: 0.9662`) with `generation_source: "educational_guardrail"`.
- The key is never bundled into `frontend_dist/` or returned by any endpoint; restart `uvicorn` after changing `.env`.
