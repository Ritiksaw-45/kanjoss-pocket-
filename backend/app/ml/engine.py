"""Public ML analytics entrypoints backed by the persisted per-user spending model.

See app/ml/model.py for training, feature engineering, persistence and honesty rules.
Clusters are mathematical groupings of recorded transaction features, NOT verified
financial categories. Trends describe historical data only and are NOT predictions.
"""

from typing import Any

from sqlalchemy.orm import Session

from app.ml import model


def spending_clusters(db: Session, user_id: int) -> dict[str, Any]:
    return model.clusters_from_model(db, user_id)


def spending_trend(db: Session, user_id: int) -> dict[str, Any]:
    return model.trend_from_model(db, user_id)
