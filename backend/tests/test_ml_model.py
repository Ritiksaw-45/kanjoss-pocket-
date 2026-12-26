import json
from datetime import date, timedelta
from decimal import Decimal

import numpy as np
from sklearn.feature_extraction.text import CountVectorizer
from sklearn.naive_bayes import MultinomialNB

from app.ml import model
from app.models.entities import MLModelArtifact
from tests.conftest import FakeHTTPResponse


def _seed_expenses(client, headers, count=16):
    today = date.today()
    descriptions = [
        ("College canteen lunch", "Food"), ("Metro bus commute", "Travel"),
        ("Semester textbook", "Education"), ("New running shoes", "Shopping"),
        ("Movie ticket", "Entertainment"), ("Hostel mess bill", "Food"),
        ("Train ticket home", "Travel"), ("Notebook and pen", "Education"),
        ("Canteen coffee snack", "Food"), ("Auto rickshaw ride", "Travel"),
        ("Online grocery order", "Food"), ("Course subscription", "Education"),
        ("Winter jacket", "Shopping"), ("Weekend cinema", "Entertainment"),
        ("Lunch with friends", "Food"), ("Bus pass renewal", "Travel"),
    ]
    amounts = ["45.00", "60.00", "55.00", "350.00", "180.00", "120.00", "240.00", "90.00",
               "35.00", "80.00", "260.00", "400.00", "620.00", "220.00", "150.00", "300.00"]
    for i in range(count):
        desc, cat = descriptions[i % len(descriptions)]
        assert client.post("/api/transactions", headers=headers, json={
            "amount": amounts[i % len(amounts)], "type": "expense", "category": cat,
            "date": (today - timedelta(days=count - i)).isoformat(),
            "description": desc,
        }).status_code == 201


def test_train_persist_inspect_retrain_and_delete(client, user_headers, db_session, register):
    h, user = user_headers
    assert client.get("/api/ml/model", headers=h).json()["status"] == "not_trained"
    empty = client.post("/api/ml/train", headers=h).json()
    assert empty["status"] == "insufficient_data" and empty["minimum_required"] == 12

    _seed_expenses(client, h)
    trained = client.post("/api/ml/train", headers=h)
    assert trained.status_code == 200
    body = trained.json()
    assert body["status"] == "ready"
    assert body["model_version"] == "spending-model-v2"
    assert body["sample_size"] == 16
    assert body["stale"] is False
    assert body["metrics"]["clusters_selected"] >= 2
    assert -1 <= body["metrics"]["silhouette_score"] <= 1
    assert 0 <= body["metrics"]["trend_r2"] <= 1
    assert body["metrics"]["category_model_available"] is True
    assert 0 <= body["metrics"]["category_accuracy"] <= 1

    artifact = db_session.query(MLModelArtifact).filter(MLModelArtifact.user_id == user["id"]).one()
    payload = json.loads(artifact.payload_json)
    assert payload["category_model"]["sample_size"] == 16
    assert payload["trend"]["adjusted_r2"] <= 1
    assert not any("pickle" in str(payload).lower() for _ in [0])

    info = client.get("/api/ml/model", headers=h).json()
    assert info["status"] == "ready" and info["stale"] is False
    assert info["category_model"]["available"] is True
    assert "NOT a forecast" in info["limitations"]

    # Adding one expense makes the persisted model stale without silently retraining.
    client.post("/api/transactions", headers=h, json={
        "amount": "99.00", "type": "expense", "category": "Food", "description": "Canteen lunch",
    })
    stale_info = client.get("/api/ml/model", headers=h).json()
    assert stale_info["stale"] is True and stale_info["needs_retraining"] is True
    clusters = client.get("/api/ml/spending-clusters", headers=h).json()
    assert clusters["stale"] is True and clusters["model_version"] == "spending-model-v2"
    trend = client.get("/api/ml/spending-trend", headers=h).json()
    assert trend["stale"] is True and "not a forecast" in trend["limitations"].lower()

    refreshed = client.post("/api/ml/train", headers=h).json()
    assert refreshed["stale"] is False and refreshed["sample_size"] == 17
    assert client.get("/api/ml/model", headers=h).json()["stale"] is False

    # User isolation: a second user's model is untouched.
    _, h2, user2 = register("other@example.com", "Other Student")
    assert client.get("/api/ml/model", headers=h2).json()["status"] == "not_trained"
    assert client.post("/api/ml/train", headers=h2).json()["status"] == "insufficient_data"
    assert client.get("/api/ml/spending-clusters", headers=h).json()["status"] == "ready"
    assert client.get("/api/ml/spending-clusters", headers=h2).json()["status"] == "insufficient_data"

    deleted = client.delete("/api/ml/model", headers=h)
    assert deleted.status_code == 200 and deleted.json()["removed"] is True
    assert client.delete("/api/ml/model", headers=h).json()["removed"] is False
    assert db_session.query(MLModelArtifact).filter(MLModelArtifact.user_id == user2["id"]).count() == 0


def test_category_suggestion_matches_sklearn_and_prism_fallback(client, user_headers, db_session, sarvam_calls):
    h, user = user_headers
    _seed_expenses(client, h)
    assert client.post("/api/ml/train", headers=h).json()["status"] == "ready"

    artifact = db_session.query(MLModelArtifact).filter(MLModelArtifact.user_id == user["id"]).one()
    payload = json.loads(artifact.payload_json)
    cat = payload["category_model"]
    vec = CountVectorizer(lowercase=True, token_pattern=r"(?u)\b\w\w+\b", ngram_range=(1, 2), max_features=800)
    vec.vocabulary_ = cat["vocabulary"]
    nb = MultinomialNB(alpha=0.5)
    nb.classes_ = np.array(cat["classes"])
    nb.class_log_prior_ = np.array(cat["class_log_prior"])
    nb.feature_log_prob_ = np.array(cat["feature_log_prob"])
    phrase = "Metro bus commute to college"
    expected = nb.classes_[int(np.argmax(nb.predict_log_proba(vec.transform([phrase]))))]
    suggestion = model.suggest_category(db_session, user["id"], phrase)
    assert suggestion["predicted"] == expected
    assert suggestion["source"] == "user_trained_classifier"
    assert suggestion["requires_confirmation"] is True
    assert abs(sum(suggestion["probabilities"].values()) - 1.0) < 0.002

    # Prism outage: user-trained classifier supplements keyword heuristics, clearly labelled.
    sarvam_calls["responses"].append(FakeHTTPResponse({}, status_code=403))
    res = client.post("/api/ai/prism/classify", headers=h, json={
        "kind": "expense_category", "text": phrase,
    })
    assert res.status_code == 200
    body = res.json()
    assert body["source"] == "user_trained_classifier"
    assert body["predicted"] == expected
    assert body["keyword_hint"] is not None
    assert body["requires_confirmation"] is True
    assert body["error"]["code"] == "invalid_api_key"
