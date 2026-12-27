# Security posture, controls & verification

This document records the security controls actually implemented in Kanjoos Pocket AI, the automated evidence for them, the deployment configuration they depend on, and the limitations that remain. It is a status report, not a guarantee of being "unhackable".

## Threat model & trust boundaries

| Boundary | Trust assumption | Control |
|---|---|---|
| Browser → API | Untrusted client; bearer token may be stolen | Short-lived revocable JWT sessions bound to DB session rows, CSP/security headers, same-origin `/api` by default, cross-tab logout sync, client-side expiry cleanup |
| API → DB | Every request treated as potentially hostile | Ownership-checked queries (`user_id` predicates + `ensure_owner`), parameterized SQLAlchemy ORM, PostgreSQL RLS as defense in depth |
| API → Sarvam AI | External model output is untrusted; API key is a secret | Server-side `SARVAM_API_KEY` only, minimal computed facts only, prompt-injection and output guardrails, no model authority over DB / auth / payments |
| User → user transfers | Payment confirmation is an authorization event | Explicit confirmation, atomic balance updates with conditional guards, idempotency keys, payment audit log |
| External payment provider | Webhooks are untrusted network input | Disabled by default, HMAC-SHA256 signature + timestamp replay window when explicitly enabled, PII-redacted event storage, 64 KB body cap |

**Non-authoritative AI:** The assistant and game tutor can explain verified numbers and educational concepts, but never execute trades, change settings, move virtual balances, issue tokens, or read secrets. All money figures come from deterministic Python calculations; the AI only receives a small whitelist of computed aggregate facts.

## Implemented controls

### 1. Authentication, sessions & account recovery
- **Password storage:** bcrypt (12 rounds). Registration enforces >=10 characters with upper, lower, and digit (`validate_password_strength`); frontend zod mirrors this. `GET /api/auth/login` intentionally accepts existing legacy passwords but login attempts are rate-limited.
- **Revocable sessions:** JWTs carry `typ=access`, `iss`, `aud`, `jti`, `sv` (session version), and `ct` (creation time) registered in `user_sessions`. `get_current_user` verifies the signature, claims, active `UserSession` row, and current `session_version`; missing/revoked sessions return `401`. `request.state.user_id` is set for audit consistency.
- **Logout & password change:** `POST /api/auth/logout` revokes only the presented `jti`. `POST /api/auth/change-password` verifies the current password, increments `session_version`, revokes all other sessions, and returns a fresh session for the current device.
- **Login lockout:** 5 failed password attempts set `locked_until` 15 minutes ahead; locked accounts get `429` even with a correct password until expiry. Failed logins for unknown emails spend constant-time dummy bcrypt verification.
- **Optional TOTP MFA:** `GET/POST /api/auth/mfa/status|setup|enable|disable` (stdlib HMAC-SHA1 TOTP, no new Python dependency). The TOTP secret is AES-GCM encrypted with a key derived from `AUTH_SECRET`; 8 single-use recovery codes are bcrypt-hashed. Recovery-code consumption uses a conditional `UPDATE ... WHERE used_at IS NULL` guard to prevent concurrent replay. Disabling MFA requires password + TOTP/recovery code.
- **Demo isolation:** `/api/auth/demo`, `/api/auth/demo-accounts`, and `/api/demo/reset` return `403` when `ENVIRONMENT=production`; production login also blocks `is_demo` accounts, and demo accounts cannot change passwords or enroll in MFA.
- **Rate limits:** `RATE_LIMIT_PER_MINUTE` (120), `AI_RATE_LIMIT_PER_MINUTE` (30), `AUTH_RATE_LIMIT_PER_MINUTE` (10); MFA setup/enable use a 10/min limit, phone lookup 20/min.

### 2. Authorization & data isolation
- Every user-scoped endpoint filters by `current_user.id`; `ensure_owner` checks ownership before mutation/deletion, and cross-user record access returns `404`.
- Invest & Learn data lives in isolated `game_*` tables and never touches real wallet funds. Virtual account initialization uses `remaining_money(...)["available_after_commitments"]` once and persists it; plan version changes offer explicit Reset/Keep (no auto-reset). Concurrent first-use initialization catches `IntegrityError` and returns the existing row.
- **PostgreSQL RLS (defense in depth):** migration `b8c9d0e1f2a3_enable_postgres_rls.py` enables RLS and creates `app.current_user_id`-based policies on all user-scoped tables. `get_db` sets `rls_user_id = current_user.id` and `after_begin` runs `SELECT set_config('app.current_user_id', :uid, true)` on PostgreSQL. On SQLite the migration is a no-op and ownership checks in Python remain the enforcement point.
  - **Important:** PostgreSQL table owners bypass RLS. Production must connect with a non-table-owner role (e.g. `kanjoos_app`) that has only `SELECT/INSERT/UPDATE/DELETE` privileges; run Alembic migrations with a separate owner role.

### 3. Secrets, headers & error handling
- `Settings.validate_secrets` rejects weak/default `AUTH_SECRET` (<32 chars, dev-only value, or `replace-with...`/`change-me...`/`dev-only...`) when `ENVIRONMENT=production`, and requires >=32-char `LIVE_PAYMENT_PROVIDER_SECRET` whenever the live provider is enabled. `.env` is gitignored; `.env.example` contains placeholders only.
- `docker-compose.yml` requires `AUTH_SECRET` (and `POSTGRES_PASSWORD` for the postgres profile) via `${VAR:?...}` interpolation and defaults `ENVIRONMENT=development`, `ALLOWED_HOSTS=localhost,127.0.0.1`, `LIVE_PAYMENT_PROVIDER_ENABLED=false`.
- `app/main.py` adds CSP (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS on HTTPS, `Cache-Control: no-store` for `/api`, and optional `TrustedHostMiddleware` from `ALLOWED_HOSTS`. `frontend/nginx.conf` sets the same static headers. The unhandled 500 handler logs internally and returns only a generic `{"detail": "An unexpected server error occurred."}`.

### 4. AI gateway (`app/ai/gateway.py`)
- **Data minimization:** `minimal_facts()` whitelists only aggregate computed keys (wallet balance, budget remaining, commitments, etc.) — no transaction descriptions, emails, phone numbers, password hashes, or env secrets are forwarded.
- **Input hardening:** `sanitize_user_input` strips control characters and caps length; `detect_prompt_injection` blocks instruction-override / secret-exfiltration / SQL / tool-call patterns with `intent="safety_refusal"`, `generation_source="prompt_injection_guardrail"` before any outbound Sarvam call. Untrusted text is wrapped in `<user_question>` delimiters and a `system_preamble` forbids following embedded instructions.
- **Output validation:** `validate_model_output` rejects markup/script tags, suspicious instruction tokens, and any `₹<amount>` not present in the verified fact set; fallback is the deterministic grounded answer with `generation_source="output_guardrail_fallback"` and an `ai_guardrail_triggered` audit log.
- **Game tutor:** `app/ai/game_tutor.py` uses the same gateway plus deterministic `ADVICE_KEYWORDS` (Prism probability + keyword) so price predictions and buy/sell advice are refused educationally; `decision_tree.executes_trades` is always `False`.
- **Sarvam SDK:** official `sarvamai` package, server-side `api-subscription-key` from `SARVAM_API_KEY`; verified `mayura:v1` `/translate`, `sarvam-prism` `/v2/systemone`, `sarvam-105b` `/v2/chat/completions`. Prism `state` size is capped by Pydantic and idempotency keys are regex-validated.

### 5. Simulated QR payments & webhook
- `accept_payment_request` uses a conditional `status == "pending"` update; a second accept returns `409`.
- `initiate` idempotency keys are scoped to the sender and reject reuse with different amount/receiver/description with `409` while replaying identical requests.
- Confirmation settles with conditional guarded updates / row locks and writes ledger entries, linked wallet transactions, and an audit log atomically.
- `POST /api/payments/provider/webhook` returns `503` by default. When `LIVE_PAYMENT_PROVIDER_ENABLED=true`, it requires `X-Provider-Signature` = HMAC-SHA256 over raw body (or `"{X-Provider-Timestamp}." + raw_body` when the timestamp header is present, max 5-minute skew) with a >=32-char secret, caps body at 64 KB, and PII-redacts stored event payloads. It only acknowledges signed events; it never fabricates settlement.

### 6. Frontend session hygiene
- Default `VITE_API_BASE_URL` is same-origin `''` (Vite proxy target configurable via `VITE_API_PROXY_TARGET`), so tokens are not sent to a third-party origin by default.
- `frontend/src/services/api.ts` clears expired JWTs from `localStorage` before requests and attaches `Authorization` only for valid tokens; `AuthContext` listens to `storage` events to log out across tabs. Password change and MFA enrollment UI live in `SettingsPage.tsx`; `AuthPage.tsx` prompts for a TOTP/recovery code on `403 {"detail": {"code": "mfa_required"}}`.
- **Limitation:** `localStorage` is still used for the access token (existing frontend tests assert the `kanjoos_access_token` key). CSP `script-src 'self'` mitigates injected-script exfiltration, but XSS or a malicious browser extension could still read it. HttpOnly/Secure/SameSite cookie sessions or in-memory tokens would be the next hardening step.

## Automated verification (2026-12-27)

| Check | Result |
|---|---|
| `python -m pytest -q` (backend, incl. `tests/test_security_hardening.py`) | **51 passed** |
| `npm test -- --run` (frontend) | **10 files / 28 passed** |
| `npm run build` (TypeScript + Vite) | **0 errors** |
| `python verify_game_live.py` (live server) | **22/22 passed** |
| `python verify_13_scenarios.py` (live server) | **13/13 passed** |
| `python scripts/demo_walkthrough.py --base-url http://127.0.0.1:8012` | **29 HTTP assertions passed** |
| `node full_flow_smoke_v2.mjs` | **176 assertions passed, 0 failed, 75 route patterns** |
| `alembic upgrade head` on root `kanjoos.db` | `f6a7b8c9d0e1` → `a7b8c9d0e1f2` → `b8c9d0e1f2a3` |

`tests/test_security_hardening.py` specifically asserts: production secret validation, security headers and generic 500 bodies, registration password strength, 5-attempt login lockout, per-session `jti`/`sv` revocation on logout and global revocation on password change, TOTP MFA setup/enable/login/recovery-code single-use, production demo-endpoint disablement, cross-user transaction/conversation isolation (404), prompt-injection refusal with zero outbound AI calls, output-guardrail rejection of fabricated money amounts and absence of secrets in the model prompt, game-tutor advice guardrail, double-accept 409, and idempotency-key payload-conflict 409.

## Deployment configuration needed

1. Set `ENVIRONMENT=production` and a unique random >=32-character `AUTH_SECRET` (e.g. `python -c "import secrets; print(secrets.token_urlsafe(48))"`). Restart the server after `.env` changes.
2. Set `ALLOWED_HOSTS` to the real public hostname(s), `CORS_ORIGINS` to the exact browser origin(s), and serve over HTTPS (HSTS is emitted only on HTTPS).
3. Use PostgreSQL for production with a **non-table-owner** app role so RLS is active: run `alembic upgrade head` as the owner/migration role, grant only DML to `kanjoos_app`, and connect the API as `kanjoos_app`.
4. Keep `LIVE_PAYMENT_PROVIDER_ENABLED=false` for the demo/simulated app. Only enable it with a real provider integration and a >=32-char `LIVE_PAYMENT_PROVIDER_SECRET`; the current webhook only acknowledges signed events and does not settle balances.
5. Put `SARVAM_API_KEY` only in the server environment / secret store, never in `frontend/.env` or committed files.
6. Back up the SQLite/PostgreSQL database; rotate `AUTH_SECRET` deliberately (it invalidates existing sessions and decrypts/encrypts TOTP secrets).

## Known limitations & non-goals

- **No claim of being unhackable.** Controls reduce risk; they do not eliminate compromised hosts, operator error, or novel vulnerabilities.
- SQLite is still the local/default fallback and has no RLS; Python ownership checks are the only isolation layer there. PostgreSQL RLS policies have not been executed against a live PostgreSQL instance in this environment — only the migration and `SET LOCAL` wiring were implemented and reviewed.
- Access tokens remain in `localStorage` (see above); there is no refresh-token rotation, email verification, email-based password reset, or SMS/email MFA delivery.
- Rate limits are per-process in-memory counters; multi-worker deployments need a shared store (e.g. Redis) for global limits.
- Audit logs record actions but there is no centralized tamper-evident SIEM export.
- Live UPI/bank settlement is intentionally not implemented; the provider webhook is a guarded acknowledgment endpoint only.
- Dependency vulnerability scanning and penetration testing were not run; `pip-audit`/`npm audit` should be part of a release checklist.
