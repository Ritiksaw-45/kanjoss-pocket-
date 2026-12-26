from datetime import date, timedelta
from decimal import Decimal

from app.models.entities import MLModelArtifact
from tests.test_ml_model import _seed_expenses


def test_money_validation_and_string_serialization(client, user_headers):
    h, _ = user_headers
    # Three decimal places are rejected rather than silently losing precision.
    bad = client.post("/api/transactions", headers=h, json={
        "amount": "10.005", "type": "expense", "category": "Food", "description": "Precision test"
    })
    assert bad.status_code == 422

    huge = client.post("/api/transactions", headers=h, json={
        "amount": "100000000.00", "type": "expense", "category": "Food", "description": "Too large"
    })
    assert huge.status_code == 422

    client.patch("/api/settings", headers=h, json={"starting_balance": "0.10"})
    for amt in ("0.10", "0.20", "0.30"):
        assert client.post("/api/transactions", headers=h, json={
            "amount": amt, "type": "expense", "category": "Food", "description": f"Item {amt}"
        }).status_code == 201
    wallet = client.get("/api/wallet", headers=h).json()
    assert wallet == {
        "starting_balance": "0.10", "total_income": "0.00", "total_expenses": "0.60",
        "balance": "-0.50", "transaction_count": 3, "currency": "INR",
    }
    assert all(isinstance(wallet[k], str) for k in ("starting_balance", "total_income", "total_expenses", "balance"))


def test_ml_chart_payload_has_gap_days_and_true_best_fit(client, user_headers):
    h, _ = user_headers
    _seed_expenses(client, h)
    assert client.post("/api/ml/train", headers=h).json()["status"] == "ready"
    clusters = client.get("/api/ml/spending-clusters", headers=h).json()
    trend = client.get("/api/ml/spending-trend", headers=h).json()
    assert clusters["status"] == "ready" and trend["status"] == "ready"
    assert "gap_days" in clusters["points"][0]
    assert clusters["points"][0]["gap_days"] is None
    assert all(isinstance(p["gap_days"], int) for p in clusters["points"][1:])
    assert len(trend["points"]) >= 7
    assert all("best_fit" in p and isinstance(p["best_fit"], str) for p in trend["points"])
    assert trend["adjusted_r2"] is not None and trend["residual_std_error"] >= 0
    # Best-fit values come from calendar-day OLS, not from point index interpolation.
    xs = [(date.fromisoformat(p["date"]) - date.fromisoformat(trend["points"][0]["date"])).days for p in trend["points"]]
    slope = trend["slope"]
    fitted = [float(trend["points"][0]["best_fit"]) + slope * x for x in xs]
    # Tolerance scales with the response's 2-decimal rounded slope over the date span.
    tolerance = 0.01 * max(xs) + 0.02
    for p, expected in zip(trend["points"], fitted):
        assert abs(float(p["best_fit"]) - max(expected, 0.0)) <= tolerance


def test_notification_isolation_and_account_deletion_removes_ml_artifact(client, register, db_session):
    _, ha, ua = register("owner@example.com", "Owner")
    _, hb, _ = register("other@example.com", "Other")

    _seed_expenses(client, ha)
    assert client.post("/api/ml/train", headers=ha).json()["status"] == "ready"
    assert db_session.query(MLModelArtifact).filter(MLModelArtifact.user_id == ua["id"]).count() == 1

    # Actionable alerts derive from real budget and upcoming payment state.
    assert client.post("/api/budgets", headers=ha, json={
        "period": "monthly", "total_limit": "50.00",
    }).status_code == 201
    assert client.post("/api/payments", headers=ha, json={
        "title": "Club fee", "amount": "100.00", "due_date": (date.today() + timedelta(days=2)).isoformat(),
    }).status_code == 201
    assert client.get("/api/dashboard", headers=ha).status_code == 200
    notes_a = client.get("/api/notifications", headers=ha).json()["items"]
    assert {"Budget alert: approaching or over limit", "Upcoming payment: Club fee"}.issubset(
        {n["title"] for n in notes_a}
    )
    assert all(n["is_read"] is False for n in notes_a)
    assert client.get("/api/notifications", headers=hb).json()["items"] == []
    assert client.patch(f"/api/notifications/{notes_a[0]['id']}/read", headers=hb).status_code == 404
    assert client.post("/api/notifications/read-all", headers=hb).json()["items"] == []

    # Wrong password is refused; correct password cascades deletion including ML artifact.
    assert client.request("DELETE", "/api/account", headers=ha, json={"password": "WrongPass@2026"}).status_code == 403
    deleted = client.request("DELETE", "/api/account", headers=ha, json={"password": "StrongPass@2026"})
    assert deleted.status_code == 200
    assert db_session.query(MLModelArtifact).filter(MLModelArtifact.user_id == ua["id"]).count() == 0
    assert client.get("/api/auth/me", headers=ha).status_code == 401
