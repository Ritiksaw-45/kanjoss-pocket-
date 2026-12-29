from decimal import Decimal

from app.models.entities import Transaction, User
from app.services.demo import DEMO_LABEL


def test_demo_account_fictional_isolated_and_repeatable_reset(client, register, demo_headers):
    dh, demo_user = demo_headers
    assert demo_user["is_demo"] is True
    _, real_h, real_user = register("real@example.com", "Real Student")
    assert real_user["is_demo"] is False

    dash = client.get("/api/dashboard", headers=dh).json()
    assert dash["is_demo"] is True
    assert "SAMPLE" in dash["wallet"]["recent_transactions"][0]["description"]
    assert any(DEMO_LABEL in n["title"] for n in dash["notifications"])
    assert dash["wallet"]["balance"] == "6150.00"
    assert dash["budget"]["remaining"] == "6150.00"
    assert dash["remaining_money"]["available_after_commitments"] == "4650.00"

    # Real user's data is completely unaffected by demo state.
    assert client.get("/api/wallet", headers=real_h).json()["balance"] == "0.00"
    assert client.post("/api/demo/reset", headers=real_h).status_code == 403

    # Mutate demo data then reset; repeat twice for determinism.
    client.post("/api/transactions", headers=dh, json={
        "amount": "999.00", "type": "expense", "category": "Food", "description": "Temporary"
    })
    assert client.get("/api/wallet", headers=dh).json()["balance"] == "5151.00"
    for _ in range(2):
        reset = client.post("/api/demo/reset", headers=dh)
        assert reset.status_code == 200
        assert client.get("/api/wallet", headers=dh).json()["balance"] == "6150.00"
        assert client.get("/api/remaining-money", headers=dh).json()["available_after_commitments"] == "4650.00"


def test_demo_reset_survives_lazy_preference_insert(client, demo_headers, monkeypatch):
    """A concurrent request can recreate preferences mid-reset; reset must be idempotent."""
    from app.financial.engine import get_preferences
    from app.services import demo as demo_service

    dh, _ = demo_headers
    original_clear = demo_service._clear_user_data

    def clear_then_lazy_pref(db, user_id):
        original_clear(db, user_id)
        get_preferences(db, user_id)

    monkeypatch.setattr(demo_service, "_clear_user_data", clear_then_lazy_pref)
    assert client.post("/api/demo/reset", headers=dh).status_code == 200
    assert client.get("/api/wallet", headers=dh).json()["balance"] == "6150.00"


def test_settings_notifications_and_account_deletion(client, user_headers):
    h, user = user_headers
    settings = client.get("/api/settings", headers=h).json()
    assert settings["email"] == user["email"]
    assert settings["language"] == "en-IN"

    upd = client.patch("/api/settings", headers=h, json={
        "language": "mr-IN", "starting_balance": "2500.00", "budget_alerts": True, "payment_reminders": True
    })
    assert upd.status_code == 200
    assert upd.json()["language"] == "mr-IN"
    assert upd.json()["starting_balance"] == "2500.00"

    # Create a budget close to limit and a payment due soon; dashboard evaluates alerts.
    client.post("/api/transactions", headers=h, json={
        "amount": "1800.00", "type": "expense", "category": "Food", "description": "Mess"
    })
    client.post("/api/budgets", headers=h, json={"period": "monthly", "total_limit": "2000.00"})
    from datetime import date, timedelta
    client.post("/api/payments", headers=h, json={
        "title": "Due soon fee", "amount": "300.00", "due_date": (date.today() + timedelta(days=3)).isoformat()
    })
    notes = client.get("/api/dashboard", headers=h).json()["notifications"]
    titles = [n["title"] for n in notes]
    assert "Budget alert: approaching or over limit" in titles
    assert "Upcoming payment: Due soon fee" in titles

    nid = next(n["id"] for n in notes if n["title"] == "Budget alert: approaching or over limit")
    read = client.patch(f"/api/notifications/{nid}/read", headers=h).json()
    assert read["ok"] is True
    assert next(n["is_read"] for n in read["items"] if n["id"] == nid) is True
    assert client.post("/api/notifications/read-all", headers=h).json()["ok"] is True
    assert all(n["is_read"] for n in client.get("/api/notifications", headers=h).json()["items"])

    bad_delete = client.request("DELETE", "/api/account", headers=h, json={"password": "WrongPass@2026"})
    assert bad_delete.status_code == 403
    good_delete = client.request("DELETE", "/api/account", headers=h, json={"password": "StrongPass@2026"})
    assert good_delete.status_code == 200
    assert client.get("/api/auth/me", headers=h).status_code == 401


def test_savings_goals_and_hypothetical_simulation(client, user_headers):
    h, _ = user_headers
    g = client.post("/api/savings-goals", headers=h, json={
        "name": "Laptop fund", "target_amount": "12000.00", "current_saved": "2000.00"
    }).json()
    assert g["progress_pct"] == 16.7
    assert g["remaining_amount"] == "10000.00"

    c = client.post(f"/api/savings-goals/{g['id']}/contributions", headers=h, json={
        "amount": "500.00", "note": "Saved from allowance"
    })
    assert c.status_code == 200
    assert c.json()["goal"]["current_saved"] == "2500.00"
    hist = client.get(f"/api/savings-goals/{g['id']}/history", headers=h).json()["items"]
    assert len(hist) == 2

    sim = client.post("/api/savings-goals/simulate", headers=h, json={
        "goal_id": g["id"], "monthly_contribution": "1000.00", "months": 6
    }).json()
    assert sim["is_hypothetical"] is True
    assert sim["projected_amount"] == "8500.00"
    assert sim["months_to_target"] == 10
    # Simulation must not modify the goal.
    assert client.get("/api/savings-goals", headers=h).json()["items"][0]["current_saved"] == "2500.00"
