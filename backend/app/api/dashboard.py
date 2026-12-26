from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.rate_limit import rate_limit
from app.core.security import get_current_user
from app.database import get_db
from app.financial.engine import (
    budget_out, get_budget, pocket_strength, record_pocket_history, remaining_money,
    savings_summary, spending_analytics, wallet_summary, what_if,
)
from app.ml.engine import spending_clusters, spending_trend
from app.models.entities import (
    LearningProgress, QuizAttempt, Transaction, User, VirtualPortfolio,
)
from app.schemas.models import WhatIfRequest
from app.services.content import LESSONS
from app.services.market_data import get_market_summary_fast
from app.services.notifications import evaluate_alerts, notifications_out

router = APIRouter(prefix="/api", tags=["dashboard"])


def _learning_summary(db: Session, user_id: int) -> dict[str, Any]:
    portfolio = db.scalar(select(VirtualPortfolio).where(VirtualPortfolio.user_id == user_id))
    completed = db.scalar(
        select(func.count(LearningProgress.id)).where(
            LearningProgress.user_id == user_id, LearningProgress.item_type == "lesson", LearningProgress.completed.is_(True)
        )
    ) or 0
    quiz_rows = db.execute(
        select(QuizAttempt.correct).where(QuizAttempt.user_id == user_id)
    ).all()
    quiz_average = round(sum(1 for r in quiz_rows if r[0]) / len(quiz_rows) * 100, 1) if quiz_rows else 0.0
    total = len(LESSONS)
    return {
        "virtual_balance": str(portfolio.cash) if portfolio else "10000.00",
        "learning_progress_pct": round(completed / total * 100, 1) if total else 0.0,
        "completed_lessons": int(completed),
        "total_lessons": total,
        "quiz_average": quiz_average,
        "market_sample": get_market_summary_fast(),
    }


def _recent_transactions(db: Session, user_id: int) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(Transaction).where(Transaction.user_id == user_id)
        .order_by(Transaction.date.desc(), Transaction.id.desc()).limit(5)
    ).all()
    return [
        {
            "id": t.id, "amount": str(t.amount), "type": t.type, "category": t.category,
            "date": t.date, "description": t.description, "payment_method": t.payment_method,
            "notes": t.notes, "created_at": t.created_at, "updated_at": t.updated_at,
        }
        for t in rows
    ]


@router.get("/dashboard")
def dashboard(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    uid = current_user.id
    evaluate_alerts(db, uid)
    wallet = wallet_summary(db, uid)
    wallet["recent_transactions"] = _recent_transactions(db, uid)
    ps = pocket_strength(db, uid)
    record_pocket_history(db, uid, ps)
    return {
        "wallet": wallet,
        "budget": budget_out(db, get_budget(db, uid)),
        "remaining_money": remaining_money(db, uid),
        "pocket_strength": ps,
        "spending_analytics": spending_analytics(db, uid),
        "invest_learn": _learning_summary(db, uid),
        "notifications": notifications_out(db, uid),
        "is_demo": current_user.is_demo,
    }


@router.get("/dashboard/analytics")
def dashboard_analytics(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    uid = current_user.id
    return {
        "spending_analytics": spending_analytics(db, uid),
        "monthly_comparison": spending_analytics(db, uid)["monthly"],
        "pocket_strength": pocket_strength(db, uid),
        "clusters": spending_clusters(db, uid),
        "trend": spending_trend(db, uid),
        "savings_progress": savings_summary(db, uid),
    }


@router.get("/remaining-money")
def get_remaining_money(
    days: int | None = Query(default=None, ge=1, le=365),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return remaining_money(db, current_user.id, days=days)


@router.post("/remaining-money/what-if")
def remaining_money_what_if(
    payload: WhatIfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Hypothetical simulation — never writes a transaction."""
    return what_if(db, current_user.id, payload.hypothetical_expense, payload.category)
