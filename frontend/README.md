# KANJOOS POCKET AI — Frontend

React 18 + TypeScript + Vite 5 + Tailwind CSS 3 frontend for KANJOOS POCKET AI ("Your Money. Your Decisions. Your Future.").

## Run locally

```bash
cd frontend
npm install
cp .env.example .env   # optional: set VITE_API_BASE_URL only if the API is on a different allowed origin
npm run dev            # http://localhost:5173
```

Build and test:

```bash
npm run build
npm test -- --run
```

The backend must be running (default `http://localhost:8000`). All data comes from the REST API defined in `docs/API_CONTRACT.md`; no fake data is hardcoded for real accounts. Use **Explore fictional demo account** on the login page to try the fictional sample student account.

## Structure

- `src/services/api.ts` — typed fetch client for every contract endpoint, Bearer token from `localStorage`, 401 session handling.
- `src/types/index.ts` — contract response/request interfaces (decimal string amounts).
- `src/utils/money.ts` — BigInt decimal-safe money arithmetic, Indian Rupee formatting, percent and date helpers.
- `src/contexts/` — Auth, Language (11 Mayura languages), Toast.
- `src/components/` — reusable UI primitives, chart wrappers, header widgets and app layout.
- `src/pages/` — Auth, Dashboard, E-Wallet, Transactions, Payment Planner, Pocket Strength, Remaining Money, Savings Goals, Invest & Learn, Mayura Assistant, Reports, Settings.

Virtual portfolio, simulations, games and historical market charts are explicitly educational and never move real money.
