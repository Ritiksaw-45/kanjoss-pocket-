# Sarvam AI development rules

Before writing or changing code that calls Sarvam AI, read
https://docs.sarvam.ai/api/developer-tools/build-with-ai.md and follow its
"Instructions for AI agents".

Look up every endpoint, parameter and model ID in the docs (append `.md` to a
page URL) instead of relying on memory. Use the `api-subscription-key` header,
read the key from `SARVAM_API_KEY`, never hard-code it, and never expose it to
the frontend.

Verified endpoints used by this project (2026-12-26):
- `POST https://api.sarvam.ai/translate` with `model: "mayura:v1"` (11 languages, 1000 char input cap, `source_language_code: "auto"` supported).
- `POST https://api.sarvam.ai/v2/systemone` with `model: "sarvam-prism"` (typed `noul` / `choice` / `score` questions, calibrated probabilities).
- `POST https://api.sarvam.ai/v2/chat/completions` with `model: "sarvam-105b"` (conversational reasoning engine, OpenAI-compatible shape).
