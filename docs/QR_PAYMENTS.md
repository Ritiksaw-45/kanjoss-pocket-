# QR payments & simulated demo engine

All peer-to-peer payments in this app are **explicitly `SIMULATED`**. No real bank, UPI, card, or payment-provider money moves. Virtual balances live in `payment_profiles.virtual_balance` and are **kept separate** from the manually tracked wallet (`wallet_accounts` / `transactions`).

## Payment identity

- Every user has a `PaymentProfile` with a unique, non-guessable `payment_identity` and a separate `virtual_balance` (`"0.00"` for newly registered real accounts).
- QR payloads contain only `kanjoos-pocket-ai://v1/pay?token=<opaque>` — no email, phone number, name, or account balance.
- Tokens are 24-hour, revocable, and regenerable (`POST /api/payments/qr/generate` revokes all prior active tokens for that user).
- Scanning (`POST /api/payments/qr/scan`) only validates and resolves the receiver; it never moves money. Failure reason codes: `invalid_format`, `unknown_token`, `revoked`, `expired`.
- Phone discovery (`POST /api/payments/lookup-user`) returns a profile preview only for verified numbers, is rate-limited, and masks the phone number. A phone number is an identity lookup, never a payment authorization.

## Confirming a simulated payment

1. `POST /api/payments/initiate` with `receiver_id`, `"amount"` (2-decimal string), optional `description`, `idempotency_key`, `qr_token_id`. Creates a `pending` `PaymentTransaction` with a unique `KJP-...` reference. No balances change. Replaying the same `idempotency_key` with identical details returns the original transaction; reusing the key with different amount/receiver/description returns `409`.
2. The user sees receiver, verified identity, amount, description, and `SIMULATED` mode, then explicitly clicks confirm.
3. `POST /api/payments/confirm` settles atomically in one DB transaction (SAVEPOINT + conditional guarded `UPDATE`s on SQLite, `SELECT ... FOR UPDATE` on PostgreSQL):
   - Debits sender's virtual balance and credits receiver's virtual balance.
   - Writes two `PaymentLedgerEntry` rows with `balance_after`.
   - Writes linked `Transaction` rows (sender `Transfer` expense, receiver `Transfer` income, description prefixed `SIMULATED PAYMENT <reference>`) so wallet totals, budgets, analytics, remaining money, and Pocket Strength recalculate on next read.
   - Writes a `PaymentAuditLog` entry.
   - Rejects second confirmation / double debit with `409`, insufficient virtual balance with `400`, and non-sender confirmation with `403`.

Receipt: `GET /api/payments/{transaction_id}` (sender or receiver only). History: `GET /api/payments/history` with optional `status` and `direction` filters. Payment requests: `GET /api/payments/requests` (optional `status`), `POST /api/payments/request`, and `POST /api/payments/{request_id}/accept` (conditional `pending` guard; a second accept returns `409`).

## Live provider guard

`POST /api/payments/provider/webhook` returns `503 {"detail": "Live payment provider is disabled", "code": "payment_provider_disabled"}` unless `LIVE_PAYMENT_PROVIDER_ENABLED=true`. Enabling it requires a >=32-character `LIVE_PAYMENT_PROVIDER_SECRET` at startup. Events require a valid `X-Provider-Signature` (HMAC-SHA256 hex, optionally `sha256=`-prefixed, over the raw body or `"{X-Provider-Timestamp}." + raw_body` when the timestamp header is provided; timestamp skew max 5 minutes). Invalid signatures return `401`; bodies over 64 KB return `413`; event payloads stored in `payment_provider_events` are PII-redacted (keys matching password/secret/token/authorization/api_key/phone/email/card/upi/account_number are replaced with `[redacted]`). The endpoint only acknowledges signed events; it never settles balances or claims a real payment. See [SECURITY.md](SECURITY.md).

## Fictional hackathon demo accounts

In development, `POST /api/auth/demo-accounts` creates/returns two clearly labelled fictional accounts (all demo endpoints return `403` when `ENVIRONMENT=production`):

| Label | Email | Starting virtual balance |
|---|---|---|
| Demo User A | `demoA@kanjoospocket.local` | `"5000.00"` |
| Demo User B | `demoB@kanjoospocket.local` | `"2000.00"` |

Password for both: `DemoStudent@2026` (or `DEMO_PASSWORD` env override). The primary sample student (`demo@kanjoospocket.local`) remains available via `POST /api/auth/demo`.

### 15-step walkthrough

1. `POST /api/auth/demo-accounts` → take tokens for A and B (or log in via `/api/auth/login`).
2. As A: `GET /api/payments/qr/me`; as B: `GET /api/payments/qr/me` (both return `qr_data_url`).
3. As A: `POST /api/payments/qr/scan` with B's `payload` → `valid: true`, receiver's verified name and payment identity.
4. As A: `POST /api/payments/initiate` with B's `receiver_id` and `amount: "500.00"` → `requires_confirmation: true`, `status: "pending"`.
5. As A: `POST /api/payments/confirm` → `status: "successful"`, `sender_balance_after: "4500.00"`, `receiver_balance_after: "2500.00"`.
6. `GET /api/payments/me` for both accounts to verify balances.
7. `GET /api/payments/history` for both (A `sent`, B `received`).
8. `GET /api/payments/{transaction_id}` → receipt with reference, names, amount, date/time, status, mode, description.
9. `GET /api/dashboard` for both → updated tracked wallet, spending analytics, and remaining money (simulated transfer is a linked `Transfer` transaction).
10. `GET /api/remaining-money` → ordered calculation and daily/weekly allowance.
11. `GET /api/pocket-strength` → refreshed explainable score.
12. `POST /api/ai/chat` with a Marathi or Hindi question about remaining money → deterministic Python calculation + Mayura translation when `SARVAM_API_KEY` is configured (labelled fallback otherwise).
13. `POST /api/ai/prism/classify` on a transaction description → structured category with confidence and `requires_confirmation: true` (using `user_trained_classifier` when Prism is unconfigured).
14. `GET /api/game/lessons` and `POST /api/game/session` → open the financial learning game.
15. Call `POST /api/demo/reset` with a demo-account token to restore all fictional sample data and virtual balances.

Running this walkthrough: `cd backend && python scripts/demo_walkthrough.py` (requires `uvicorn app.main:app --host 127.0.0.1 --port 8000`). Verified on 2026-12-26: **29 HTTP assertions passed, 0 failed**, including duplicate-confirm 409 and provider-webhook 503.

## Database tables (7 added)

`payment_profiles`, `payment_qr_tokens`, `payment_requests`, `payment_transactions`, `payment_ledger_entries`, `payment_provider_events`, `payment_audit_logs` — migration `backend/alembic/versions/c3f8b1a9d402_add_qr_payments.py`, plus `wallet_accounts` (`d4e5f6a7b8c9_add_wallet_accounts.py`), bringing the schema to the 28 PRD tables plus `ml_model_artifacts` and `alembic_version` (29 app tables, 30 including `alembic_version`).
