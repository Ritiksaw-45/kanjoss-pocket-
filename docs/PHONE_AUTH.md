# Phone-first authentication — implementation & status report

Phone number + OTP is the **default** registration and login path. `users.public_id` is an immutable UUID assigned once; phone numbers and emails are stored in separate verified-contact tables and are never primary keys. Changing a phone number releases the old number, attaches the new one to the **same** `public_id`, and never creates a second wallet or transfers ownership. See [PHONE_AUTH_CONTRACT.md](PHONE_AUTH_CONTRACT.md) for the frozen API/frontend contract.

## What is implemented

### Identity & contacts
- Strict E.164 normalization (`+91`, `00` international prefix, separators, 8–15 digits), keyed-hash target lookup, AES-GCM encrypted challenge targets, and masked contact responses (`+91******3210`, `a****@e******.com`).
- Registration with verified phone OTP requires name + explicit terms/privacy consent; optional email is stored as **unverified** (`pending`) and is never recovery-eligible until its own code is verified.
- Immutable `users.public_id` UUID on every account; legacy email/password accounts keep their existing IDs and gain a UUID on migration (`c9d0e1f2a4b5`). Legacy emails are backfilled into `user_email_addresses` as `is_verified=False` (`legacy_unverified`).

### OTP hardening
- 6-digit cryptographic OTP, 300 s SMS / 600 s email expiry, challenge `ref` + SHA-256 code hash (never plaintext at rest), single-use atomic consumption (`UPDATE ... WHERE consumed_at IS NULL AND expires_at > now AND attempts < max_attempts`) bound to phone number + purpose + channel.
- Atomic attempt counter (`OTP_MAX_ATTEMPTS=5` default), resend cooldown (`OTP_RESEND_COOLDOWN_SECONDS=60`, progressive up to 600 s) that rotates both `ref` and `code`, per-target / per-IP / per-device / global throttles, verification caps, and a daily provider cost cap (`AUTH_PROVIDER_DAILY_LIMIT=500`) against OTP bombing.
- Provider failures return `503` with a generic outage message; no plaintext OTPs, phone numbers, or emails are written to audit logs or application logs (redaction allowlist in `app/services/phone_auth/audit.py`). `dev_otp` is returned **only** in non-production with mock providers; production fails closed if real providers are missing.

### Controlled fallback, step-up & phone change
- `POST /api/auth/recovery/start` is non-enumerating: only a previously **verified** email linked to an active account receives an `email_fallback` challenge; unknown/unverified addresses return `{ "status": "accepted" }` with no challenge.
- `POST /api/auth/recovery/verify` issues a `recovery_restricted` session. Global dependency `enforce_csrf_and_scope` blocks all financial operations, contact/security changes, and session management from restricted sessions with `403 { detail: { code: "step_up_required", ... } }`; viewing data remains allowed. Risk >= 80 denies recovery and raises a high-severity alert.
- Step-up via phone OTP, TOTP / single-use recovery code, or verified email (email alone is denied when TOTP is enrolled or risk >= 25). Successful step-up promotes the **current** session to `full`, rotates its refresh JTI, and refreshes cookies.
- Phone change requires a full session plus a `step_up_completed` event within `STEP_UP_VALID_MINUTES` (10 min), rejects already-owned or recently released/recycled numbers (`RECYCLED_PHONE_BLOCK_DAYS=30`), enforces a risk-based waiting period (`PHONE_CHANGE_RISK_WAIT_HOURS=24`), notifies verified contacts, and revokes all other sessions while leaving `public_id` and wallet data intact.

### Sessions, cookies & audit
- HttpOnly `kanjoos_session` (15 min prod / 60 min dev), HttpOnly `kanjoos_refresh` scoped to `/api/auth` (30 days, rotating, reuse detection revokes all sessions and raises a high-severity alert), readable `kanjoos_csrf` double-submit cookie on all mutating cookie-authenticated `/api` calls. `SameSite=Lax/Strict`, `Secure` in production, `COOKIE_DOMAIN` optional. Bearer tokens remain supported for scripts/tests with the same `jti`/`scope`/revocation checks.
- `GET /api/auth/security/overview`, `GET /api/auth/sessions`, `POST /api/auth/sessions/revoke`, `POST /api/auth/logout-all` provide masked contact info, recent auth events, contact changes, device-labelled active sessions, and security alerts.
- AI services remain non-authoritative: Mayura/Prism/Sarvam chat only receive whitelisted computed facts and never authorize authentication, recovery, step-up, payments, or trades.

### Providers & configuration
- Vendor-neutral `SMS_PROVIDER=mock|http` (URL, JSON body template, headers, API key, success field, notice template via env) and `EMAIL_PROVIDER=mock|smtp`. `Settings.validate_secrets` requires `ENVIRONMENT=production`, strong `AUTH_SECRET`, `SMS_PROVIDER=http` + `SMS_PROVIDER_URL`, `EMAIL_PROVIDER=smtp` + `SMTP_HOST`, and `COOKIE_SECURE=true`. Placeholders only in `.env.example`.

### Ported Invest & Learn content
- Expanded 20-symbol NSE/BSE universe with delayed/historical quotes (`as_of`, `is_sample`, `data_error`), `/api/game/market/search` and `/api/game/market/quote`, structured Alchemy curriculum with level unlocks and quizzes (`/api/game/alchemy`), guided decision-tree assistant (`POST /api/game/chat` with `node_id`), plan-aware `/api/game/portfolio`, `/api/game/portfolio/keep-existing`, `/api/game/portfolio/reset`, `/api/game/trades`, and `/api/game/watchlist?as_items=true`. Migration `d0e1f2a3b4c5` adds 5 virtual portfolio tables plus PostgreSQL RLS policies.

## Verification performed (2026-12-28, refreshed 2026-12-29)

| Check | Result |
|---|---|
| `python -m pytest -q` (backend) | **84 passed**, including `tests/test_phone_first_auth.py` (10 tests: public_id/wallet preservation, PII masking, OTP single-use/purpose binding/attempt cap/resend cooldown, request caps and audit redaction, non-enumerating recovery, restricted session blocked until step-up, TOTP step-up, phone-change step-up/recycled-number/session revocation, refresh rotation/reuse detection/logout-all, cookie CSRF, production config), `tests/test_invest_learn_port.py` (7 tests), `tests/test_qr_payments.py` (8 tests), `tests/test_mayura_prism_quality.py` (7 tests), and prior hardening suites |
| `alembic upgrade head` on root `kanjoos.db` | `b8c9d0e1f2a3` → `c9d0e1f2a4b5` → `d0e1f2a3b4c5` (single head; upgrade/downgrade/upgrade also verified on SQLite) |
| `npm run build` | 0 TypeScript errors, Vite build succeeded |
| `npm test -- --run` (frontend) | **14 files / 53 tests passed**, including `InvestLearnPage.test.tsx` (Alchemy quiz + guided decision tree), `PhoneSecuritySection.test.tsx`, QR/Reports/AppLayout/KanjoosMascot tests |
| Live `uvicorn` HTTP checks | Phone register → cookie+CSRF session, `/api/game/alchemy`, `/api/game/trades`, `/api/game/watchlist`, `/api/game/market/search`, `/api/game/market/quote`, `/api/game/portfolio`, `POST /api/game/chat` (decision tree), and `/api/auth/security/overview` all `200` |
| `verify_game_live.py` | **22/22 passed** (updated for 20-symbol universe; graceful `is_sample` fallback labelled when Yahoo fails for one symbol) |
| `verify_13_scenarios.py` | **13/13 passed** |
| `scripts/demo_walkthrough.py` | **29 HTTP assertions passed** |
| `full_flow_smoke_v2.mjs` | **176 assertions passed, 0 failed, 75 route patterns** |

## Honest status breakdown

**Implemented & tested:** phone OTP registration/login, immutable `public_id`, wallet preservation across phone change, E.164 normalization, purpose/channel-bound atomic single-use OTPs, resend cooldown, attempt/request/provider caps, audit redaction, non-enumerating verified-email recovery, `recovery_restricted` scope enforcement with step-up promotion (phone OTP, TOTP/recovery code, verified email), phone-change step-up/recycling/risk-wait/revocation, rotating refresh tokens with reuse detection, logout/active sessions, cookie CSRF, mock + configurable HTTP/SMTP providers, production fail-closed config, Invest & Learn ported endpoints and UI, PostgreSQL RLS policies on new user-scoped tables.

**Partially implemented / operational caveats:**
- Rate limits, OTP attempt buckets, and the daily provider cap are **per-process in-memory**; multi-worker production needs a shared store (e.g. Redis) for global enforcement.
- PostgreSQL RLS policies are generated by migrations and wired via `SET LOCAL`, but were verified only on SQLite locally; production must connect with a non-table-owner role.
- SMS/email delivery requires configuring a real vendor (HTTP gateway / SMTP) and verifying the vendor's payload format and response field. No vendor credentials or hardcoded provider names are included.
- Security notifications are best-effort (failures do not block the primary operation).
- `dev_otp` exposure is guarded by non-production + mock provider only; never run `SMS_PROVIDER=mock` in production (Settings rejects it).

**Not implemented:** real UPI/bank settlement (all QR/P2P transfers are explicitly `SIMULATED`), real broker execution or live tick prices (delayed/historical closes only), centralized tamper-evident SIEM export, distributed rate limiting, automated dependency/penetration testing, and automated SMS/email deliverability monitoring.

## Production deployment checklist

1. Set `ENVIRONMENT=production`, a unique random >=32-char `AUTH_SECRET`, `COOKIE_SECURE=true`, and serve over HTTPS.
2. Configure `SMS_PROVIDER=http` + `SMS_PROVIDER_URL` (+ `SMS_PROVIDER_API_KEY`, `SMS_PROVIDER_BODY_TEMPLATE`, `SMS_PROVIDER_SUCCESS_FIELD` as required by the vendor) and `EMAIL_PROVIDER=smtp` + `SMTP_HOST`/`SMTP_USER`/`SMTP_PASSWORD`.
3. Set `ALLOWED_HOSTS` and `CORS_ORIGINS` to exact production hostnames/origins; keep `LIVE_PAYMENT_PROVIDER_ENABLED=false` unless a real webhook settlement provider exists.
4. Run `alembic upgrade head` with a migration/owner role, then connect the API as a non-table-owner role so PostgreSQL RLS is active.
5. Keep `SARVAM_API_KEY` server-side only. Back up the database before rotating `AUTH_SECRET` (rotation invalidates sessions and TOTP secret decryption).
