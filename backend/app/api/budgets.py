from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import ensure_owner, log_action
from app.api.game_trading import _bump_expense_plan_version
from app.core.rate_limit import rate_limit
from app.core.security import get_current_user
from app.database import get_db
from app.financial.engine import budget_out, default_period_start, period_bounds, period_expenses
from app.models.entities import Budget, BudgetCategory, User
from app.schemas.models import BudgetCreate, BudgetOut, BudgetUpdate
from app.services.notifications import evaluate_alerts

router = APIRouter(prefix="/api", tags=["budgets"])


@router.get("/budgets")
def list_budgets(
    period_start: date | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    ref = period_start or date.today()
    active = db.scalar(
        select(Budget).where(
            Budget.user_id == uid, Budget.period_start <= ref, Budget.period_end >= ref
        ).order_by(Budget.period_start.desc())
    )
    rows = db.scalars(
        select(Budget).where(Budget.user_id == uid).order_by(Budget.period_start.desc())
    ).all()
    previous = rows[1] if active and len(rows) > 1 else None
    cur = budget_out(db, active)
    prev = budget_out(db, previous)
    change_pct = (
        round(float((cur["spent"] - prev["spent"]) / prev["spent"] * Decimal("100")), 2)
        if prev["spent"] > 0 else None
    )
    return {
        "budgets": [budget_out(db, b) for b in rows],
        "active": cur,
        "previous": prev,
        "comparison": {
            "current_spent": cur["spent"],
            "previous_spent": prev["spent"],
            "change_pct": change_pct,
        },
    }


@router.post("/budgets", response_model=BudgetOut, status_code=status.HTTP_201_CREATED, dependencies=[Depends(rate_limit())])
def create_budget(payload: BudgetCreate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    uid = current_user.id
    start = payload.period_start or default_period_start(payload.period, date.today())
    _, end = period_bounds(payload.period, start)
    existing = db.scalar(
        select(Budget).where(
            Budget.user_id == uid, Budget.period == payload.period, Budget.period_start == start
        )
    )
    if existing:
        raise HTTPException(status_code=409, detail="A budget already exists for this period. Edit it instead.")
    budget = Budget(
        user_id=uid, period=payload.period, period_start=start, period_end=end,
        total_limit=payload.total_limit,
    )
    budget.category_limits = [
        BudgetCategory(user_id=uid, category=cat, limit_amount=amt)
        for cat, amt in payload.category_limits.items()
    ]
    db.add(budget)
    db.commit()
    db.refresh(budget)
    log_action(db, uid, "create_budget", "budgets", budget.id)
    evaluate_alerts(db, uid)
    _bump_expense_plan_version(db, uid)
    return BudgetOut.model_validate(budget_out(db, budget))


@router.patch("/budgets/{budget_id}", response_model=BudgetOut)
def update_budget(budget_id: int, payload: BudgetUpdate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    budget = db.get(Budget, budget_id)
    ensure_owner(budget, current_user.id)
    if payload.total_limit is not None:
        budget.total_limit = payload.total_limit
    if payload.category_limits is not None:
        db.query(BudgetCategory).filter(BudgetCategory.budget_id == budget.id).delete(synchronize_session=False)
        budget.category_limits = [
            BudgetCategory(user_id=current_user.id, category=cat, limit_amount=amt)
            for cat, amt in payload.category_limits.items()
        ]
    db.commit()
    db.refresh(budget)
    log_action(db, current_user.id, "update_budget", "budgets", budget.id)
    evaluate_alerts(db, current_user.id)
    _bump_expense_plan_version(db, current_user.id)
    return BudgetOut.model_validate(budget_out(db, budget))
