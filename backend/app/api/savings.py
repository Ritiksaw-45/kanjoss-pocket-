from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import ensure_owner, log_action
from app.core.rate_limit import rate_limit
from app.core.security import get_current_user
from app.database import get_db
from app.financial.engine import q2, savings_summary
from app.models.entities import GoalContribution, SavingsGoal, User
from app.schemas.models import ContributionCreate, GoalCreate, GoalSimulateRequest, GoalUpdate
from app.services.notifications import add_notification

router = APIRouter(prefix="/api/savings-goals", tags=["savings"])


def _goal_out(goal: SavingsGoal) -> dict:
    target, saved = q2(goal.target_amount), q2(goal.current_saved)
    return {
        "id": goal.id, "name": goal.name, "target_amount": target, "current_saved": saved,
        "target_date": goal.target_date, "description": goal.description,
        "progress_pct": round(min(float(saved / target * Decimal("100")), 100.0), 1) if target > 0 else 0.0,
        "remaining_amount": q2(max(target - saved, Decimal("0.00"))),
        "created_at": goal.created_at,
    }


@router.get("")
def list_goals(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return savings_summary(db, current_user.id)


@router.post("", status_code=status.HTTP_201_CREATED, dependencies=[Depends(rate_limit())])
def create_goal(payload: GoalCreate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    goal = SavingsGoal(
        user_id=current_user.id, name=payload.name.strip(), target_amount=payload.target_amount,
        current_saved=payload.current_saved, target_date=payload.target_date, description=payload.description,
    )
    db.add(goal)
    db.commit()
    db.refresh(goal)
    if payload.current_saved > 0:
        db.add(GoalContribution(user_id=current_user.id, goal_id=goal.id, amount=payload.current_saved, note="Initial saved amount"))
        db.commit()
    log_action(db, current_user.id, "create_goal", "savings_goals", goal.id)
    return _goal_out(goal)


@router.patch("/{goal_id}")
def update_goal(goal_id: int, payload: GoalUpdate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    goal = db.get(SavingsGoal, goal_id)
    ensure_owner(goal, current_user.id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(goal, field, value.strip() if isinstance(value, str) else value)
    db.commit()
    db.refresh(goal)
    log_action(db, current_user.id, "update_goal", "savings_goals", goal.id)
    return _goal_out(goal)


@router.post("/{goal_id}/contributions")
def contribute(goal_id: int, payload: ContributionCreate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    goal = db.get(SavingsGoal, goal_id)
    ensure_owner(goal, current_user.id)
    contribution = GoalContribution(user_id=current_user.id, goal_id=goal.id, amount=payload.amount, note=payload.note)
    goal.current_saved = q2(goal.current_saved + payload.amount)
    db.add(contribution)
    db.commit()
    db.refresh(contribution)
    db.refresh(goal)
    log_action(db, current_user.id, "goal_contribution", "goal_contributions", contribution.id)
    add_notification(
        db, current_user.id, f"Savings progress: {goal.name}",
        f"Recorded ₹{payload.amount}. Goal is now {_goal_out(goal)['progress_pct']}% complete. "
        "Note: no money is automatically moved between accounts.",
        "savings",
    )
    return {"goal": _goal_out(goal), "contribution": {
        "id": contribution.id, "amount": contribution.amount, "note": contribution.note, "created_at": contribution.created_at,
    }}


@router.get("/{goal_id}/history")
def contribution_history(goal_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    goal = db.get(SavingsGoal, goal_id)
    ensure_owner(goal, current_user.id)
    rows = db.scalars(
        select(GoalContribution).where(GoalContribution.goal_id == goal_id, GoalContribution.user_id == current_user.id)
        .order_by(GoalContribution.created_at.desc())
    ).all()
    return {"items": [{"id": r.id, "amount": r.amount, "note": r.note, "created_at": r.created_at} for r in rows]}


@router.post("/simulate")
def simulate_goal(payload: GoalSimulateRequest, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Hypothetical contribution projection — no database writes, no money movement."""
    target, saved = payload.target_amount, payload.current_saved
    if payload.goal_id is not None:
        goal = db.get(SavingsGoal, payload.goal_id)
        ensure_owner(goal, current_user.id)
        target, saved = q2(goal.target_amount), q2(goal.current_saved)
    projected = q2(saved + payload.monthly_contribution * Decimal(payload.months))
    progress = min(float(projected / target * Decimal("100")), 100.0) if target > 0 else 0.0
    remaining = q2(max(target - saved, Decimal("0.00")))
    months_to_target = (
        int((remaining / payload.monthly_contribution).to_integral_value(rounding="ROUND_CEILING"))
        if payload.monthly_contribution > 0 and remaining > 0 else 0
    )
    return {
        "is_hypothetical": True, "target_amount": target, "current_saved": saved,
        "monthly_contribution": payload.monthly_contribution, "months": payload.months,
        "projected_amount": projected, "progress_pct": round(progress, 1),
        "months_to_target": months_to_target,
        "note": "Hypothetical projection only; recording a contribution does not move real money.",
    }
