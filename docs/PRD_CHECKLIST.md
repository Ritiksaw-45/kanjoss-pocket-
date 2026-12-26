# PRD Coverage Checklist — KANJOOS POCKET AI

Status legend: `DONE` = implemented and verified by tests/smoke runs; `IN PROGRESS` = being built now; `PARTIAL` = implemented with explicit documented limitations; `ON HOLD` = requires credentials/environment not available.

| PRD Part | Scope | Status | Evidence / Notes |
|---|---|---|---|
| 1–2 | Master objective, product concept, no fake functionality | DONE | Real FastAPI + React app; deterministic calculations; labelled fallbacks; no hardcoded dashboard values |
| 3 | Tech stack (React/TS/Vite/Tailwind/RHF/Zod/Recharts/Lucide; FastAPI/SQLAlchemy/Alembic; scikit-learn; qrcode + html5-qrcode) | DONE | `backend/requirements.txt` (`qrcode[pil]==8.2`), `frontend/package.json` (`html5-qrcode` 2.3.9) |
| 4 | Modular architecture, user isolation, env-only keys | DONE | `backend/app/{api,services,ml,ai,financial,database}/`, `frontend/src/{pages,components,services}/` |
| 5 | Registration, login, bcrypt, JWT, logout, settings, deletion | PARTIAL | Implemented; verified phone number + password recovery flow not yet wired (demo accounts use verified placeholder numbers) |
| 6 | Dashboard sketch (header, sidebar, 3 top cards, Pocket Strength + Spending Analytics, Invest & Learn + Mayura, quick actions, floating Mayura) | DONE | `DashboardPage.tsx`, `AppLayout.tsx`, `MayuraDrawer.tsx`; QR quick actions and floating Mayura drawer wired |
| 7 | E-Wallet: tracked balance, income/expense, edit/delete, search/filter, CSV export | DONE | `WalletPage.tsx`, `TransactionsPage.tsx`, `backend/app/api/wallet.py`, `reports.py`; virtual demo payment balances kept separate |
| 8 | QR system: My QR, Scan & Pay, phone discovery, explicit confirmation, atomic simulated engine, receipts, provider interface | DONE | 7 payment tables + 15 QR/payment routes; camera/manual scanning, revocable 24h tokens, atomic settlement + linked transactions, HMAC provider webhook disabled by default; `docs/QR_PAYMENTS.md`, 29/29 walkthrough assertions |
| 9 | Payment history & receipts | DONE | `PaymentHistoryPage.tsx` (filters/search/receipt modal/CSV), `ReceiveMoneyPage.tsx`, `GET /api/payments/history`, `GET /api/payments/requests`, `GET /api/payments/{transaction_id}` |
| 10 | Payment planner (single-linked expense on mark-paid) | DONE | `PaymentPlannerPage.tsx`, `backend/app/api/payments.py`; double-deduction guarded |
| 11 | Remaining-money intelligence + what-if | DONE | `RemainingMoneyPage.tsx`, `backend/app/financial/engine.py` |
| 12 | Pocket Strength (explainable, not a credit score) | DONE | `PocketStrengthPage.tsx`, `docs/SCORING.md` |
| 13 | Savings goals + contributions + simulation | DONE | `SavingsGoalsPage.tsx`, `backend/app/api/savings.py` |
| 14 | Invest & Learn (market, virtual portfolio, budget game, quizzes) | DONE | `InvestLearnPage.tsx` (9 tabs with quotes/charts, trade, chat), `backend/app/api/game_trading.py`, `backend/app/api/learning.py`, `backend/app/ai/game_tutor.py`; 6 `game_*` tables, one-time virtual init from remaining money, plan-version reset/keep flow, delayed NSE/BSE quotes, simulated buy/sell with realized P&L, watchlist, snapshots, lessons/quizzes; 13/13 acceptance scenarios + 22/22 live checks |
| 15 | Sarvam Mayura (11 Indian languages, 1000-char cap) | DONE | `mayura:v1` `/translate` live-verified (English↔Hindi) with real server-side `SARVAM_API_KEY`, labelled deterministic fallback when unconfigured |
| 16 | Sarvam Prism (structured tasks, validation, no AI authorization) | DONE | `/v2/systemone` (`sarvam-prism`) + typed choices/probabilities + confirmation gating live-verified, including the game-tutor advice guardrail (blocks stock recommendations) |
| 17 | ML analytics (K-means, OLS trend, limitations) | DONE | `spending-model-v2`, `backend/app/ml/model.py`, `MLModelCard.tsx`, `docs/SCORING.md`; sample-size thresholds and no-forecast honesty |
| 18 | 28 relational tables with FK/unique/index/migrations | DONE | 28 PRD tables + `ml_model_artifacts` + 6 `game_*` tables (35 app tables, 36 incl. `alembic_version`) across 6 Alembic revisions; `alembic upgrade head → downgrade base → upgrade head` verified |
| 19 | API structure | DONE | 94 `/api` operations + `/health`, documented in `docs/API.md` and `docs/API_CONTRACT.md`; 174/174 full-flow HTTP assertions + 13/13 game scenarios |
| 20 | UI/UX screens + brand palette + camera scanning | DONE | Brand palette, collapsible sidebar + mobile bottom nav, 16 screens incl. My QR / Scan & Pay (`html5-qrcode`) / Receive / History and rebuilt Invest & Learn |
| 21 | Security & error handling | DONE | Auth, user isolation, rate limits, Decimal validation, audit logs, QR expiry/revocation, trade idempotency, atomic guarded settlement, provider webhook HMAC guard, server-only Sarvam key |
| 22 | Automated tests (pytest + Vitest) | DONE | 38 backend + 28 frontend tests passing; QR walkthrough 29 assertions; full-flow smoke 174 assertions; live game 22 checks; 13 acceptance scenarios |
| 23 | Hackathon demo (A ₹5,000, B ₹2,000, ₹500 simulated payment, reset) | DONE | `POST /api/auth/demo-accounts`, `POST /api/demo/reset` (also clears `game_*` state), A/B quick login on AuthPage, `backend/scripts/demo_walkthrough.py` |
| 24 | Implementation order / verify after each phase | DONE | Backend/frontend smoke suites executed after each phase |
| 25 | Final delivery docs, migrations, env example, deployment config | PARTIAL | `README.md`, `docs/*`, `.env.example`, `docker-compose.yml` (Docker untested: Docker not installed here) |

## Explicitly not claimed
- Real-time market ticks, broker execution, or personalized investment advice (quotes are delayed/historical; game tutor is educational-only with a Prism guardrail).
- `docker compose up --build` (Docker unavailable; user asked to hold).
- Live UPI/provider settlement (disabled by design; `LIVE_PAYMENT_PROVIDER_ENABLED` false).
- Completed phone-only Termux setup (explicitly on hold; `docs/PHONE_SETUP.md` documents the steps).
