"""Decimal-safe financial calculations and explainable Pocket Strength scoring.

Every number returned here is derived only from persisted database records.
Missing information receives a neutral baseline and is never treated as bad behaviour.
"""

import calendar
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.database.base import q2
from app.models.entities import (
    Budget,
    BudgetCategory,
    PlannedPayment,
    PocketStrengthHistory,
    SavingsGoal,
    Transaction,
    UserPreference,
    WalletAccount,
)

ZERO = Decimal("0.00")
WEIGHTS = {
    "budget_management": 0.25,
    "spending_consistency": 0.20,
    "savings_progress": 0.20,
    "payment_preparedness": 0.20,
    "tracking_consistency": 0.15,
}
DIMENSION_LABELS = {
    "budget_management": "Budget management",
    "spending_consistency": "Spending consistency",
    "savings_progress": "Savings progress",
    "payment_preparedness": "Payment preparedness",
    "tracking_consistency": "Expense tracking consistency",
}
NEUTRAL_SCORE = 60.0


def clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, value))


def pct(numerator: Decimal, denominator: Decimal) -> float:
    if denominator <= ZERO:
        return 0.0
    return float((numerator / denominator * Decimal("100")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def period_bounds(period: str, start: date) -> tuple[date, date]:
    if period == "weekly":
        return start, start + timedelta(days=6)
    last_day = calendar.monthrange(start.year, start.month)[1]
    return start.replace(day=1), start.replace(day=last_day)


def default_period_start(period: str, today: date) -> date:
    return today.replace(day=1) if period == "monthly" else today - timedelta(days=today.weekday())


def get_preferences(db: Session, user_id: int) -> UserPreference:
    prefs = db.scalar(select(UserPreference).where(UserPreference.user_id == user_id))
    if prefs is None:
        prefs = UserPreference(user_id=user_id, starting_balance=ZERO, language="en-IN")
        db.add(prefs)
        db.flush()
    return prefs


def get_wallet_account(db: Session, user_id: int) -> WalletAccount:
    """Return the user's tracked wallet account, initialized from preferences on first use."""
    account = db.scalar(select(WalletAccount).where(WalletAccount.user_id == user_id))
    if account is None:
        account = WalletAccount(
            user_id=user_id,
            account_kind="tracked",
            opening_balance=q2(get_preferences(db, user_id).starting_balance),
            currency="INR",
        )
        db.add(account)
        db.flush()
    return account


def wallet_summary(db: Session, user_id: int) -> dict[str, Any]:
    rows = db.execute(
        select(Transaction.type, func.sum(Transaction.amount))
        .where(Transaction.user_id == user_id)
        .group_by(Transaction.type)
    ).all()
    totals = {r[0]: q2(r[1]) for r in rows}
    income = totals.get("income", ZERO)
    expenses = totals.get("expense", ZERO)
    starting = q2(get_wallet_account(db, user_id).opening_balance)
    count = db.scalar(select(func.count(Transaction.id)).where(Transaction.user_id == user_id)) or 0
    return {
        "starting_balance": starting,
        "total_income": income,
        "total_expenses": expenses,
        "balance": q2(starting + income - expenses),
        "transaction_count": int(count),
        "currency": "INR",
    }


def period_expenses(
    db: Session, user_id: int, start: date, end: date, category: str | None = None
) -> Decimal:
    stmt = select(func.sum(Transaction.amount)).where(
        Transaction.user_id == user_id,
        Transaction.type == "expense",
        Transaction.date >= start,
        Transaction.date <= end,
    )
    if category:
        stmt = stmt.where(Transaction.category == category)
    return q2(db.scalar(stmt))


def get_budget(db: Session, user_id: int, for_date: date | None = None) -> Budget | None:
    ref = for_date or date.today()
    stmt = (
        select(Budget)
        .where(Budget.user_id == user_id, Budget.period_start <= ref, Budget.period_end >= ref)
        .order_by(Budget.period_start.desc())
    )
    return db.scalar(stmt)


def budget_out(db: Session, budget: Budget | None) -> dict[str, Any]:
    if budget is None:
        return {
            "id": None,
            "period": "monthly",
            "period_start": default_period_start("monthly", date.today()),
            "period_end": date.today().replace(day=calendar.monthrange(date.today().year, date.today().month)[1]),
            "limit": ZERO,
            "spent": ZERO,
            "remaining": ZERO,
            "utilization_pct": 0.0,
            "configured": False,
            "by_category": [],
        }
    spent = period_expenses(db, budget.user_id, budget.period_start, budget.period_end)
    limit = q2(budget.total_limit)
    remaining = q2(limit - spent)
    cat_rows = []
    for bc in budget.category_limits:
        cat_spent = period_expenses(db, budget.user_id, budget.period_start, budget.period_end, bc.category)
        cat_limit = q2(bc.limit_amount)
        cat_rows.append(
            {
                "category": bc.category,
                "limit": cat_limit,
                "spent": cat_spent,
                "remaining": q2(cat_limit - cat_spent),
            }
        )
    return {
        "id": budget.id,
        "period": budget.period,
        "period_start": budget.period_start,
        "period_end": budget.period_end,
        "limit": limit,
        "spent": spent,
        "remaining": remaining,
        "utilization_pct": pct(spent, limit),
        "configured": True,
        "by_category": cat_rows,
    }


def payment_summary(db: Session, user_id: int, today: date | None = None) -> dict[str, Any]:
    ref = today or date.today()
    payments = db.scalars(select(PlannedPayment).where(PlannedPayment.user_id == user_id)).all()
    unpaid = [p for p in payments if p.status == "planned"]
    paid = [p for p in payments if p.status == "paid"]
    soon = [p for p in unpaid if p.due_date <= ref + timedelta(days=7)]
    return {
        "unpaid_total": q2(sum((p.amount for p in unpaid), ZERO)),
        "paid_total": q2(sum((p.amount for p in paid), ZERO)),
        "due_soon_total": q2(sum((p.amount for p in soon), ZERO)),
        "count_unpaid": len(unpaid),
        "count_paid": len(paid),
        "committed_reserve": q2(sum((p.amount for p in unpaid), ZERO)),
        "due_soon": [{"id": p.id, "title": p.title, "amount": p.amount, "due_date": p.due_date} for p in soon],
    }


def remaining_money(
    db: Session, user_id: int, today: date | None = None, days: int | None = None
) -> dict[str, Any]:
    """Transparent remaining-money calculation.

    Wallet balance and budget remaining are deliberately separate values.
    Reserved payments are subtracted only from the *wallet* availability figure,
    never double-counted against an already-recorded paid expense.
    """
    ref = today or date.today()
    wallet = wallet_summary(db, user_id)
    budget = budget_out(db, get_budget(db, user_id, ref))
    pay = payment_summary(db, user_id, ref)

    days_left = days if days is not None else max((budget["period_end"] - ref).days + 1, 1) if budget["configured"] else 30
    days_left = max(int(days_left), 1)

    balance = wallet["balance"]
    unpaid = pay["unpaid_total"]
    available_after = q2(balance - unpaid)
    daily = q2(max(available_after, ZERO) / Decimal(days_left))
    weekly = q2(daily * Decimal("7"))

    warnings: list[str] = []
    if unpaid > ZERO and unpaid > balance:
        warnings.append(f"Unpaid planned payments ({unpaid}) exceed your tracked wallet balance ({balance}).")
    if pay["due_soon"]:
        warnings.append(f"{len(pay['due_soon'])} payment(s) are due within 7 days totalling {pay['due_soon_total']}.")
    if budget["configured"] and budget["utilization_pct"] >= 85:
        warnings.append(f"Your budget is {budget['utilization_pct']}% used; review discretionary spending.")
    if not budget["configured"]:
        warnings.append("No budget is set for this period. Set a budget for more accurate planning.")

    steps = [
        {"label": "Tracked wallet balance (starting + income − expenses)", "value": balance},
        {"label": "Unpaid planned payments (reserved)", "value": unpaid},
        {"label": "Available after planned commitments", "value": available_after},
        {
            "label": "Remaining monthly/period budget (budget limit − recorded expenses)",
            "value": budget["remaining"] if budget["configured"] else ZERO,
        },
        {"label": "Planning days remaining", "value": Decimal(days_left)},
        {"label": "Illustrative daily allowance (available ÷ days)", "value": daily},
    ]
    return {
        "wallet_balance": balance,
        "unpaid_planned_payments": unpaid,
        "reserved_for_payments": unpaid,
        "remaining_budget": budget["remaining"] if budget["configured"] else ZERO,
        "budget_configured": budget["configured"],
        "available_after_commitments": available_after,
        "days_left": days_left,
        "daily_allowance": daily,
        "weekly_allowance": weekly,
        "warnings": warnings,
        "calculation_steps": steps,
    }


def what_if(db: Session, user_id: int, amount: Decimal, category: str, today: date | None = None) -> dict[str, Any]:
    base = remaining_money(db, user_id, today)
    hypothetical = q2(amount)
    new_balance = q2(base["wallet_balance"] - hypothetical)
    new_remaining_budget = q2(base["remaining_budget"] - hypothetical) if base["budget_configured"] else ZERO
    new_available = q2(base["available_after_commitments"] - hypothetical)
    new_daily = q2(max(new_available, ZERO) / Decimal(base["days_left"]))
    return {
        "is_hypothetical": True,
        "hypothetical_expense": hypothetical,
        "category": category,
        "baseline": base,
        "scenario": {
            "wallet_balance": new_balance,
            "remaining_budget": new_remaining_budget,
            "available_after_commitments": new_available,
            "daily_allowance": new_daily,
        },
        "difference": {
            "wallet_balance_delta": q2(-hypothetical),
            "budget_remaining_delta": q2(-hypothetical) if base["budget_configured"] else ZERO,
            "daily_allowance_delta": q2(new_daily - base["daily_allowance"]),
        },
    }


def spending_analytics(db: Session, user_id: int, today: date | None = None) -> dict[str, Any]:
    ref = today or date.today()
    rows = db.execute(
        select(Transaction.category, func.sum(Transaction.amount))
        .where(Transaction.user_id == user_id, Transaction.type == "expense")
        .group_by(Transaction.category)
        .order_by(func.sum(Transaction.amount).desc())
    ).all()
    total = q2(sum((q2(r[1]) for r in rows), ZERO))
    by_cat = [{"category": r[0], "amount": q2(r[1]), "pct": pct(q2(r[1]), total)} for r in rows]

    month_expr = (
        func.strftime("%Y-%m", Transaction.date)
        if db.bind.dialect.name == "sqlite"
        else func.to_char(Transaction.date, "YYYY-MM")
    )
    monthly_rows = db.execute(
        select(
            month_expr,
            func.sum(case((Transaction.type == "income", Transaction.amount), else_=ZERO)),
            func.sum(case((Transaction.type == "expense", Transaction.amount), else_=ZERO)),
        )
        .where(Transaction.user_id == user_id)
        .group_by(month_expr)
        .order_by(month_expr)
        .limit(6)
    ).all()
    monthly = [
        {"month": str(r[0]), "income": q2(r[1]), "expenses": q2(r[2])}
        for r in monthly_rows
    ]
    count = db.scalar(select(func.count(Transaction.id)).where(Transaction.user_id == user_id)) or 0
    return {"by_category": by_cat, "monthly": monthly, "transaction_count": int(count), "total_expenses": total}


def savings_summary(db: Session, user_id: int) -> dict[str, Any]:
    goals = db.scalars(select(SavingsGoal).where(SavingsGoal.user_id == user_id).order_by(SavingsGoal.id)).all()
    items = []
    for g in goals:
        target = q2(g.target_amount)
        saved = q2(g.current_saved)
        items.append(
            {
                "id": g.id,
                "name": g.name,
                "target_amount": target,
                "current_saved": saved,
                "target_date": g.target_date,
                "description": g.description,
                "progress_pct": clamp(pct(saved, target), 0.0, 100.0) if target > ZERO else 0.0,
                "remaining_amount": q2(max(target - saved, ZERO)),
                "created_at": g.created_at,
            }
        )
    return {
        "items": items,
        "total_target": q2(sum((q2(g.target_amount) for g in goals), ZERO)),
        "total_saved": q2(sum((q2(g.current_saved) for g in goals), ZERO)),
    }


def grade_for(score: int) -> str:
    if score >= 85:
        return "Strong"
    if score >= 70:
        return "Steady"
    if score >= 50:
        return "Building"
    return "Getting started"


def pocket_strength(db: Session, user_id: int, today: date | None = None) -> dict[str, Any]:
    """Explainable 0-100 score. NOT a credit score.

    Weights: budget management 25%, spending consistency 20%, savings progress 20%,
    payment preparedness 20%, expense tracking consistency 15%.
    Missing inputs get a neutral 60 baseline and an explicit explanation.
    """
    ref = today or date.today()
    wallet = wallet_summary(db, user_id)
    budget = budget_out(db, get_budget(db, user_id, ref))
    pay = payment_summary(db, user_id, ref)
    rem = remaining_money(db, user_id, ref)
    goals = savings_summary(db, user_id)["items"]
    analytics = spending_analytics(db, user_id, ref)
    dimensions: list[dict[str, Any]] = []

    # 1. Budget management (25%)
    if budget["configured"]:
        util = budget["utilization_pct"]
        score = clamp(100.0 - max(util - 60.0, 0.0), 20.0, 100.0)
        explanation = (
            f"Recorded expenses used {util}% of your {budget['limit']} {budget['period']} budget; "
            f"{budget['remaining']} remains."
        )
    else:
        score, explanation = NEUTRAL_SCORE, "No budget set yet — neutral baseline; missing data is not penalised."
    dimensions.append(_dim("budget_management", score, explanation))

    # 2. Spending consistency (20%) — coefficient of variation across spending days in current period
    start = budget["period_start"] if budget["configured"] else ref.replace(day=1)
    daily_rows = db.execute(
        select(Transaction.date, func.sum(Transaction.amount))
        .where(
            Transaction.user_id == user_id,
            Transaction.type == "expense",
            Transaction.date >= start,
            Transaction.date <= ref,
        )
        .group_by(Transaction.date)
    ).all()
    amounts = [q2(r[1]) for r in daily_rows]
    if len(amounts) >= 5:
        mean = sum(amounts, ZERO) / Decimal(len(amounts))
        variance = sum(((a - mean) ** 2 for a in amounts), ZERO) / Decimal(len(amounts))
        cv = float((variance.sqrt() / mean)) if mean > ZERO else 0.0
        score = clamp(100.0 - cv * 45.0, 30.0, 100.0)
        explanation = (
            f"Across {len(amounts)} spending days this period, day-to-day variation is "
            f"{round(cv * 100)}% (average {q2(mean)}/day)."
        )
    else:
        score, explanation = NEUTRAL_SCORE, (
            f"Only {len(amounts)} spending day(s) recorded in this period; at least 5 are needed "
            "to assess consistency. Neutral baseline applied."
        )
    dimensions.append(_dim("spending_consistency", score, explanation))

    # 3. Savings progress (20%)
    if goals:
        avg_progress = sum(g["progress_pct"] for g in goals) / len(goals)
        score = clamp(avg_progress, 0.0, 100.0)
        explanation = (
            f"Average progress across {len(goals)} savings goal(s) is {round(avg_progress)}% "
            f"({savings_summary(db, user_id)['total_saved']} saved toward "
            f"{savings_summary(db, user_id)['total_target']})."
        )
    else:
        score, explanation = NEUTRAL_SCORE, "No savings goals set yet — neutral baseline; missing data is not penalised."
    dimensions.append(_dim("savings_progress", score, explanation))

    # 4. Payment preparedness (20%)
    if pay["unpaid_total"] > ZERO:
        coverage = float(wallet["balance"] / pay["unpaid_total"])
        score = clamp(coverage * 100.0, 20.0, 100.0)
        explanation = (
            f"Tracked wallet balance ({wallet['balance']}) covers {round(coverage * 100)}% of "
            f"{pay['unpaid_total']} in unpaid planned payments."
        )
    else:
        score, explanation = 85.0, "No unpaid planned payments recorded; nothing currently reserved."
    dimensions.append(_dim("payment_preparedness", score, explanation))

    # 5. Expense tracking consistency (15%)
    recent_rows = db.execute(
        select(func.count(func.distinct(Transaction.date))).where(
            Transaction.user_id == user_id,
            Transaction.date >= ref - timedelta(days=29),
            Transaction.date <= ref,
        )
    ).scalar()
    days_tracked = int(recent_rows or 0)
    if wallet["transaction_count"] == 0:
        score, explanation = NEUTRAL_SCORE, "No transactions recorded yet — neutral baseline."
    else:
        score = clamp(days_tracked / 12.0 * 100.0, 20.0, 100.0)
        explanation = f"Recorded activity on {days_tracked} distinct day(s) in the last 30 days."
    dimensions.append(_dim("tracking_consistency", score, explanation))

    final = int(round(sum(d["score"] * d["weight"] for d in dimensions)))
    final = max(0, min(100, final))
    grade = grade_for(final)

    insights = [
        (
            f"Your recorded expenses have used {budget['utilization_pct']}% of your "
            f"{budget['period']} budget ({budget['spent']} of {budget['limit']})."
            if budget["configured"]
            else "Set a monthly or weekly budget to see how your recorded spending compares with your plan."
        ),
        (
            f"You have {pay['count_unpaid']} unpaid planned payment(s) totalling {pay['unpaid_total']} "
            "that should be included in your remaining-month plan."
            if pay["count_unpaid"]
            else "No upcoming planned payments are pending right now."
        ),
        (
            f"After reserving for planned payments, {rem['available_after_commitments']} remains across "
            f"{rem['days_left']} day(s) — an illustrative {rem['daily_allowance']}/day."
        ),
    ]
    top_category = analytics["by_category"][0] if analytics["by_category"] else None
    if top_category:
        insights.append(
            f"Most recorded spending is in {top_category['category']} "
            f"({top_category['amount']}, {top_category['pct']}% of expenses)."
        )
    insights.append("This score describes recorded habits only. It is not a credit score and does not judge income level.")

    avg_daily = q2(analytics["total_expenses"] / Decimal(max((ref - start).days + 1, 1)))
    return {
        "score": final,
        "grade": grade,
        "dimensions": dimensions,
        "insights": insights,
        "updated_at": ref.isoformat(),
        "weights_documented": {k: f"{int(v * 100)}%" for k, v in WEIGHTS.items()},
        "metrics": {
            "budget_utilization": budget["utilization_pct"],
            "remaining_balance": wallet["balance"],
            "upcoming_commitments": pay["unpaid_total"],
            "average_daily_expenditure": avg_daily,
            "savings_progress": round(
                sum(g["progress_pct"] for g in goals) / len(goals), 1
            ) if goals else None,
            "spending_trend": "insufficient_data",
            "category_spending": analytics["by_category"],
        },
    }


def _dim(key: str, score: float, explanation: str) -> dict[str, Any]:
    return {
        "key": key,
        "label": DIMENSION_LABELS[key],
        "score": int(round(clamp(score, 0.0, 100.0))),
        "weight": WEIGHTS[key],
        "explanation": explanation,
    }


def record_pocket_history(db: Session, user_id: int, result: dict[str, Any], on_date: date | None = None) -> None:
    day = on_date or date.today()
    existing = db.scalar(
        select(PocketStrengthHistory).where(
            PocketStrengthHistory.user_id == user_id, PocketStrengthHistory.recorded_at == day
        )
    )
    payload = str(result["dimensions"])
    if existing:
        existing.score = result["score"]
        existing.grade = result["grade"]
        existing.breakdown_json = payload
    else:
        db.add(
            PocketStrengthHistory(
                user_id=user_id, score=result["score"], grade=result["grade"],
                breakdown_json=payload, recorded_at=day,
            )
        )
    db.commit()
