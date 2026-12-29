# Phone-first authentication — frontend/backend contract

Phone OTP is the **default** login and registration experience. Email/password remains a secondary legacy path and is never more prominent than phone login. All auth state comes from the server; no frontend-only verification.

## Session cookies & CSRF
- Login/register/verify/recovery/step-up responses set:
  - `kanjoos_session` — HttpOnly, SameSite=Lax, Secure in production, short-lived access JWT (15 min prod, 60 min dev).
  - `kanjoos_refresh` — HttpOnly, SameSite=Strict, Secure in production, path `/api/auth`, rotating refresh token (30 days).
  - `kanjoos_csrf` — readable cookie, SameSite=Strict, Secure in production (double-submit CSRF token).
- JSON response also contains `access_token` (for API/scripts), `csrf_token`, `session_scope` (`"full"` or `"recovery_restricted"`), and `user`.
- Browser frontend must call `fetch(..., { credentials: 'include' })` and send `X-CSRF-Token: <kanjoos_csrf cookie value>` on every POST/PATCH/DELETE. It must NOT persist `access_token` in `localStorage`/`sessionStorage` when cookie auth is used. On 401, call `POST /api/auth/refresh` once (with credentials) before logging out.
- `POST /api/auth/refresh` returns `{ access_token, csrf_token, user, session_scope }` with rotated cookies.

## `User` object (all auth responses)
```
{ id: number, public_id: string (immutable UUID), name: string,
  phone_masked: string | null, phone_verified: boolean,
  email_masked: string | null, email_verified: boolean,
  is_demo: boolean, created_at: string, primary_method: "phone_otp" | "password" }
```
`email` and `phone_number` full values are never returned by auth/security APIs.

## Endpoints

### Phone OTP (default)
- `POST /api/auth/phone/request-otp` `{ phone_number, country_code?: "+91", purpose: "login" | "register" }`
  → `200 { challenge_ref, expires_in, resend_after, delivery: "sent"|"mock", mock_provider?: boolean, dev_otp?: string }`
  Always generic; never reveals whether an account exists. `dev_otp` appears ONLY in non-production with the dev mock provider.
  Accepts national digits with `country_code` or a full E.164/`00`-prefixed number (send `country_code` omitted/empty); a redundant dial-code prefix is stripped rather than applied twice.
  `503 { detail, code: "sms_unavailable" }` on provider failure/outage; `429` on abuse/cooldown.
- `POST /api/auth/phone/resend` `{ challenge_ref }` → same shape; `429` during cooldown.
- `POST /api/auth/phone/verify` `{ challenge_ref, code, name?, accept_terms?, accept_privacy? }`
  → `200 AuthResponse`. Unknown verified phone with `purpose=register` requires `name` (2-120 chars) + `accept_terms: true` + `accept_privacy: true`, creates account with immutable `public_id` and attaches verified phone. Known phone logs in (never creates duplicate). Wrong/expired/reused code → `401 { detail: "Invalid or expired verification code" }`. After a **valid** OTP only (proof of phone control), a number with no account on `purpose=login` gets `401 { detail: { code: "phone_not_registered", message: "..." } }` and an existing number on `purpose=register` gets `401 { detail: { code: "phone_already_registered", message: "..." } }` so the UI can guide the user to the right mode with a fresh OTP. Pre-OTP responses remain non-enumerating.

### Controlled email fallback & recovery
- `POST /api/auth/recovery/start` `{ email?: string }` → `200 { status: "accepted", challenge_ref?: string, masked_email?: string, expires_in?: number, resend_after?: number, delivery?: "sent"|"mock", mock_provider?: boolean, dev_otp?: string }`.
  Only a previously **verified** email linked to an existing account receives a challenge; arbitrary/unverified emails yield `{ status: "accepted" }` with no challenge (non-enumerating).
- `POST /api/auth/recovery/verify` `{ challenge_ref, code }` → `200 AuthResponse` with `session_scope: "recovery_restricted"`. Restricted sessions may view data but NOT perform financial operations, contact/security changes, or session management.
- `POST /api/auth/recovery/step-up` `{ factor: "phone_otp" | "totp" | "verified_email" }` (authenticated)
  → `200 { factor, challenge_ref?, requires_code?: boolean, expires_in?, resend_after?, delivery?, dev_otp? }`
- `POST /api/auth/recovery/step-up/verify` `{ code, factor?, challenge_ref? }` → `200 { ok: true, session_scope: "full", user }` (promotes current session).
- Sensitive requests from a restricted session return `403 { detail: { code: "step_up_required", message: "..." } }`; UI must show a step-up prompt/link, not silently fail.

### Security settings
- `GET /api/auth/security/overview` →
```
{ account_uuid, phone: { masked, verified, country_code } | null,
  email: { masked, verified } | null, primary_method,
  recovery_methods: string[], step_up_required: boolean,
  recent_events: [{ id, event_type, outcome, created_at, details }],
  recent_contact_changes: [{ id, kind, status, created_at }],
  sessions: [{ jti, created_at, last_seen_at, expires_at, device_label, current, session_scope }],
  alerts: [{ id, alert_type, severity, message, created_at }] }
```
- `GET /api/auth/sessions` → `{ items: SessionOut[] }`
- `POST /api/auth/sessions/revoke` `{ jti }` → `{ ok: true }`
- `POST /api/auth/logout-all` → `{ ok: true, revoked_sessions: number }`
- `POST /api/auth/phone/change/request` `{ phone_number, country_code? }` (full session; requires recent step-up)
  → `{ challenge_ref, new_phone_masked, waiting_until?, expires_in, resend_after, delivery?, dev_otp? }`
- `POST /api/auth/phone/change/confirm` `{ challenge_ref, code }` → `{ ok: true, phone: { masked, verified: true }, account_uuid, revoked_sessions, access_token, csrf_token, user }`
- `POST /api/auth/email/request` `{ email }` (full session) → `{ challenge_ref, masked_email, expires_in, resend_after, delivery?, dev_otp? }`
- `POST /api/auth/email/verify` `{ challenge_ref, code }` → `{ ok: true, email: { masked, verified: true } }`
- `DELETE /api/auth/email/{email_id}` → `{ ok: true }`

### Existing endpoints (preserved, secondary)
`POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/demo`, `POST /api/auth/demo-accounts`, `POST /api/demo/reset`, `GET /api/auth/me`, `POST /api/auth/logout`, `POST /api/auth/change-password`, `/api/auth/mfa/*` remain functional. Login/register now also set cookie+CSRF and return extended `user`.

## Frontend requirements
- `AuthPage`: default phone tab with country-code selector (`+91`, `+1`, `+44`, `+971`, `+61`), phone input, inline E.164-ish format validation, "Send OTP" button, OTP screen with resend cooldown timer (visible seconds), "Change phone number" link, "Can't access your phone?" recovery link, and a visually secondary "Email & password" option (register/login legacy). Terms & privacy consent checkboxes + optional email field on phone registration. Dev mock OTP hint only when backend returns `mock_provider: true`.
- `Recovery` flow in AuthPage: enter email → request challenge → enter code → restricted session banner + step-up prompt if needed.
- `SettingsPage`: dedicated "Phone & Email Security" section showing masked verified phone, phone status, masked verified email, email status, primary auth method, recovery methods, recent auth events, recent contact changes, active sessions (revoke per session / logout all), step-up-gated phone change and add/verify/remove email.
- `api.ts` / `AuthContext`: cookie-based `credentials: 'include'`, `X-CSRF-Token` header on mutations, refresh-on-401, no long-lived token in localStorage, cross-tab logout sync via a `kanjoos_auth_event` BroadcastChannel/storage signal, methods for all endpoints above.
