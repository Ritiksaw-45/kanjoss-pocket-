"""Monthly reports and CSV/JSON exports of the authenticated user's own records."""

import calendar
import csv
import io
import json
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.base import q2
from app.financial.engine import (
    budget_out, get_budget, payment_summary, pocket_strength, savings_summary, spending_analytics,
)
from app.models.entities import Transaction, User


def month_bounds(month: str | None) -> tuple[date, date, str]:
    if month:
        try:
            year, mon = map(int, month.split("-"))
            assert 1 <= mon <= 12 and 1900 <= year <= 2100
        except (ValueError, AssertionError):
            month = date.today().strftime("%Y-%m")
    else:
        month = date.today().strftime("%Y-%m")
    year, mon = map(int, month.split("-"))
    return date(year, mon, 1), date(year, mon, calendar.monthrange(year, mon)[1]), month


def monthly_report(db: Session, user_id: int, month: str | None = None) -> dict[str, Any]:
    start, end, label = month_bounds(month)
    rows = db.execute(
        select(Transaction.type, func.sum(Transaction.amount))
        .where(Transaction.user_id == user_id, Transaction.date >= start, Transaction.date <= end)
        .group_by(Transaction.type)
    ).all()
    totals = {r[0]: q2(r[1]) for r in rows}
    income, expenses = totals.get("income", q2(0)), totals.get("expense", q2(0))
    budget = get_budget(db, user_id, min(end, date.today()))
    if budget is None or budget.period_start > end or budget.period_end < start:
        budget_data = budget_out(db, None)
    else:
        budget_data = budget_out(db, budget)
    analytics = spending_analytics(db, user_id)
    pay = payment_summary(db, user_id)
    ps = pocket_strength(db, user_id)
    goals = savings_summary(db, user_id)
    return {
        "month": label,
        "period_start": start,
        "period_end": end,
        "income": income,
        "expenses": expenses,
        "net": q2(income - expenses),
        "budget_limit": budget_data["limit"],
        "utilization_pct": budget_data["utilization_pct"],
        "category_breakdown": analytics["by_category"],
        "monthly_comparison": analytics["monthly"],
        "payment_summary": pay,
        "goal_progress": goals,
        "pocket_strength": ps["score"],
        "insights": ps["insights"],
    }


def export_transactions(db: Session, user: User, fmt: str = "csv") -> tuple[bytes, str, str]:
    rows = db.scalars(
        select(Transaction).where(Transaction.user_id == user.id).order_by(Transaction.date.desc(), Transaction.id.desc())
    ).all()
    data = [
        {
            "id": t.id, "date": t.date.isoformat(), "type": t.type, "category": t.category,
            "amount": str(t.amount), "description": t.description,
            "payment_method": t.payment_method, "notes": t.notes or "",
        }
        for t in rows
    ]
    if fmt == "json":
        return json.dumps({"user": user.email, "transactions": data}, indent=2).encode("utf-8"), "application/json", "kanjoos-transactions.json"
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=["id", "date", "type", "category", "amount", "description", "payment_method", "notes"])
    writer.writeheader()
    writer.writerows(data)
    return buf.getvalue().encode("utf-8"), "text/csv", "kanjoos-transactions.csv"
