from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import log_action
from app.core.security import get_current_user
from app.database import get_db
from app.ml import model
from app.ml.engine import spending_clusters, spending_trend
from app.models.entities import User

router = APIRouter(prefix="/api/ml", tags=["machine-learning"])


@router.get("/spending-clusters")
def clusters(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return spending_clusters(db, current_user.id)


@router.get("/spending-trend")
def trend(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return spending_trend(db, current_user.id)


@router.get("/model")
def model_info(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Inspect the user's persisted model metadata — no raw pickles or cross-user data."""
    return model.model_metadata(db, current_user.id)


@router.post("/train")
def train(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Fit and persist a fresh per-user spending model from recorded expenses."""
    result = model.train_model(db, current_user.id)
    log_action(db, current_user.id, "ml_train", "ml_model_artifacts", current_user.id, {
        "status": result["status"], "sample_size": result["sample_size"],
    })
    return result


@router.delete("/model")
def delete_model(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Remove this user's trained model; analytics will re-train on next read if data suffices."""
    removed = model.delete_model(db, current_user.id)
    log_action(db, current_user.id, "ml_delete_model", "ml_model_artifacts", current_user.id, {"removed": removed})
    return {"ok": True, "removed": removed}
