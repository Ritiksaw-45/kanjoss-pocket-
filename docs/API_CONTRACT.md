# Kanjoos Pocket AI — API Contract (v1)

All monetary amounts are JSON **strings with two decimals** (e.g. `"8000.00"`) so JavaScript
never loses precision. Dates are `YYYY-MM-DD`, timestamps are ISO-8601.
All protected endpoints require `Authorization: Bearer <token>`.
Errors use `{"detail": "..."}` with proper HTTP status codes.

## Auth
| Method | Path | Body / Response |
|---|---|---|
| POST | `/api/auth/register` | `{name, email, password}` → `{access_token, token_type:"bearer", user}` |
| POST | `/api/auth/login` | `{email, password}` → `{access_token, token_type:"bearer", user}` |
| POST | `/api/auth/demo` | `{}` → same shape, `user.is_demo = true` (fictional sample student account) |
| POST | `/api/auth/demo-accounts` | `{}` → `{accounts:[{label, email, password, token, virtual_balance}], note}` (two fictional QR payment accounts A `"5000.00"` / B `"2000.00"`) |
| GET | `/api/auth/me` | → `User` |
| POST | `/api/auth/logout` | → `{ok:true}` |

`User = {id, name, email, is_demo, created_at}`

## Dashboard
`GET /api/dashboard` →
```json
{
  "wallet": {"starting_balance":"0.00","total_income":"0.00","total_expenses":"0.00","balance":"0.00","recent_transactions":[Transaction]},
  "budget": {"id":1,"period":"monthly","period_start":"2026-12-01","period_end":"2026-12-31","limit":"10000.00","spent":"3000.00","remaining":"7000.00","utilization_pct":30.0,"configured":true,"by_category":[{"category":"Food","limit":"3000.00","spent":"1200.00","remaining":"1800.00"}]},
  "remaining_money": {"wallet_balance":"6000.00","unpaid_planned_payments":"1500.00","reserved_for_payments":"1500.00","remaining_budget":"6000.00","available_after_commitments":"4500.00","days_left":15,"daily_allowance":"300.00","weekly_allowance":"2100.00","warnings":[],"calculation_steps":[{"label":"...","value":"..."}]},
  "pocket_strength": {"score":74,"grade":"Steady","dimensions":[{"key":"budget_management","label":"Budget management","score":80,"weight":0.25,"explanation":"..."}],"insights":["..."],"updated_at":"..."},
  "spending_analytics": {"by_category":[{"category":"Food","amount":"1200.00","pct":40.0}],"monthly":[{"month":"2026-12","income":"...","expenses":"..."}],"transaction_count":12},
  "invest_learn": {"virtual_balance":"10000.00","learning_progress_pct":20.0,"completed_lessons":1,"total_lessons":8,"quiz_average":0.0,"market_sample":{"symbol":"RELIANCE","change_pct":1.2,"is_sample":true,"delayed":true,"data_source":"..."}},
  "notifications": [Notification]
}
```
`GET /api/dashboard/analytics` → `{spending_analytics, monthly_comparison, pocket_strength, clusters, trend, savings_progress}`

## Wallet & Transactions
`GET /api/wallet` → `{starting_balance, total_income, total_expenses, balance, transaction_count, currency:"INR"}`
`GET /api/wallet/history?q=&category=&date_from=&date_to=&type=all|income|expense&sort=date_desc|date_asc|amount_desc|amount_asc`
→ `{items:[Transaction], total, summary:{income, expense}}`
`Transaction = {id, amount, type:"income"|"expense", category, date, description, payment_method, notes, created_at, updated_at}`
`POST /api/transactions`, `PATCH /api/transactions/{id}`, `DELETE /api/transactions/{id}`
Body: `{amount, type, category, date?, description, payment_method?, notes?}` → `Transaction`

## Budgets
`GET /api/budgets?period_start=` → `{budgets:[Budget], active:Budget|null, previous:Budget|null, comparison:{current_spent, previous_spent, change_pct}}`
`Budget = {id, period:"monthly"|"weekly", period_start, period_end, limit, spent, remaining, utilization_pct, configured:true, by_category:[{category, limit, spent, remaining}]}`
`POST /api/budgets` `{period, period_start, total_limit, category_limits:{Food:"3000.00"}}` → `Budget`
`PATCH /api/budgets/{id}` → `Budget`

## Payment Planner
`GET /api/payments?status=all|planned|paid` → `{items:[Payment], summary:{unpaid_total, paid_total, due_soon_total, count_unpaid, count_paid, committed_reserve}}`
`Payment = {id, title, amount, category, due_date, frequency:"one_time"|"weekly"|"monthly", description, status:"planned"|"paid", paid_at, linked_transaction_id, created_at}`
`POST /api/payments` `{title, amount, category, due_date, frequency?, description?}` → `Payment`
`PATCH /api/payments/{id}`, `DELETE /api/payments/{id}`
`POST /api/payments/{id}/mark-paid` `{create_transaction?:boolean}` → `{payment, transaction_created, transaction, reserve_released}`

## QR & Simulated P2P Payments (`mode: "simulated"`)

All balances here are fictional virtual balances in `payment_profiles`, separate from the tracked wallet; successful confirmation also writes linked `Transaction` rows so wallet/analytics reflect the transfer. See [QR_PAYMENTS.md](QR_PAYMENTS.md).

| Method | Path | Body / Response |
|---|---|---|
| GET | `/api/payments/qr/me` | → `{token, version, expires_at, payload, qr_data_url, is_simulated:true, profile_balance}` |
| POST | `/api/payments/qr/generate` | `{}` → same shape; revokes prior active tokens |
| POST | `/api/payments/qr/revoke` | `{}` → `{revoked:true}` |
| POST | `/api/payments/qr/scan` | `{qr_payload}` → `{valid:true, receiver:{id, full_name, verified_phone_masked, payment_identity}, expires_at, is_simulated}` or `{valid:false, reason:"invalid_format"\|"unknown_token"\|"revoked"\|"expired", is_simulated}` |
| POST | `/api/payments/lookup-user` | `{phone_number, country_code?}` → `{found:true, user:{...}}` or `{found:false}` |
| GET | `/api/payments/me` | → `{user_id, virtual_balance, is_simulated:true, payment_identity}` |
| POST | `/api/payments/initiate` | `{receiver_id, amount, description?, idempotency_key?, qr_token_id?}` → `{transaction_id, reference, receiver:{id, full_name, payment_identity}, amount, description, mode:"simulated", status:"pending", requires_confirmation:true}` |
| POST | `/api/payments/confirm` | `{transaction_id, idempotency_key?}` → `{transaction_id, reference, status:"successful", mode:"simulated", amount, sender_balance_after, receiver_balance_after, linked_transaction_ids, receipt:{reference, sender_name, receiver_name, amount, description, mode, status, timestamp}}` (409 on duplicate confirm, 400 insufficient balance, 403 non-sender) |
| GET | `/api/payments/history` | optional `status`, `direction=sent\|received` → `{items:[{id, reference, direction, counterparty_name, amount, description, status, mode, created_at}], total}` |
| GET | `/api/payments/requests` | optional `status=pending\|accepted\|declined\|cancelled` → `{items:[{id, direction:"incoming"\|"outgoing", counterparty_name, amount, description, status, mode, requester_id, receiver_id, created_at, responded_at}], total}` |
| POST | `/api/payments/request` | `{receiver_id?\|phone_number?, amount, description?}` → `{id, status:"pending", amount, description, requester_id, receiver_id, created_at}` |
| POST | `/api/payments/{request_id}/accept` | `{}` → same shape as `/api/payments/confirm` (settles the requester's virtual balance to the receiver) |
| GET | `/api/payments/{transaction_id}` | → `receipt` object (sender or receiver only, otherwise 404) |
| POST | `/api/payments/provider/webhook` | signed provider event; `503 {"detail":"Live payment provider is disabled","code":"payment_provider_disabled"}` unless `LIVE_PAYMENT_PROVIDER_ENABLED=true`, then `X-Provider-Signature` HMAC-SHA256 with `LIVE_PAYMENT_PROVIDER_SECRET` → `202 {"received":true,"status":"acknowledged","event_id"}` or `401` |

QR payload scheme: `kanjoos-pocket-ai://v1/pay?token=<opaque>` (24-hour TTL, no PII in the QR). Scanning never moves money.

## Pocket Strength
`GET /api/pocket-strength` → `PocketStrength` (same object as dashboard) plus `metrics`
`GET /api/pocket-strength/breakdown` → `{score, grade, weights_documented, dimensions, metrics, insights, history:[{date, score}]}`

## Remaining Money
`GET /api/remaining-money?days=` → remaining_money object from dashboard
`POST /api/remaining-money/what-if` `{hypothetical_expense, category?}` → `{baseline, scenario, difference:{wallet_balance_delta, budget_remaining_delta, daily_allowance_delta}, is_hypothetical:true}`

## Savings Goals
`GET /api/savings-goals` → `{items:[Goal], total_target, total_saved}`
`Goal = {id, name, target_amount, current_saved, target_date, description, progress_pct, remaining_amount, created_at}`
`POST /api/savings-goals` `{name, target_amount, current_saved?, target_date?, description?}` → `Goal`
`PATCH /api/savings-goals/{id}` → `Goal`
`POST /api/savings-goals/{id}/contributions` `{amount, note?}` → `{goal, contribution}`
`GET /api/savings-goals/{id}/history` → `{items:[Contribution]}`
`POST /api/savings-goals/simulate` `{goal_id?, target_amount, current_saved, monthly_contribution, months}` → `{is_hypothetical:true, projected_amount, progress_pct, months_to_target}`

## Invest & Learn (all virtual / educational)
`GET /api/game/market?symbol=RELIANCE&range=1y` → `{symbol, name, currency, data_source, last_updated, delayed:true, is_sample:bool, points:[{date, open, high, low, close, volume}], change_pct, high, low, avg_volume, explanation}`
`GET /api/game/portfolio` → `{cash, virtual_balance, holdings:[{symbol, quantity, avg_price, current_price, value}], total_value, total_invested, pnl, is_virtual:true}`
`POST /api/game/portfolio/decision` `{symbol, action:"buy"|"sell", quantity, price}` → `{portfolio: Portfolio, is_virtual: true}`
`POST /api/game/session` `{difficulty:"beginner"|"intermediate"|"advanced", starting_allowance?}` → `GameSession`
`GameSession = {id, difficulty, starting_allowance, remaining_balance, spent, scenarios:[{id, title, category, amount, essential, description}], decisions:[...], status:"active"|"completed", created_at}`
`POST /api/game/scenario` `{session_id, scenario_id, decision:"pay"|"skip"|"reduce", custom_amount?}` → `{session, feedback:{classification, probabilities, educational_message, source}}`
`GET /api/game/history` → `{items:[GameSession]}`
`GET /api/game/lessons` → `{lessons:[{id, title, topic, summary, content, chart_points:[{date, close}], caution}]}`
`GET /api/game/quizzes` → `{quizzes:[{id, question, options:[str], topic}]}` (no `correct_index` leaked)
`POST /api/game/quizzes/attempt` `{quiz_id, selected_index}` → `{correct, correct_index, explanation, progress_pct}`

### Virtual stock market game (6 `game_*` tables; never touches real wallet)
`GET /api/game/account` → `{user_id, cash, starting_balance, remaining_money_at_init, expense_plan_version, game_initialized, initialized_at, last_plan_check, is_active}` (initializes once on first call from `remaining_money(...).available_after_commitments`)
`GET /api/game/expense-plan-check` → `{plan_changed, current_available, game_balance_at_init, expense_plan_version, last_plan_version_seen, message}` (never auto-resets)
`POST /api/game/expense-plan/ack` → `{expense_plan_version, game_reset:false, is_virtual:true}`
`GET /api/game/market/symbols` and `GET /api/game/market/search?q=` → `[{symbol, name, exchange:"NSE"|"BSE", currency:"INR"}]`
`GET /api/game/market/quotes?symbols=TCS,RELIANCE` → `[{symbol, name, exchange, currency, price, previous_close, change, change_pct, as_of, delayed:true, is_sample, data_source, data_error}]` (never fabricated live prices)
`POST /api/game/trade/buy` and `POST /api/game/trade/sell` `{symbol, action:"buy"|"sell", quantity, idempotency_key?}` → `PortfolioExtended` (duplicate idempotency key → 409; no live prices → 402)
`GET /api/game/portfolio/extended` → `PortfolioExtended = {cash, starting_balance, total_value, total_invested, cash_available, unrealized_pnl, realized_pnl, total_pnl, total_pnl_pct, holdings:[GameHoldingOut], recent_trades:[GameTradeOut], is_virtual:true}`
`GameHoldingOut = {id, symbol, quantity, avg_price, current_price, invested, current_value, unrealized_pnl, unrealized_pnl_pct, price_date, price_is_sample, price_error}`
`GameTradeOut = {id, reference, symbol, action, quantity, price, total, realized_pnl, executed_at}`
`GET /api/game/holdings` → `[GameHoldingOut]`; `GET /api/game/trades?limit=` → `[GameTradeOut]`; `GET /api/game/watchlist`, `POST /api/game/watchlist` `{symbol}`, `DELETE /api/game/watchlist/{symbol}`
`POST /api/game/reset` `{confirm:true}` → `PortfolioExtended` (`confirm:false` → 400); `POST /api/game/expense-plan/version/bump` → `{expense_plan_version, is_virtual:true}`
`POST /api/game/chat` `{message, language:"en-IN", conversation_id?}` → `{user_message, assistant_message, english_answer, language, detected_language, intent, translation, generation_source, generation_error, computed_facts, decision_tree}` (educational-only guardrail; never executes trades)
`POST /api/game/chat/translate` `{input, source_language_code?, target_language_code?, mode?}` → `{translated_text, source_language_code, target_language_code, model, error, applied}`

## Mayura Assistant & Prism
`POST /api/ai/chat` `{message, language:"en-IN", conversation_id?}` →
`{conversation_id, user_message, assistant_message, language, source_language, detected_language, intent, translation:{applied, direction, model, error}, computed_facts:{}, created_at}`
`GET /api/ai/conversations` → `{items:[{id, title, created_at}]}`
`GET /api/ai/conversations/{id}` → `{id, messages:[{id, role, content, created_at}]}`
`DELETE /api/ai/conversations/{id}` → `{ok:true}`
`POST /api/ai/translate` `{input, source_language_code, target_language_code, mode?}` → `{translated_text, source_language_code, target_language_code, model, error?}`
`POST /api/ai/prism/classify` `{kind:"expense_category"|"budget_status"|"game_outcome"|"intent", text?, state?}` → `{kind, predicted, probabilities, confidence, requires_confirmation, source:"sarvam-prism"|"user_trained_classifier"|"deterministic_fallback", keyword_hint?, error?}`

All Sarvam fallback `error` fields (in `/api/ai/translate`, `/api/ai/prism/classify`, and `translation.error` of `/api/ai/chat`) are `{code, message}` objects or `null` — never raw secrets or HTML. Frontend renders the `message` safely via `describeApiError`.

Supported Mayura languages: `en-IN`, `hi-IN`, `mr-IN`, `bn-IN`, `ta-IN`, `te-IN`, `gu-IN`, `kn-IN`, `ml-IN`, `pa-IN`, `od-IN`.

## Machine Learning
`GET /api/ml/model`, `POST /api/ml/train` → `{status:"ready"|"not_trained"|"insufficient_data", model_version:"spending-model-v2", trained_at, training_hash, sample_size, stale, needs_retraining, metrics:{clusters_selected, silhouette_score, trend_r2, trend_adjusted_r2, trend_direction, category_accuracy, category_model_available}, category_model:{available, ...}, features_used, preprocessing, explanation?, limitations}`; `DELETE /api/ml/model` → `{ok, removed}`
`GET /api/ml/spending-clusters` → `{status:"ready"|"insufficient_data", sample_size, clusters:[{id, label, count, avg_amount, dominant_recorded_category, features}], points:[{amount, gap_days, cluster, category, description, date}], silhouette_score, model_version, trained_at, stale, needs_retraining, explanation, limitations}`
`GET /api/ml/spending-trend` → `{status:"ready"|"insufficient_data", points:[{date, spent, best_fit}], slope, direction, r2, adjusted_r2, residual_std_error, model_version, trained_at, stale, needs_retraining, explanation, limitations}`

## Reports & Settings
`GET /api/reports/monthly?month=YYYY-MM` → `{month, income, expenses, net, budget_limit, utilization_pct, category_breakdown, payment_summary, goal_progress, insights}`
`GET /api/reports/export?format=csv|json` → downloadable file
`GET /api/settings`, `PATCH /api/settings` `{language, email_notifications, payment_reminders, budget_alerts, monthly_summary, starting_balance}`
`GET /api/notifications` → `{items:[Notification]}`, `PATCH /api/notifications/{id}/read` → `{ok:true, items:[Notification]}`, `POST /api/notifications/read-all` → `{ok:true, items:[Notification]}`

`Notification = {id, title, message, type, is_read:bool, created_at}`
`POST /api/auth/demo` and `POST /api/demo/reset` → `{ok:true, user, message}`
`DELETE /api/account` `{password}` → `{ok:true}`
