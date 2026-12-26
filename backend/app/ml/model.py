"""Per-user trained, JSON-persisted spending model (scikit-learn, no pickle).

What the model learns from the student's own recorded expenses:
  1. K-means clusters over engineered amount/timing features (StandardScaler + silhouette k selection).
  2. Ordinary least-squares best-fit trend over daily spending (slope, R², residual std error).
  3. Multinomial Naive Bayes category suggestion from transaction descriptions (supplementary to Prism).

Honesty rules:
  - Every user has an isolated artifact; no cross-user training or leakage.
  - Training data changes are detected with a SHA-256 fingerprint and reported as `stale`.
  - Clusters are mathematical patterns, not verified financial categories.
  - The trend is descriptive only — never a forecast.
  - Category suggestions are supplementary and always require user confirmation.
"""

import hashlib
import json
import math
import re
from collections import Counter
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

import numpy as np
from sklearn.cluster import KMeans
from sklearn.feature_extraction.text import CountVectorizer
from sklearn.linear_model import LinearRegression
from sklearn.metrics import r2_score, silhouette_score
from sklearn.model_selection import StratifiedKFold, cross_val_score
from sklearn.naive_bayes import MultinomialNB
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.base import q2
from app.models.entities import MLModelArtifact, Transaction

MODEL_VERSION = "spending-model-v2"
MIN_EXPENSES = 12
MIN_TREND_DAYS = 7
MIN_CATEGORY_SAMPLES = 8
CONFIDENCE_THRESHOLD = 0.72
FEATURES_USED = ["log_amount", "day_of_week_sin", "day_of_week_cos", "gap_days", "is_weekend"]
_TOKEN_RE = re.compile(r"(?u)\b\w\w+\b")

LIMITATIONS = (
    "This model learns only from this account's recorded expenses. These are mathematical "
    "clusters of amount, weekday and spacing, NOT automatically meaningful financial "
    "categories like 'essential' or 'discretionary'. The trend describes past records and "
    "is NOT a forecast. Category suggestions are supplementary and always require user "
    "confirmation."
)


def _expense_rows(db: Session, user_id: int) -> list[tuple[int, date, Decimal, str, str]]:
    return db.execute(
        select(Transaction.id, Transaction.date, Transaction.amount, Transaction.category, Transaction.description)
        .where(Transaction.user_id == user_id, Transaction.type == "expense")
        .order_by(Transaction.date, Transaction.id)
    ).all()


def _daily_rows(db: Session, user_id: int) -> list[tuple[date, Decimal]]:
    return db.execute(
        select(Transaction.date, func.sum(Transaction.amount))
        .where(Transaction.user_id == user_id, Transaction.type == "expense")
        .group_by(Transaction.date)
        .order_by(Transaction.date)
    ).all()


def _training_hash(rows: list[tuple[int, date, Decimal, str, str]]) -> str:
    canonical = [
        [r[0], r[1].isoformat(), f"{q2(r[2]):.2f}", r[3], r[4]]
        for r in rows
    ]
    return hashlib.sha256(json.dumps(canonical, separators=(",", ":"), ensure_ascii=False).encode("utf-8")).hexdigest()


def _feature_matrix(rows: list[tuple[int, date, Decimal, str, str]]) -> np.ndarray:
    dates = [r[1] for r in rows]
    amounts = [float(q2(r[2])) for r in rows]
    feats = []
    for i, (d, amt) in enumerate(zip(dates, amounts)):
        gap = (dates[i] - dates[i - 1]).days if i > 0 else 7
        angle = 2.0 * math.pi * d.weekday() / 7.0
        feats.append([
            math.log1p(max(amt, 0.0)),
            math.sin(angle),
            math.cos(angle),
            float(min(max(gap, 0), 60)),
            1.0 if d.weekday() >= 5 else 0.0,
        ])
    return np.array(feats, dtype=float)


def _cluster_descriptions(
    labels: np.ndarray,
    rows: list[tuple[int, date, Decimal, str, str]],
    overall_mean: float,
) -> dict[int, dict[str, Any]]:
    grouped: dict[int, dict[str, Any]] = {}
    for label, row in zip(labels, rows):
        cid = int(label)
        grouped.setdefault(cid, {"amounts": [], "categories": []})
        grouped[cid]["amounts"].append(float(q2(row[2])))
        grouped[cid]["categories"].append(row[3])
    out: dict[int, dict[str, Any]] = {}
    for cid, data in sorted(grouped.items()):
        vals = data["amounts"]
        avg = float(np.mean(vals))
        if avg < overall_mean * 0.7:
            label = "Smaller / frequent spending"
        elif avg > overall_mean * 1.3:
            label = "Larger / less frequent spending"
        else:
            label = "Typical spending"
        out[cid] = {
            "label": label,
            "count": len(vals),
            "avg_amount": f"{q2(Decimal(str(round(avg, 2)))):.2f}",
            "dominant_recorded_category": Counter(data["categories"]).most_common(1)[0][0],
            "features": {"avg_amount": round(avg, 2), "share_pct": round(len(vals) / len(rows) * 100, 1)},
        }
    return out


def _train_category_model(rows: list[tuple[int, date, Decimal, str, str]]) -> dict[str, Any] | None:
    labelled = [r for r in rows if r[4].strip() and r[3].strip()]
    counts = Counter(r[3] for r in labelled)
    if len(labelled) < MIN_CATEGORY_SAMPLES or len(counts) < 2 or min(counts.values()) < 2:
        return None
    texts = [r[4] for r in labelled]
    targets = [r[3] for r in labelled]
    pipe = make_pipeline(
        CountVectorizer(lowercase=True, token_pattern=r"(?u)\b\w\w+\b", ngram_range=(1, 2), max_features=800),
        MultinomialNB(alpha=0.5),
    )
    folds = min(3, min(counts.values()))
    scores = cross_val_score(
        pipe, texts, targets,
        cv=StratifiedKFold(n_splits=folds, shuffle=True, random_state=42),
        scoring="accuracy",
    )
    pipe.fit(texts, targets)
    vec: CountVectorizer = pipe.named_steps["countvectorizer"]
    nb: MultinomialNB = pipe.named_steps["multinomialnb"]
    return {
        "vocabulary": {term: int(idx) for term, idx in vec.vocabulary_.items()},
        "classes": [str(c) for c in nb.classes_],
        "class_log_prior": [float(v) for v in nb.class_log_prior_],
        "feature_log_prob": [[float(v) for v in row] for row in nb.feature_log_prob_],
        "alpha": 0.5,
        "sample_size": len(labelled),
        "cv_folds": folds,
        "cross_val_accuracy": round(float(np.mean(scores)), 4),
        "limitations": (
            "Trained on this account's own descriptions only. Small or repetitive histories "
            "generalise poorly; this is a suggestion aid, not a verified category assignment."
        ),
    }


def _iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc).isoformat() if dt.tzinfo is None else dt.astimezone(timezone.utc).isoformat()


def train_model(db: Session, user_id: int) -> dict[str, Any]:
    """Fit and persist a fresh per-user model; returns metadata (or insufficient_data)."""
    rows = _expense_rows(db, user_id)
    existing = db.scalar(select(MLModelArtifact).where(MLModelArtifact.user_id == user_id))
    if len(rows) < MIN_EXPENSES:
        if existing is not None:
            db.delete(existing)
            db.commit()
        return {
            "status": "insufficient_data",
            "minimum_required": MIN_EXPENSES,
            "sample_size": len(rows),
            "model_version": MODEL_VERSION,
            "trained_at": None,
            "stale": False,
            "needs_retraining": False,
            "explanation": f"At least {MIN_EXPENSES} recorded expenses are needed before training a personal spending model.",
            "limitations": "No model was fitted or persisted for a short history.",
        }

    features = _feature_matrix(rows)
    scaler = StandardScaler().fit(features)
    scaled = scaler.transform(features)

    best_k, best_score, best_model = None, None, None
    for k in range(2, min(5, len(rows) // 3) + 1):
        if len(rows) < k + 1:
            continue
        candidate = KMeans(n_clusters=k, random_state=42, n_init=10).fit(scaled)
        if len(set(candidate.labels_)) < 2:
            continue
        score = float(silhouette_score(scaled, candidate.labels_))
        if best_score is None or score > best_score:
            best_k, best_score, best_model = k, score, candidate

    if best_model is None:
        if existing is not None:
            db.delete(existing)
            db.commit()
        return {
            "status": "insufficient_data",
            "minimum_required": MIN_EXPENSES,
            "sample_size": len(rows),
            "model_version": MODEL_VERSION,
            "trained_at": None,
            "stale": False,
            "needs_retraining": False,
            "explanation": "Recorded expenses did not form separable groups.",
            "limitations": "No clusters were forced onto undifferentiated data.",
        }

    overall_mean = float(np.mean([float(q2(r[2])) for r in rows]))
    clusters = _cluster_descriptions(best_model.labels_, rows, overall_mean)

    daily = _daily_rows(db, user_id)
    trend: dict[str, Any] | None = None
    if len(daily) >= MIN_TREND_DAYS:
        origin = daily[0][0]
        x = np.array([(r[0] - origin).days for r in daily], dtype=float).reshape(-1, 1)
        y = np.array([float(q2(r[1])) for r in daily], dtype=float)
        reg = LinearRegression().fit(x, y)
        pred = reg.predict(x)
        r2 = float(r2_score(y, pred))
        n = len(daily)
        adj_r2 = 1.0 - (1.0 - r2) * (n - 1) / (n - 2) if n > 2 else r2
        resid = y - pred
        resid_std = float(np.sqrt(np.mean(resid ** 2)))
        slope = float(reg.coef_[0])
        trend = {
            "slope": slope,
            "intercept": float(reg.intercept_),
            "origin_date": origin.isoformat(),
            "r2": r2,
            "adjusted_r2": adj_r2,
            "residual_std": resid_std,
            "direction": "increasing" if slope > 0.5 else "decreasing" if slope < -0.5 else "flat",
            "sample_days": n,
        }

    cat_model = _train_category_model(rows)
    payload = {
        "features_used": FEATURES_USED,
        "preprocessing": "StandardScaler (z-score normalisation) + log1p(amount) + cyclical weekday encoding",
        "scaler": {"mean": [float(v) for v in scaler.mean_], "scale": [float(v) for v in scaler.scale_]},
        "kmeans": {
            "k": int(best_k),
            "centroids": [[float(v) for v in row] for row in best_model.cluster_centers_],
            "descriptions": {str(cid): desc for cid, desc in clusters.items()},
        },
        "trend": trend,
        "category_model": cat_model,
        "limitations": LIMITATIONS,
    }
    metrics = {
        "clusters_selected": int(best_k),
        "silhouette_score": round(best_score, 3),
        "trend_r2": round(trend["r2"], 3) if trend else None,
        "trend_adjusted_r2": round(trend["adjusted_r2"], 3) if trend else None,
        "trend_direction": trend["direction"] if trend else "insufficient_data",
        "category_accuracy": cat_model["cross_val_accuracy"] if cat_model else None,
        "category_model_available": cat_model is not None,
    }
    training_hash = _training_hash(rows)
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    if existing is None:
        existing = MLModelArtifact(user_id=user_id)
    existing.model_version = MODEL_VERSION
    existing.training_hash = training_hash
    existing.sample_size = len(rows)
    existing.trained_at = now
    existing.payload_json = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    existing.metrics_json = json.dumps(metrics, separators=(",", ":"))
    db.add(existing)
    db.commit()
    db.refresh(existing)
    return _metadata(existing, rows, stale=False)


def get_artifact(db: Session, user_id: int) -> MLModelArtifact | None:
    return db.scalar(select(MLModelArtifact).where(MLModelArtifact.user_id == user_id))


def delete_model(db: Session, user_id: int) -> bool:
    artifact = get_artifact(db, user_id)
    if artifact is None:
        return False
    db.delete(artifact)
    db.commit()
    return True


def _metadata(artifact: MLModelArtifact | None, rows: list[tuple[int, date, Decimal, str, str]], stale: bool | None = None) -> dict[str, Any]:
    if artifact is None:
        return {
            "status": "not_trained",
            "model_version": MODEL_VERSION,
            "trained_at": None,
            "training_hash": None,
            "sample_size": len(rows),
            "minimum_required": MIN_EXPENSES,
            "stale": False,
            "needs_retraining": False,
            "metrics": {},
            "features_used": FEATURES_USED,
            "limitations": "No model trained yet. Call POST /api/ml/train once enough expenses are recorded.",
        }
    metrics = json.loads(artifact.metrics_json)
    payload = json.loads(artifact.payload_json)
    is_stale = (_training_hash(rows) != artifact.training_hash) if stale is None else stale
    return {
        "status": "ready",
        "model_version": artifact.model_version,
        "trained_at": _iso(artifact.trained_at),
        "training_hash": artifact.training_hash,
        "sample_size": artifact.sample_size,
        "current_expense_count": len(rows),
        "minimum_required": MIN_EXPENSES,
        "stale": is_stale,
        "needs_retraining": is_stale,
        "metrics": metrics,
        "category_model": (
            {
                "available": True,
                "sample_size": payload["category_model"]["sample_size"],
                "cross_val_accuracy": payload["category_model"]["cross_val_accuracy"],
                "cv_folds": payload["category_model"]["cv_folds"],
                "classes": payload["category_model"]["classes"],
                "limitations": payload["category_model"]["limitations"],
            }
            if payload.get("category_model") else
            {"available": False, "reason": "Need at least 8 described expenses across 2+ categories with 2+ samples each."}
        ),
        "features_used": payload["features_used"],
        "preprocessing": payload["preprocessing"],
        "limitations": payload["limitations"],
    }


def model_metadata(db: Session, user_id: int) -> dict[str, Any]:
    rows = _expense_rows(db, user_id)
    return _metadata(get_artifact(db, user_id), rows)


def _ensure_artifact(db: Session, user_id: int) -> MLModelArtifact | None:
    """Auto-train on first read once enough data exists; never silently retrain a stale model."""
    artifact = get_artifact(db, user_id)
    if artifact is not None:
        return artifact
    meta = train_model(db, user_id)
    if meta["status"] != "ready":
        return None
    return get_artifact(db, user_id)


def clusters_from_model(db: Session, user_id: int) -> dict[str, Any]:
    """K-means clustering served from the persisted per-user model."""
    rows = _expense_rows(db, user_id)
    artifact = _ensure_artifact(db, user_id)
    if artifact is None or len(rows) < MIN_EXPENSES:
        return {
            "status": "insufficient_data",
            "sample_size": len(rows),
            "minimum_required": MIN_EXPENSES,
            "clusters": [],
            "points": [],
            "silhouette_score": None,
            "model_version": MODEL_VERSION,
            "trained_at": None,
            "stale": False,
            "needs_retraining": False,
            "explanation": f"At least {MIN_EXPENSES} recorded expenses are needed before clustering is meaningful.",
            "limitations": "No clusters were computed; empty or small histories are not forced into groups.",
        }

    payload = json.loads(artifact.payload_json)
    metrics = json.loads(artifact.metrics_json)
    stale = _training_hash(rows) != artifact.training_hash
    scaler = payload["scaler"]
    mean = np.array(scaler["mean"], dtype=float)
    scale = np.array(scaler["scale"], dtype=float)
    centroids = np.array(payload["kmeans"]["centroids"], dtype=float)
    descriptions = {int(k): v for k, v in payload["kmeans"]["descriptions"].items()}
    scaled = (_feature_matrix(rows) - mean) / scale
    distances = np.linalg.norm(scaled[:, None, :] - centroids[None, :, :], axis=2)
    labels = np.argmin(distances, axis=1)

    cluster_out = []
    for cid in sorted(set(int(v) for v in labels)):
        desc = dict(descriptions[cid])
        desc["id"] = cid
        cluster_out.append(desc)

    dates = [r[1] for r in rows]
    points = [
        {
            "date": r[1],
            "amount": q2(r[2]),
            "cluster": int(labels[i]),
            "category": r[3],
            "description": r[4],
            "gap_days": (dates[i] - dates[i - 1]).days if i > 0 else None,
        }
        for i, r in enumerate(rows)
    ]
    return {
        "status": "ready",
        "sample_size": len(rows),
        "clusters_selected": int(payload["kmeans"]["k"]),
        "clusters": cluster_out,
        "points": points,
        "silhouette_score": metrics["silhouette_score"],
        "model_version": artifact.model_version,
        "trained_at": _iso(artifact.trained_at),
        "stale": stale,
        "needs_retraining": stale,
        "features_used": payload["features_used"],
        "preprocessing": payload["preprocessing"],
        "explanation": (
            f"Persisted {artifact.model_version} assigned {len(rows)} recorded expenses to "
            f"{payload['kmeans']['k']} amount/timing patterns (silhouette = {metrics['silhouette_score']})."
            + (" Model is stale; retrain for updated patterns." if stale else "")
        ),
        "limitations": payload["limitations"],
    }


def trend_from_model(db: Session, user_id: int) -> dict[str, Any]:
    """Best-fit line served from the persisted per-user model (descriptive, not a forecast)."""
    rows = _daily_rows(db, user_id)
    artifact = _ensure_artifact(db, user_id)
    if artifact is None:
        return {
            "status": "insufficient_data",
            "sample_size": len(rows),
            "minimum_required": MIN_TREND_DAYS,
            "points": [],
            "slope": None,
            "direction": "insufficient_data",
            "r2": None,
            "model_version": MODEL_VERSION,
            "trained_at": None,
            "stale": False,
            "needs_retraining": False,
            "explanation": f"At least {MIN_TREND_DAYS} distinct days with recorded expenses are needed to fit a trend line.",
            "limitations": "No best-fit line was computed for a short history.",
        }
    payload = json.loads(artifact.payload_json)
    metrics = json.loads(artifact.metrics_json)
    stale = _training_hash(_expense_rows(db, user_id)) != artifact.training_hash
    trend = payload.get("trend")
    if trend is None or len(rows) < MIN_TREND_DAYS:
        return {
            "status": "insufficient_data",
            "sample_size": len(rows),
            "minimum_required": MIN_TREND_DAYS,
            "points": [],
            "slope": None,
            "direction": "insufficient_data",
            "r2": None,
            "model_version": artifact.model_version,
            "trained_at": _iso(artifact.trained_at),
            "stale": stale,
            "needs_retraining": stale,
            "explanation": f"At least {MIN_TREND_DAYS} distinct days with recorded expenses are needed to fit a trend line.",
            "limitations": "No best-fit line was computed for a short history.",
        }
    origin = date.fromisoformat(trend["origin_date"])
    slope, intercept = float(trend["slope"]), float(trend["intercept"])
    points = []
    for d, spent in rows:
        fitted = max(slope * (d - origin).days + intercept, 0.0)
        points.append({
            "date": d,
            "spent": q2(spent),
            "best_fit": f"{q2(Decimal(str(round(fitted, 2)))):.2f}",
        })
    return {
        "status": "ready",
        "sample_size": len(rows),
        "points": points,
        "slope": round(slope, 2),
        "direction": trend["direction"],
        "r2": metrics["trend_r2"],
        "adjusted_r2": metrics["trend_adjusted_r2"],
        "residual_std_error": round(float(trend["residual_std"]), 2),
        "model_version": artifact.model_version,
        "trained_at": _iso(artifact.trained_at),
        "stale": stale,
        "needs_retraining": stale,
        "explanation": (
            f"Ordinary least squares best-fit line from {artifact.model_version} across "
            f"{trend['sample_days']} training days shows a {trend['direction']} historical slope "
            f"of ₹{round(slope, 2)}/day (R² = {metrics['trend_r2']}, adjusted R² = {metrics['trend_adjusted_r2']})."
            + (" Model is stale; retrain for updated metrics." if stale else "")
        ),
        "limitations": (
            "This describes past recorded spending only. It is not a forecast, does not account "
            "for irregular bills or seasonality, and should not be treated as a guaranteed prediction."
        ),
    }


def _ngrams(text: str) -> list[str]:
    tokens = _TOKEN_RE.findall(text.lower())
    grams = list(tokens)
    grams.extend(f"{tokens[i]} {tokens[i + 1]}" for i in range(len(tokens) - 1))
    return grams


def suggest_category(db: Session, user_id: int, description: str) -> dict[str, Any] | None:
    """Supplementary category suggestion from the user's own trained classifier."""
    artifact = get_artifact(db, user_id)
    if artifact is None:
        return None
    cat = json.loads(artifact.payload_json).get("category_model")
    if not cat or not description or not description.strip():
        return None
    vocab = cat["vocabulary"]
    classes = cat["classes"]
    priors = np.array(cat["class_log_prior"], dtype=float)
    log_prob = np.array(cat["feature_log_prob"], dtype=float)
    counts = np.zeros(len(vocab), dtype=float)
    for gram in _ngrams(description):
        idx = vocab.get(gram)
        if idx is not None:
            counts[idx] += 1.0
    log_scores = priors + (log_prob @ counts)
    shifted = log_scores - np.max(log_scores)
    probs = np.exp(shifted) / np.sum(np.exp(shifted))
    best = int(np.argmax(probs))
    confidence = float(probs[best])
    return {
        "source": "user_trained_classifier",
        "predicted": classes[best],
        "probabilities": {c: round(float(p), 4) for c, p in zip(classes, probs)},
        "confidence": round(confidence, 4),
        "requires_confirmation": True,  # suggestion aid always requires user confirmation
        "high_confidence": confidence >= CONFIDENCE_THRESHOLD,
        "model_version": artifact.model_version,
        "trained_at": _iso(artifact.trained_at),
        "stale": _training_hash(_expense_rows(db, user_id)) != artifact.training_hash,
        "limitations": cat["limitations"],
    }
