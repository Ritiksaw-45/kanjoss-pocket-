# API Reference

Base URL (local dev): `http://localhost:8000`. Interactive Swagger UI: `/docs`, OpenAPI JSON: `/openapi.json`, health check: `GET /health`.

## Conventions

- **Auth (phone-first default):** `POST /api/auth/phone/request-otp` + `POST /api/auth/phone/verify` set HttpOnly/SameSite/Secure cookie sessions (`kanjoos_session`, rotating `kanjoos_refresh` at `/api/auth`, readable `kanjoos_csrf`) and also return `access_token`. Browsers send `credentials: 'include'` plus `X-CSRF-Token: <kanjoos_csrf>` on every mutating `/api` call; on 401 call `POST /api/auth/refresh` once. Scripts may still use `Authorization: Bearer <access_token>` backed by the same revocable `user_sessions` row (`jti`, `sv`, `scope`). See [PHONE_AUTH_CONTRACT.md](PHONE_AUTH_CONTRACT.md) and [PHONE_AUTH.md](PHONE_AUTH.md).
- **Legacy secondary auth:** `POST /api/auth/register` and `/api/auth/login` remain functional with bcrypt passwords (>=10 chars, upper, lower, digit) and optional `mfa_code`. `/api/auth/demo` and `/api/auth/demo-accounts` (fictional QR accounts) are development-only and return `403` in production.
- All monetary amounts are JSON strings with exactly two decimals (`"6150.00"`); backend computes with `Decimal`.
- Dates are `YYYY-MM-DD`, timestamps are ISO-8601.
- Errors return `{"detail": "..."}` with appropriate 4xx/5xx status codes. Unhandled errors return only `{"detail": "An unexpected server error occurred."}`.
- Every user-scoped query filters by `user_id`; accessing another user's record returns 404. On PostgreSQL, Row Level Security policies provide additional defense in depth when the app connects with a non-table-owner role.
- Rate limits: general API `RATE_LIMIT_PER_MINUTE` (default 120/min), AI endpoints `AI_RATE_LIMIT_PER_MINUTE` (default 30/min), authentication endpoints `AUTH_RATE_LIMIT_PER_MINUTE` (default 10/min). Five failed logins lock an account for 15 minutes.
- Responses include security headers (CSP, nosniff, frame-ancestors, referrer-policy) and `/api` responses are `Cache-Control: no-store`. See [SECURITY.md](SECURITY.md).
- Exact request/response JSON shapes are specified in [API_CONTRACT.md](API_CONTRACT.md).

## All 121 `/api` endpoints (plus `/health`)

| Method | Path | Tag |
|---|---|---|
| POST | `/api/auth/register` | auth |
| POST | `/api/auth/login` | auth |
| POST | `/api/auth/demo` | auth |
| POST | `/api/auth/demo-accounts` | auth |
| POST | `/api/demo/reset` | auth |
| GET | `/api/auth/me` | auth |
| POST | `/api/auth/logout` | auth |
| POST | `/api/auth/change-password` | auth |
| GET | `/api/auth/mfa/status` | auth |
| POST | `/api/auth/mfa/setup` | auth |
| POST | `/api/auth/mfa/enable` | auth |
| POST | `/api/auth/mfa/disable` | auth |
| POST | `/api/auth/phone/request-otp` | phone-auth |
| POST | `/api/auth/phone/resend` | phone-auth |
| POST | `/api/auth/phone/verify` | phone-auth |
| POST | `/api/auth/recovery/start` | phone-auth |
| POST | `/api/auth/recovery/verify` | phone-auth |
| POST | `/api/auth/recovery/step-up` | phone-auth |
| POST | `/api/auth/recovery/step-up/verify` | phone-auth |
| GET | `/api/auth/security/overview` | phone-auth |
| GET | `/api/auth/sessions` | phone-auth |
| POST | `/api/auth/sessions/revoke` | phone-auth |
| POST | `/api/auth/logout-all` | phone-auth |
| POST | `/api/auth/phone/change/request` | phone-auth |
| POST | `/api/auth/phone/change/confirm` | phone-auth |
| POST | `/api/auth/email/request` | phone-auth |
| POST | `/api/auth/email/verify` | phone-auth |
| DELETE | `/api/auth/email/{email_id}` | phone-auth |
| POST | `/api/auth/refresh` | phone-auth |
| GET | `/api/dashboard` | dashboard |
| GET | `/api/dashboard/analytics` | dashboard |
| GET | `/api/remaining-money` | dashboard |
| POST | `/api/remaining-money/what-if` | dashboard |
| GET | `/api/wallet` | wallet |
| GET | `/api/wallet/history` | wallet |
| POST | `/api/transactions` | wallet |
| PATCH | `/api/transactions/{tx_id}` | wallet |
| DELETE | `/api/transactions/{tx_id}` | wallet |
| GET | `/api/budgets` | budgets |
| POST | `/api/budgets` | budgets |
| PATCH | `/api/budgets/{budget_id}` | budgets |
| GET | `/api/payments` | payments |
| POST | `/api/payments` | payments |
| PATCH | `/api/payments/{payment_id}` | payments |
| DELETE | `/api/payments/{payment_id}` | payments |
| POST | `/api/payments/{payment_id}/mark-paid` | payments |
| GET | `/api/payments/qr/me` | qr-payments |
| POST | `/api/payments/qr/generate` | qr-payments |
| POST | `/api/payments/qr/revoke` | qr-payments |
| POST | `/api/payments/qr/scan` | qr-payments |
| POST | `/api/payments/lookup-user` | qr-payments |
| GET | `/api/payments/me` | qr-payments |
| POST | `/api/payments/initiate` | qr-payments |
| POST | `/api/payments/confirm` | qr-payments |
| GET | `/api/payments/history` | qr-payments |
| GET | `/api/payments/requests` | qr-payments |
| POST | `/api/payments/request` | qr-payments |
| POST | `/api/payments/provider/webhook` | qr-payments |
| GET | `/api/payments/{transaction_id}` | qr-payments |
| POST | `/api/payments/{request_id}/accept` | qr-payments |
| GET | `/api/pocket-strength` | pocket-strength |
| GET | `/api/pocket-strength/breakdown` | pocket-strength |
| GET | `/api/savings-goals` | savings |
| POST | `/api/savings-goals` | savings |
| PATCH | `/api/savings-goals/{goal_id}` | savings |
| POST | `/api/savings-goals/{goal_id}/contributions` | savings |
| GET | `/api/savings-goals/{goal_id}/history` | savings |
| POST | `/api/savings-goals/simulate` | savings |
| GET | `/api/game/account` | invest-and-learn |
| POST | `/api/game/account/initialize` | invest-and-learn |
| GET | `/api/game/expense-plan-check` | invest-and-learn |
| POST | `/api/game/expense-plan/ack` | invest-and-learn |
| POST | `/api/game/expense-plan/version/bump` | invest-and-learn |
| GET | `/api/game/holdings` | invest-and-learn |
| GET | `/api/game/portfolio/extended` | invest-and-learn |
| POST | `/api/game/trade/buy` | invest-and-learn |
| POST | `/api/game/trade/sell` | invest-and-learn |
| GET | `/api/game/trades` | invest-and-learn |
| GET | `/api/game/watchlist` | invest-and-learn |
| POST | `/api/game/watchlist` | invest-and-learn |
| DELETE | `/api/game/watchlist/{symbol}` | invest-and-learn |
| GET | `/api/game/market/symbols` | invest-and-learn |
| GET | `/api/game/market/search` | invest-and-learn |
| GET | `/api/game/market/quotes` | invest-and-learn |
| GET | `/api/game/market/quote` | invest-and-learn |
| POST | `/api/game/portfolio/keep-existing` | invest-and-learn |
| POST | `/api/game/portfolio/reset` | invest-and-learn |
| GET | `/api/game/alchemy` | invest-and-learn |
| POST | `/api/game/alchemy/{lesson_id}/quiz` | invest-and-learn |
| POST | `/api/game/reset` | invest-and-learn |
| POST | `/api/game/chat` | invest-and-learn |
| POST | `/api/game/chat/translate` | invest-and-learn |
| GET | `/api/game/market` | invest-and-learn |
| GET | `/api/game/portfolio` | invest-and-learn |
| POST | `/api/game/portfolio/decision` | invest-and-learn |
| POST | `/api/game/session` | invest-and-learn |
| POST | `/api/game/scenario` | invest-and-learn |
| GET | `/api/game/history` | invest-and-learn |
| GET | `/api/game/lessons` | invest-and-learn |
| POST | `/api/game/lessons/{lesson_id}/complete` | invest-and-learn |
| GET | `/api/game/quizzes` | invest-and-learn |
| POST | `/api/game/quizzes/attempt` | invest-and-learn |
| POST | `/api/ai/chat` | sarvam-ai |
| GET | `/api/ai/conversations` | sarvam-ai |
| GET | `/api/ai/conversations/{conversation_id}` | sarvam-ai |
| DELETE | `/api/ai/conversations/{conversation_id}` | sarvam-ai |
| POST | `/api/ai/translate` | sarvam-ai |
| POST | `/api/ai/prism/classify` | sarvam-ai |
| GET | `/api/ml/spending-clusters` | machine-learning |
| GET | `/api/ml/spending-trend` | machine-learning |
| GET | `/api/ml/model` | machine-learning |
| POST | `/api/ml/train` | machine-learning |
| DELETE | `/api/ml/model` | machine-learning |
| GET | `/api/reports/monthly` | reports |
| GET | `/api/reports/export` | reports |
| GET | `/api/settings` | settings |
| PATCH | `/api/settings` | settings |
| GET | `/api/notifications` | settings |
| PATCH | `/api/notifications/{notification_id}/read` | settings |
| POST | `/api/notifications/read-all` | settings |
| DELETE | `/api/account` | settings |
| GET | `/health` | system |

## Common query parameters

- `GET /api/wallet/history`: `q`, `category`, `date_from`, `date_to`, `type=all|income|expense`, `sort=date_desc|date_asc|amount_desc|amount_asc`
- `GET /api/budgets`: `period_start=YYYY-MM-DD`
- `GET /api/payments`: `status=all|planned|paid`
- `GET /api/payments/history`: `status=pending|successful|failed|cancelled`, `direction=sent|received`
- `GET /api/payments/requests`: `status=pending|accepted|declined|cancelled`
- `GET /api/remaining-money`: `days=<int>`
- `GET /api/game/market`: `symbol`, `range` (e.g. `1mo`, `1y`)
- `GET /api/game/market/search`: `q` (symbol or company name substring), `as_items=true` (`{ items: [...] }` envelope)
- `GET /api/game/market/quotes`: `symbols` (comma-separated NSE/BSE symbols; empty = all)
- `GET /api/game/market/quote`: `symbol` (single delayed quote with `as_of`, `is_sample`, `data_error`)
- `GET /api/game/trades`: `limit` (1–200), `source=virtual`, `as_items=true`
- `GET /api/game/watchlist`: `as_items=true`
- `GET /api/reports/monthly`: `month=YYYY-MM`
- `GET /api/reports/export`: `format=csv|json`

## Database

50 app tables defined in `backend/app/models/entities.py`, managed by Alembic across ten revisions ending at `d0e1f2a3b4c5` (`797cb2da8f90` → `b41e9c2a7d31` → `c3f8b1a9d402` → `d4e5f6a7b8c9` → `e5f6a7b8c9d0` → `f6a7b8c9d0e1` → `a7b8c9d0e1f2` → `b8c9d0e1f2a3` → `c9d0e1f2a4b5_phone_first_auth` → `d0e1f2a3b4c5_invest_learn_portfolio`). The new tables include `users.public_id` (immutable UUID), `user_phone_numbers`, `user_email_addresses`, `authentication_challenges`, `account_recovery_requests`, `phone_change_requests`, `authentication_events`, `security_alerts`, `security_audit_logs`, plus the ported Invest & Learn `virtual_portfolios`, `virtual_trades`, `virtual_watchlist`, `virtual_portfolio_snapshots`, and `virtual_game_reset_logs`. SQLite is the local fallback; PostgreSQL works by setting `DATABASE_URL=postgresql+psycopg://...` (use a non-table-owner app role in production so RLS is enforced). See [SECURITY.md](SECURITY.md), [PHONE_AUTH.md](PHONE_AUTH.md), [QR_PAYMENTS.md](QR_PAYMENTS.md), and [README.md](../README.md).
