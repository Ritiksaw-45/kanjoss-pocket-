# API Reference

Base URL (local dev): `http://localhost:8000`. Interactive Swagger UI: `/docs`, OpenAPI JSON: `/openapi.json`, health check: `GET /health`.

## Conventions

- Auth: `Authorization: Bearer <access_token>` (JWT, bcrypt-verified credentials). Register or log in via `/api/auth/register`, `/api/auth/login`, or `/api/auth/demo`.
- All monetary amounts are JSON strings with exactly two decimals (`"6150.00"`); backend computes with `Decimal`.
- Dates are `YYYY-MM-DD`, timestamps are ISO-8601.
- Errors return `{"detail": "..."}` with appropriate 4xx/5xx status codes.
- Every user-scoped query filters by `user_id`; accessing another user's record returns 404.
- Rate limits: general API `RATE_LIMIT_PER_MINUTE` (default 120/min), AI endpoints `AI_RATE_LIMIT_PER_MINUTE` (default 30/min).
- Exact request/response JSON shapes are specified in [API_CONTRACT.md](API_CONTRACT.md).

## All 60 `/api` endpoints (plus `/health`)

| Method | Path | Tag |
|---|---|---|
| POST | `/api/auth/register` | auth |
| POST | `/api/auth/login` | auth |
| POST | `/api/auth/demo` | auth |
| POST | `/api/demo/reset` | auth |
| GET | `/api/auth/me` | auth |
| POST | `/api/auth/logout` | auth |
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
| GET | `/api/pocket-strength` | pocket-strength |
| GET | `/api/pocket-strength/breakdown` | pocket-strength |
| GET | `/api/savings-goals` | savings |
| POST | `/api/savings-goals` | savings |
| PATCH | `/api/savings-goals/{goal_id}` | savings |
| POST | `/api/savings-goals/{goal_id}/contributions` | savings |
| GET | `/api/savings-goals/{goal_id}/history` | savings |
| POST | `/api/savings-goals/simulate` | savings |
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
- `GET /api/remaining-money`: `days=<int>`
- `GET /api/game/market`: `symbol`, `range` (e.g. `1mo`, `1y`)
- `GET /api/reports/monthly`: `month=YYYY-MM`
- `GET /api/reports/export`: `format=csv|json`

## Database

21 normalized tables defined in `backend/app/models/entities.py`, managed by Alembic (`797cb2da8f90_initial_schema_20_tables.py` → `b41e9c2a7d31_add_ml_model_artifacts.py`). SQLite is the local fallback; PostgreSQL works by setting `DATABASE_URL=postgresql+psycopg://...`.
