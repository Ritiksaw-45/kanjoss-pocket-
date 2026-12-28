# Security posture, controls & verification

This document records the security controls actually implemented in Kanjoos Pocket AI, the automated evidence for them, the deployment configuration they depend on, and the limitations that remain. It is a status report, not a guarantee of being "unhackable".

## Threat model & trust boundaries

| Boundary | Trust assumption | Control |
|---|---|---|
| Browser → API | Untrusted client; cookies or bearer tokens may be stolen | HttpOnly/SameSite/Secure cookie sessions with short access TTL, rotating refresh tokens + reuse detection, double-submit CSRF, revocable DB session rows, CSP/security headers, same-origin `/api` by default, cross-tab logout sync |
| API → DB | Every request treated as potentially hostile | Ownership-checked queries (`user_id` predicates + `ensure_owner`), parameterized SQLAlchemy ORM, PostgreSQL RLS as defense in depth |
| API → Sarvam AI | External model output is untrusted; API key is a secret | Server-side `SARVAM_API_KEY` only, minimal computed facts only, prompt-injection and output guardrails, no model authority over DB / auth / payments |
| User → user transfers | Payment confirmation is an authorization event | Explicit confirmation, atomic balance updates with conditional guards, idempotency keys, payment audit log |
| External payment provider | Webhooks are untrusted network input | Disabled by default, HMAC-SHA256 signature + timestamp replay window when explicitly enabled, PII-redacted event storage, 64 KB body cap |

**Non-authoritative AI:** The assistant and game tutor can explain verified numbers and educational concepts, but never execute trades, change settings, move virtual balances, issue tokens, or read secrets. All money figures come from deterministic Python calculations; the AI only receives a small whitelist of computed aggregate facts.

## Implemented controls

### 1. Phone-first authentication, sessions & account recovery
- **Phone OTP (default):** E.164-normalized phone number + 6-digit OTP is the default login/registration path. `users.public_id` is an immutable UUID; phone/email are verified contacts in `user_phone_numbers` / `user_email_addresses`, never primary keys. Changing a phone requires recent step-up, blocks recycled/owned numbers, enforces risk-based waiting, notifies verified contacts, and revokes other sessions without creating a new wallet. Full details and status breakdown: [PHONE_AUTH.md](PHONE_AUTH.md), [PHONE_AUTH_CONTRACT.md](PHONE_AUTH_CONTRACT.md).
- **OTP protection:** 300 s SMS / 600 s email expiry, SHA-256 code hash + AES-GCM encrypted target, atomic single-use consumption bound to target + channel + purpose, 5-attempt cap, progressive resend cooldown (60–600 s) rotating the challenge ref, per-target/IP/device/global throttles, daily provider cost cap, and PII/OTP redaction in all audit and application logs. Mock providers are non-production only; production requires `SMS_PROVIDER=http` + `SMS_PROVIDER_URL` and `EMAIL_PROVIDER=smtp` + `SMTP_HOST`.
- **Revocable cookie sessions & CSRF:** `kanjoos_session` (HttpOnly, SameSite=Lax, 15 min prod / 60 min dev), `kanjoos_refresh` (HttpOnly, SameSite=Strict, path `/api/auth`, 30 days, rotating with reuse detection that revokes all sessions), and readable `kanjoos_csrf` (double-submit `X-CSRF-Token` on every mutating cookie-authenticated `/api` call). `Secure` in production. JWTs carry `typ`, `iss`, `aud`, `jti`, `sv`, `ct`, `scope` and are checked against active `UserSession` rows by `resolve_session`; bearer tokens remain supported for scripts.
- **Controlled email fallback:** only previously **verified** emails receive a challenge (non-enumerating `{ "status": "accepted" }` otherwise). Verification creates a `recovery_restricted` session that can view data but is blocked by `enforce_csrf_and_scope` from financial operations, contact/security changes, and session management until step-up (`phone_otp`, `totp`/recovery code, or low-risk `verified_email`). Risk >= 80 denies recovery with a high-severity alert.
- **Legacy password auth (secondary):** bcrypt (12 rounds), >=10-character strength policy, 5-attempt 15-minute lockout, constant-time dummy bcrypt for unknown emails, optional TOTP MFA (stdlib HMAC-SHA1, AES-GCM encrypted secret derived from `AUTH_SECRET`, 8 bcrypt-hashed single-use recovery codes), and `POST /api/auth/change-password` session-version revocation.
- **Demo isolation:** `/api/auth/demo`, `/api/auth/demo-accounts`, and `/api/demo/reset` return `403` when `ENVIRONMENT=production`; production login also blocks `is_demo` accounts, and demo accounts cannot change passwords or enroll in MFA.
- **Rate limits:** `RATE_LIMIT_PER_MINUTE` (120), `AI_RATE_LIMIT_PER_MINUTE` (30), `AUTH_RATE_LIMIT_PER_MINUTE` (10); MFA setup/enable use a 10/min limit, phone lookup 20/min, plus the OTP-specific in-memory buckets above.

### 2. Authorization & data isolation
- Every user-scoped endpoint filters by `current_user.id`; `ensure_owner` checks ownership before mutation/deletion, and cross-user record access returns `404`.
- Invest & Learn data lives in isolated `game_*` tables and never touches real wallet funds. Virtual account initialization uses `remaining_money(...)["available_after_commitments"]` once and persists it; plan version changes offer explicit Reset/Keep (no auto-reset). Concurrent first-use initialization catches `IntegrityError` and returns the existing row.
- **PostgreSQL RLS (defense in depth):** migrations `b8c9d0e1f2a3_enable_postgres_rls.py` and `d0e1f2a3b4c5_invest_learn_portfolio.py` enable RLS and create `app.current_user_id`-based policies on user-scoped tables (including the new phone-auth and virtual portfolio tables; `authentication_challenges` is intentionally excluded). `get_db` sets `rls_user_id = current_user.id` and `after_begin` runs `SELECT set_config('app.current_user_id', :uid, true)` on PostgreSQL. On SQLite the migration is a no-op and ownership checks in Python remain the enforcement point.
  - **Important:** PostgreSQL table owners bypass RLS. Production must connect with a non-table-owner role (e.g. `kanjoos_app`) that has only `SELECT/INSERT/UPDATE/DELETE` privileges; run Alembic migrations with a separate owner role.

### 3. Secrets, headers & error handling
- `Settings.validate_secrets` rejects weak/default `AUTH_SECRET` (<32 chars, dev-only value, or `replace-with...`/`change-me...`/`dev-only...`) when `ENVIRONMENT=production`, requires real configured SMS (`SMS_PROVIDER=http` + `SMS_PROVIDER_URL`) and email (`EMAIL_PROVIDER=smtp` + `SMTP_HOST`) providers, and requires >=32-char `LIVE_PAYMENT_PROVIDER_SECRET` whenever the live provider is enabled. `.env` is gitignored; `.env.example` contains placeholders only.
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
- Default `VITE_API_BASE_URL` is same-origin `''` (Vite proxy target configurable via `VITE_API_PROXY_TARGET`), so credentials are not sent to a third-party origin by default.
- `frontend/src/services/api.ts` uses `fetch(..., { credentials: 'include' })`, sends `X-CSRF-Token` from the readable `kanjoos_csrf` cookie on mutations, calls `POST /api/auth/refresh` once on 401, and does **not** persist `access_token` in `localStorage`/`sessionStorage` in cookie mode. `AuthContext` syncs logout across tabs via `kanjoos_auth_event`. `AuthPage.tsx` defaults to phone OTP with a visibly secondary legacy email/password tab and recovery flow; `SettingsPage.tsx` / `PhoneSecuritySection.tsx` expose masked contacts, active sessions, step-up-gated phone change, email verification/removal, and security events/alerts.
- **Limitation:** cookie-authenticated browsers depend on `SameSite=Lax` + CSRF double-submit and CSP `script-src 'self'`; a malicious browser extension or an XSS flaw able to issue same-origin requests with the CSRF cookie could still act as the user. The legacy `kanjoos_access_token` storage key is retained for compatibility with older tests but is never written in cookie mode.

## Automated verification (2026-12-28)

| Check | Result |
|---|---|
| `python -m pytest -q` (backend, incl. `test_security_hardening.py`, `test_phone_first_auth.py`, `test_invest_learn_port.py`, `test_security_and_phone_auth.py`) | **74 passed** |
| `npm test -- --run` (frontend) | **12 files / 44 passed** |
| `npm run build` (TypeScript + Vite) | **0 errors** |
| `python verify_game_live.py` (live server) | **22/22 passed** (20-symbol universe; graceful labelled sample fallback) |
| `python verify_13_scenarios.py` (live server) | **13/13 passed** |
| `python scripts/demo_walkthrough.py --base-url http://127.0.0.1:8012` | **29 HTTP assertions passed** |
| `node full_flow_smoke_v2.mjs` | **176 assertions passed, 0 failed, 75 route patterns** |
| `alembic upgrade head` on root `kanjoos.db` | `b8c9d0e1f2a3` → `c9d0e1f2a4b5` → `d0e1f2a3b4c5` (single head; also verified upgrade/downgrade/upgrade on SQLite) |

`test_security_hardening.py` asserts the prior baseline controls (secret validation, headers, password strength, lockout, `jti`/`sv` revocation, TOTP MFA, production demo guards, cross-user isolation, AI guardrails, payment idempotency). `test_phone_first_auth.py` asserts: immutable `public_id` and wallet preservation across phone login/change, PII masking, purpose-bound single-use OTP with attempt cap/cooldown/replay denial, request caps and no plaintext OTP/PII in audit events, non-enumerating unverified-email recovery, `recovery_restricted` blocking financial/contact/security mutations until step-up, TOTP and phone-OTP step-up, risk/recycling checks and session revocation on phone change, refresh rotation/reuse detection/logout-all, cookie CSRF, and production provider validation.

## Deployment configuration needed

1. Set `ENVIRONMENT=production`, `COOKIE_SECURE=true`, and a unique random >=32-character `AUTH_SECRET` (e.g. `python -c "import secrets; print(secrets.token_urlsafe(48))"`). Restart the server after `.env` changes.
2. Configure real delivery providers: `SMS_PROVIDER=http` + `SMS_PROVIDER_URL` (plus vendor templates/headers/key) and `EMAIL_PROVIDER=smtp` + `SMTP_HOST`/`SMTP_USER`/`SMTP_PASSWORD`. Mock providers fail closed in production.
3. Set `ALLOWED_HOSTS` to the real public hostname(s), `CORS_ORIGINS` to the exact browser origin(s), and serve over HTTPS (HSTS is emitted only on HTTPS).
4. Use PostgreSQL for production with a **non-table-owner** app role so RLS is active: run `alembic upgrade head` as the owner/migration role, grant only DML to `kanjoos_app`, and connect the API as `kanjoos_app`.
5. Keep `LIVE_PAYMENT_PROVIDER_ENABLED=false` for the demo/simulated app. Only enable it with a real provider integration and a >=32-char `LIVE_PAYMENT_PROVIDER_SECRET`; the current webhook only acknowledges signed events and does not settle balances.
6. Put `SARVAM_API_KEY` only in the server environment / secret store, never in `frontend/.env` or committed files.
7. Back up the SQLite/PostgreSQL database; rotate `AUTH_SECRET` deliberately (it invalidates existing sessions and decrypts/encrypts TOTP secrets).

## Known limitations & non-goals

- **No claim of being unhackable.** Controls reduce risk; they do not eliminate compromised hosts, operator error, or novel vulnerabilities.
- SQLite is still the local/default fallback and has no RLS; Python ownership checks are the only isolation layer there. PostgreSQL RLS policies have not been executed against a live PostgreSQL instance in this environment — only the migration and `SET LOCAL` wiring were implemented and reviewed.
- There is no self-service email/password reset and no email-only path to full access: verified email falls back to a restricted recovery session that must be stepped up with the phone or TOTP. Recovery when no verified contact remains requires out-of-band support verification.
- Rate limits, OTP attempt buckets, and the daily provider cap are per-process in-memory counters; multi-worker deployments need a shared store (e.g. Redis) for global limits. Security notifications are best-effort.
- Audit logs record actions but there is no centralized tamper-evident SIEM export.
- Live UPI/bank settlement is intentionally not implemented; the provider webhook is a guarded acknowledgment endpoint only.
- Dependency vulnerability scanning and penetration testing were not run; `pip-audit`/`npm audit` should be part of a release checklist.
