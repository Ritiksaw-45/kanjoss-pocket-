from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.database import get_db
from app.financial.engine import pocket_strength, record_pocket_history
from app.models.entities import PocketStrengthHistory, User

router = APIRouter(prefix="/api/pocket-strength", tags=["pocket-strength"])


@router.get("")
def get_pocket_strength(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    result = pocket_strength(db, current_user.id)
    record_pocket_history(db, current_user.id, result)
    return result


@router.get("/breakdown")
def get_breakdown(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    result = pocket_strength(db, current_user.id)
    record_pocket_history(db, current_user.id, result)
    history = db.scalars(
        select(PocketStrengthHistory)
        .where(PocketStrengthHistory.user_id == current_user.id)
        .order_by(PocketStrengthHistory.recorded_at.asc())
        .limit(90)
    ).all()
    return {
        **result,
        "weights_documented": result["weights_documented"],
        "disclaimer": (
            "Pocket Strength is an explainable score of recorded habits, not a credit score. "
            "Missing information is given a neutral baseline (60/100 per dimension) and is never "
            "treated as bad financial behaviour. Low income is never penalised."
        ),
        "history": [
            {"date": h.recorded_at, "score": h.score, "grade": h.grade} for h in history
        ],
    }
