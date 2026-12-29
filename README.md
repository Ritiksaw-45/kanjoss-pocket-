<<<<<<< HEAD
# Kanjoos Pocket AI

KANJOOS POCKET AI is an AI-powered smart wallet and personal finance management platform designed to help users manage their money efficiently. It provides features such as expense tracking, smart budgeting, savings goals, transaction history, QR-based payment support, and an AI financial assistant. It aims to make everyday financial management smarter, easier, and more accessible through AI and multilingual support.

- **Frontend:** React 18 + TypeScript + Vite + Tailwind + React Router + Recharts + Lucide + React Hook Form + Zod
- **Backend:** Python 3.11 + FastAPI + Pydantic v2 + SQLAlchemy 2 + Alembic + PostgreSQL (SQLite fallback)
- **AI:** Real Sarvam Mayura (`mayura:v1`), Sarvam Prism (`sarvam-prism`) and Sarvam chat (`sarvam-105b`), server-side only
- **Deployment:** Docker Compose and a Streamlit starter interface (`streamlit_app.py`)
- **Money:** All arithmetic uses `Decimal` with 2-decimal quantization; JSON transports amounts as `"1234.50"` strings so JavaScript never loses precision.

## Quick start (local development)

### 1. Configure environment

```bash
cp .env.example .env
# Set AUTH_SECRET to a long random value.
# Add SARVAM_API_KEY only on the server (never in frontend .env).
```

`SARVAM_API_KEY` is optional to boot the app. Set it in the project-root `.env` (gitignored, server-side only) and restart `uvicorn` so `get_settings()` loads it; `GET /health` then reports `sarvam_configured: true`. Without it, Mayura/Prism/chat return an explicit, labelled deterministic fallback with the API error code; with it, real Sarvam endpoints are called (see [docs/SARVAM_INTEGRATION.md](docs/SARVAM_INTEGRATION.md)). Never put the key in `frontend/.env` or any client bundle.

**Phone-first login:** new users register and sign in with a mobile number + OTP (default tab on the login screen; dev mock OTP is shown in the response only in development). `users.public_id` is an immutable UUID; changing your phone number keeps the same account and wallet. In production, configure `SMS_PROVIDER=http` + `SMS_PROVIDER_URL` and `EMAIL_PROVIDER=smtp` + `SMTP_HOST`; mock providers fail closed. Legacy email/password login remains available as a secondary option. See [docs/PHONE_AUTH.md](docs/PHONE_AUTH.md).

### 2. Backend

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

Interactive OpenAPI docs: `http://localhost:8000/docs`, health: `http://localhost:8000/health`.

### 3. Frontend

```bash
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173`. The Vite dev server proxies `/api` to `http://127.0.0.1:8000` by default; if your backend runs on another port, set `VITE_API_PROXY_TARGET=http://127.0.0.1:<port>` in `frontend/.env.local` (gitignored) and restart Vite. Alternatively, build the frontend (`npm run build`, copy `frontend/dist` to `frontend_dist/`) and open `http://localhost:8000` directly — FastAPI serves the built app and `/api` same-origin.

### 4. Try the fictional demo account

Click **Explore demo** on the login screen (or `POST /api/auth/demo`).

- Credentials: `demo@kanjoospocket.local` / `DemoStudent@2026`
- All demo transactions, payments, goals, and notifications are fictional and labelled `SAMPLE`.
- Demo data is isolated by `user_id` from real accounts and can be reset any time via **Settings → Reset demo** (`POST /api/demo/reset`).
- Newly registered real users start with `0.00` — no random balances are ever assigned.

To try the QR payment demo, click **Demo A · sender ₹5000** or **Demo B · receiver ₹2000** on the login screen (or `POST /api/auth/demo-accounts`). Generate/scan a QR in **My QR** / **Scan & Pay**, enter an amount, and explicitly confirm a `SIMULATED` transfer; see [docs/QR_PAYMENTS.md](docs/QR_PAYMENTS.md) and `python scripts/demo_walkthrough.py`. These virtual balances are separate from the manually tracked wallet.

### 5. Run the ML model from the command line

From `backend/` (uses the same `kanjoos.db` as the running app, or an isolated temporary DB with `--fresh`):

```bash
python scripts/run_model.py                      # train + inspect + sample suggestions on demo data
python scripts/run_model.py --fresh              # isolated temporary DB, never touches kanjoos.db
python scripts/run_model.py --predict "Canteen lunch" --predict "Bus pass"
python scripts/run_model.py --json               # full JSON responses
python scripts/run_model.py --email you@example.com --password 'YourPassword'
python scripts/run_model.py --no-train           # inspect existing artifact only
python scripts/run_model.py --delete             # remove this account's trained artifact
```

Requires at least 12 recorded expenses for training; the 16 `SAMPLE` demo expenses exceed that threshold. With the API running, the same operations are `POST /api/ml/train`, `GET /api/ml/model`, `GET /api/ml/spending-clusters`, and `GET /api/ml/spending-trend` (authenticated with `POST /api/auth/demo` or `/api/auth/login`).

## Docker Compose

```bash
docker compose up --build
# Web: http://localhost:8080   API: http://localhost:8000
# Optional PostgreSQL: docker compose --profile postgres up --build
# Then set DATABASE_URL=postgresql+psycopg://kanjoos:change-me@db:5432/kanjoos
```

nginx serves the built React app and proxies `/api` to the FastAPI container. Set `AUTH_SECRET` and `SARVAM_API_KEY` in `.env` before deploying.

## Features

| Area | What it does |
|---|---|
| Dashboard sketch | Top row: E-Wallet, Monthly Budget, Remaining Money. Middle row: Pocket Strength + Spending Analytics. Bottom row: Invest & Learn + Mayura assistant. |
| E-Wallet & Transactions | Tracked starting balance, income/expense ledger, search, category/date/type filters, sorting, edit/delete. |
| Budgets | Monthly or weekly limits, optional per-category limits, current vs previous period comparison. |
| Payment Planner | Planned one-time/weekly/monthly payments reserved from remaining money; `mark-paid` releases the reserve and creates **at most one** linked expense (guarded by status + `linked_transaction_id`). |
| QR & Simulated Payments | My QR (24-hour revocable opaque token), camera/manual Scan & Pay, verified phone discovery, payment requests, explicit confirmation, atomic virtual debit/credit with ledger + linked wallet transactions, receipts, history, CSV export, HMAC-guarded (disabled) provider webhook. **Never real money.** |
| Remaining Money | Ordered calculation steps, daily/weekly allowance, warnings, and a non-persisting what-if simulator. |
| Pocket Strength | Explainable 0–100 score from 5 documented dimensions; missing data gets a neutral 60 baseline. **Not a credit score.** See [docs/SCORING.md](docs/SCORING.md). |
| Savings Goals | Goals, contributions, history, and hypothetical monthly-contribution simulation. |
| Invest & Learn | Virtual stock market game with balance initialized once from `remaining_money(...)["available_after_commitments"]`, persisted across sessions and never backed by real funds. Monthly expense-plan version changes offer **Reset Game** (two-step confirm, permanent-loss warning) or **Keep Existing Game** without auto-resetting. NSE/BSE symbol search, delayed/historical Yahoo prices with `as_of` timestamps (never fabricated live prices; `is_sample`/`data_error` labelled), simulated buy/partial sell with weighted average cost, realized/unrealized P&L, idempotency keys, trade audit history, watchlist, daily snapshots, progressive lessons/quizzes with "patterns do not guarantee future prices" warnings, and a game-only Sarvam tutor. Extended state lives in 6 separate `game_*` tables; `/api/game/portfolio/extended` serves the new shape while legacy `/api/game/portfolio` stays available. |
| Mayura & Prism | Real multilingual assistant and game tutor (`mayura:v1`, `sarvam-prism`, `sarvam-105b`), 11 Mayura languages, direct translation, Prism classification with calibrated probabilities and confirmation threshold, plus an educational-only advice guardrail in the game chat. Server-side key only. |
| ML Analytics | Per-user persisted `spending-model-v2` (21st table `ml_model_artifacts`, JSON-only): engineered features, silhouette-selected K-means clusters, OLS best-fit trend with R²/adjusted R², cross-validated description-based category suggestion that supplements Prism on outage, staleness detection, retrain/delete controls. Explicit sample-size requirements and limitations; never a forecast or verified category assignment. |
| Notifications & Reports | In-app alerts (budget ≥85%, payments due within 7 days), optional SMTP email, monthly report, CSV/JSON export. |
| Phone-first Auth & Security | Default phone-number OTP registration/login with immutable UUID `public_id`, purpose-bound single-use OTPs, anti-OTP-bombing limits, HttpOnly/SameSite/Secure cookie sessions with rotating refresh tokens + CSRF, non-enumerating verified-email recovery → restricted session until step-up, step-up-gated phone change with recycled-number/SIM-swap checks and session revocation, masked PII and auditable auth events/alerts. Legacy bcrypt email/password + optional TOTP MFA remain secondary; per-user isolation on every query plus PostgreSQL RLS, AI prompt-injection/output guardrails, security headers, rate limiting, CORS/Host allowlists, env-only secrets. See [docs/PHONE_AUTH.md](docs/PHONE_AUTH.md) and [docs/SECURITY.md](docs/SECURITY.md). |

## Documentation

- [docs/API_CONTRACT.md](docs/API_CONTRACT.md) — canonical JSON shapes (money as 2-decimal strings)
- [docs/API.md](docs/API.md) — complete endpoint reference
- [docs/QR_PAYMENTS.md](docs/QR_PAYMENTS.md) — simulated QR payment contract, demo accounts and 15-step walkthrough
- [docs/PRD_CHECKLIST.md](docs/PRD_CHECKLIST.md) — PRD coverage status
- [docs/SCORING.md](docs/SCORING.md) — Pocket Strength weights and formulas
- [docs/SARVAM_INTEGRATION.md](docs/SARVAM_INTEGRATION.md) — verified Sarvam endpoints, models, and fallback behaviour
- [docs/SECURITY.md](docs/SECURITY.md) — implemented security controls, automated evidence, production configuration and limitations
- [docs/PHONE_AUTH.md](docs/PHONE_AUTH.md) — phone-first auth implementation, verification evidence, and honest implemented/partial/not-implemented status
- [docs/PHONE_AUTH_CONTRACT.md](docs/PHONE_AUTH_CONTRACT.md) — frozen phone-first cookie/CSRF/endpoint contract
- [docs/PHONE_SETUP.md](docs/PHONE_SETUP.md) — Android phone-only setup via Termux (no PC needed afterwards)
- [AGENTS.md](AGENTS.md) — Sarvam AI agent development rules

## Verification performed

Executed on 2026-12-28 in the project directory (phone-first auth + Invest & Learn port + prior hardening; detailed evidence in [docs/SECURITY.md](docs/SECURITY.md) and [docs/PHONE_AUTH.md](docs/PHONE_AUTH.md)):

| Check | Command | Result |
|---|---|---|
| Database migration | `python -m alembic upgrade head` | 50 app tables + `alembic_version` across ten revisions ending at `d0e1f2a3b4c5`; includes immutable UUIDs, verified contacts, challenges, recovery/audit and ported virtual portfolio tables, with PostgreSQL RLS policies on user-scoped tables |
| Backend test suite | `python -m pytest -q` | **74 passed** (phone-first auth, Invest & Learn port, AI gateway/security hardening, QR payments, wallet/game/ML regression) |
| Frontend typecheck + build | `npm run build` | passed, 0 TypeScript errors (route-level lazy loading; camera scanner `html5-qrcode` in an async chunk) |
| Frontend test suite | `npm test -- --run` | **12 test files, 44 tests passed** (money/utils, API client, auth, phone security section, Invest & Learn Alchemy curriculum + guided assistant, dashboard, transactions, ML model card, responsive drawer, My QR, Scan & Pay, payment history/receipt) |
| QR payment walkthrough | `python scripts/demo_walkthrough.py` against live `uvicorn` | **29 HTTP assertions passed, 0 failed** (₹500 A→B: `5000.00→4500.00`, `2000.00→2500.00`, duplicate confirm 409, linked wallet/dashboard recalculation, webhook 503, demo reset) |
| Full end-to-end route flow | Live `uvicorn` + Node `fetch` exercising all 99 `/api` operations (75 legacy + 19 game + 5 new auth-security routes) on a fresh real user and fictional demo accounts | **176 assertions passed, 0 failed** (including `mark-paid` 409 double-deduction guard, ML train/stale/delete/auto-retrain, Prism classification, CSV/JSON export, QR request/accept, idempotency-key payload-conflict 409, atomic confirm, receipt/history, provider guard) |
| Live game & Sarvam verification | Live `uvicorn` with `SARVAM_API_KEY` loaded from `.env` | **22/22 checks passed**: 20-symbol delayed quote universe with `as_of` (graceful labelled sample fallback), 20-point TCS chart, English `sarvam-105b` chat + `sarvam-prism` intent (`concept_explanation`), Hindi `mayura:v1` both directions, Prism advice guardrail blocked, simulated buy/sell with `realized_pnl`, 6 concurrent account/plan-check requests all 200 |
| 13 acceptance scenarios | Live `uvicorn` + `verify_13_scenarios.py` | **13/13 passed**: server-side key only, NSE/BSE search, delayed quotes/chart, one-time virtual init & persistence, plan-version detection, Keep Existing Game ack, two-step Reset Game, idempotent buy & cash guard, partial sell & weighted avg cost, trade audit & isolation, watchlist, P&L/lessons/warnings, game-only Mayura+Prism tutor with guardrail & no trades |

**Limitations:**
- Docker is not installed on the development machine, so `docker compose up --build` was not executed; the Dockerfiles and Compose configuration are provided but unverified locally.
- Live UPI/provider settlement is disabled (`LIVE_PAYMENT_PROVIDER_ENABLED` false) and the signed webhook guard is tested in the disabled state only; all QR transfers are explicitly `SIMULATED`.
- PostgreSQL RLS policies are enabled by migration but were not executed against a live PostgreSQL instance locally; production must connect with a non-table-owner role for RLS to apply. Rate limits, OTP attempt buckets, and the daily provider cap are per-process in-memory; production needs a shared store for global limits and real configured SMS/email providers. See [docs/SECURITY.md](docs/SECURITY.md) and [docs/PHONE_AUTH.md](docs/PHONE_AUTH.md).
- Market quotes use delayed/historical closes (latest available trading day) and are explicitly labelled with `as_of`, `delayed: true`, `is_sample`, and `data_error`; there are no real-time tick prices or broker execution.

## Safety & disclaimers

- This app tracks a personal wallet; it is **not** a bank, payment processor, or broker.
- Game portfolio, chart lessons, and market samples are educational simulations using historical/delayed data — never real trade recommendations.
- Pocket Strength is a habit mirror based on user-entered data, not a credit score or financial judgement.
=======
# kanjoss-pocket-
>>>>>>> origin/main
