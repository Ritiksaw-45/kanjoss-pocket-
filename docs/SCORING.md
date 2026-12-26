# Pocket Strength — Explainable Scoring

Pocket Strength is a **0–100 habit mirror** computed from data the student actually recorded. It is **not a credit score**, does not judge income level, and is never used to approve or deny anything. Every dimension returns a plain-language explanation, and `/api/pocket-strength/breakdown` includes the weight table and recent score history.

## Weights

| Dimension | Key | Weight | Inputs |
|---|---|---:|---|
| Budget management | `budget_management` | 25% | Current period budget utilization |
| Spending consistency | `spending_consistency` | 20% | Coefficient of variation of daily expenses in the current budget period |
| Savings progress | `savings_progress` | 20% | Average progress across savings goals |
| Payment preparedness | `payment_preparedness` | 20% | Wallet balance coverage of unpaid planned payments |
| Expense tracking consistency | `tracking_consistency` | 15% | Distinct days with recorded transactions in the last 30 days |

Grades: `Strong` ≥ 85, `Steady` ≥ 70, `Building` ≥ 50, `Getting started` < 50.
Final score = `round(sum(dimension_score * weight))`, clamped to `[0, 100]`.

## Exact formulas (`backend/app/financial/engine.py`)

All money values are quantized to 2 decimals using `Decimal` (`q2`).

1. **Budget management (25%)**
   - If no budget configured: `60` (neutral baseline) — *"No budget set yet — neutral baseline; missing data is not penalised."*
   - Otherwise `clamp(100 - max(utilization_pct - 60, 0), 20, 100)`, where `utilization_pct = spent / limit * 100`.

2. **Spending consistency (20%)**
   - Requires ≥ 5 distinct spending days in the current period; otherwise `60` (neutral baseline).
   - `cv = stddev(daily_expense_amounts) / mean(daily_expense_amounts)` (population standard deviation).
   - `clamp(100 - cv * 45, 30, 100)` — steadier day-to-day spending scores higher.

3. **Savings progress (20%)**
   - If no goals: `60` (neutral baseline).
   - Otherwise average of each goal's `clamp(current_saved / target_amount * 100, 0, 100)`.

4. **Payment preparedness (20%)**
   - If unpaid planned payments exist: `clamp(wallet_balance / unpaid_planned_payments * 100, 20, 100)`.
   - If none exist: `85` (*"No unpaid planned payments recorded; nothing currently reserved."*).

5. **Expense tracking consistency (15%)**
   - If zero transactions: `60` (neutral baseline).
   - Otherwise `clamp(distinct_transaction_days_in_last_30_days / 12 * 100, 20, 100)`.

## Missing data policy

Missing inputs receive a **neutral 60** baseline and an explicit explanation instead of being punished. This prevents a brand-new student from being scored as "bad" simply for having entered nothing yet.

## Remaining Money calculation (separate from Pocket Strength)

`GET /api/remaining-money` returns an ordered, auditable chain of `calculation_steps` in `Decimal`:

```
wallet_balance (starting_balance + income - expenses)
  − unpaid_planned_payments (reserved, not yet deducted from wallet)
  = available_after_commitments
days_left → daily_allowance = available_after_commitments / days_left
        → weekly_allowance = daily_allowance * 7
```

Only `POST /api/payments/{id}/mark-paid` deducts a planned payment from the wallet, and it creates at most one linked expense. `POST /api/remaining-money/what-if` and `POST /api/savings-goals/simulate` are strictly hypothetical and never write to the database.

## ML analytics (separate from Pocket Strength)

Personal spending model (`spending-model-v2`, `backend/app/ml/model.py`) is trained **per user** from that account's recorded expenses only, and persisted as JSON in `ml_model_artifacts` (no pickle deserialisation). It is auto-trained on first analytics read once 12 expenses exist, or explicitly via `POST /api/ml/train`; `GET /api/ml/model` reports status, metrics, and whether a SHA-256 training fingerprint is stale; `DELETE /api/ml/model` removes the artifact.

- Features: `log1p(amount)`, cyclical weekday (`sin`/`cos`), days since previous expense (capped at 60), `is_weekend`; `StandardScaler` z-score normalisation.
- `GET /api/ml/spending-clusters`: K-means with silhouette-based selection of `k` (2–5), reporting silhouette score, per-cluster count, average amount, and dominant *recorded* category. Requires at least 12 expense records (`minimum_required: 12`). Clusters are mathematical groupings of the user's own records, **not automatic category assignments** or verified essential/discretionary labels.
- `GET /api/ml/spending-trend`: ordinary least-squares best-fit line over daily spending with R², adjusted R², residual standard error, and slope direction; requires at least 7 spending days (`minimum_required: 7`). It is **not a forecast**.
- Supplementary category classifier: Multinomial Naive Bayes over unigram/bigram transaction descriptions with k-fold cross-validation accuracy (`requires_confirmation: true`, confidence threshold `0.72`). When Prism is unavailable, `POST /api/ai/prism/classify` with `kind: "expense_category"` uses this user-trained suggestion as a clearly labelled `source: "user_trained_classifier"` fallback while preserving the real API error and `keyword_hint`. Needs ≥8 described expenses across ≥2 categories with ≥2 samples each.
- Staleness: adding/editing/deleting an expense marks the persisted model `stale: true` (`needs_retraining: true`) without silently retraining; existing metrics stay visible for comparison until retrained.

Neither ML result feeds into Pocket Strength.
