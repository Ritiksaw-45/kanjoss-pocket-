from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select

from app.financial.engine import WEIGHTS, pocket_strength
from app.models.entities import WalletAccount


def test_decimal_wallet_balance_and_transaction_crud(client, user_headers, db_session):
    h, _ = user_headers
    assert client.patch("/api/settings", headers=h, json={"starting_balance": "1500.00"}).status_code == 200
    r1 = client.post("/api/transactions", headers=h, json={
        "amount": "8000.00", "type": "income", "category": "Allowance",
        "date": "2026-12-01", "description": "Allowance", "payment_method": "UPI"
    })
    assert r1.status_code == 201
    r2 = client.post("/api/transactions", headers=h, json={
        "amount": "333.33", "type": "expense", "category": "Food",
        "date": "2026-12-02", "description": "Lunch"
    })
    assert r2.status_code == 201
    r3 = client.post("/api/transactions", headers=h, json={
        "amount": "111.11", "type": "expense", "category": "Travel",
        "date": "2026-12-03", "description": "Bus"
    })
    assert r3.status_code == 201

    account = db_session.scalar(select(WalletAccount).where(WalletAccount.user_id == client.get("/api/auth/me", headers=h).json()["id"]))
    assert account is not None and account.account_kind == "tracked" and str(account.opening_balance) == "1500.00"
    wallet = client.get("/api/wallet", headers=h).json()
    assert wallet == {
        "starting_balance": "1500.00", "total_income": "8000.00",
        "total_expenses": "444.44", "balance": "9055.56",
        "transaction_count": 3, "currency": "INR",
    }

    tid = r2.json()["id"]
    upd = client.patch(f"/api/transactions/{tid}", headers=h, json={"amount": "400.00"})
    assert upd.status_code == 200 and upd.json()["amount"] == "400.00"
    assert client.get("/api/wallet", headers=h).json()["balance"] == "8988.89"
    assert client.delete(f"/api/transactions/{tid}", headers=h).status_code == 200
    assert client.get("/api/wallet", headers=h).json()["balance"] == "9388.89"

    history = client.get("/api/wallet/history", headers=h, params={"q": "Bus"}).json()
    assert history["total"] == 1 and history["items"][0]["category"] == "Travel"
    assert history["summary"] == {"income": "8000.00", "expense": "111.11"}

    bad = client.post("/api/transactions", headers=h, json={
        "amount": "-5", "type": "expense", "category": "Food", "description": "bad"
    })
    assert bad.status_code == 422


def test_budgets_monthly_weekly_and_category_limits(client, user_headers):
    h, _ = user_headers
    today = date.today()
    client.post("/api/transactions", headers=h, json={
        "amount": "1200.00", "type": "expense", "category": "Food", "description": "Mess"
    })
    client.post("/api/transactions", headers=h, json={
        "amount": "500.00", "type": "expense", "category": "Travel", "description": "Metro"
    })
    created = client.post("/api/budgets", headers=h, json={
        "period": "monthly", "total_limit": "5000.00",
        "category_limits": {"Food": "2000.00", "Travel": "1000.00"}
    })
    assert created.status_code == 201
    b = created.json()
    assert b["limit"] == "5000.00" and b["spent"] == "1700.00" and b["remaining"] == "3300.00"
    assert b["utilization_pct"] == 34.0
    cats = {c["category"]: c for c in b["by_category"]}
    assert cats["Food"]["remaining"] == "800.00"
    assert cats["Travel"]["remaining"] == "500.00"

    dup = client.post("/api/budgets", headers=h, json={"period": "monthly", "total_limit": "9999.00"})
    assert dup.status_code == 409
    upd = client.patch(f"/api/budgets/{b['id']}", headers=h, json={"total_limit": "6000.00"})
    assert upd.json()["remaining"] == "4300.00"

    weekly = client.post("/api/budgets", headers=h, json={
        "period": "weekly", "period_start": (today - timedelta(days=14)).isoformat(), "total_limit": "1000.00"
    })
    assert weekly.status_code == 201
    assert (date.fromisoformat(weekly.json()["period_end"]) - date.fromisoformat(weekly.json()["period_start"])).days == 6


def test_payments_no_double_deduction_and_recurring_next_due(client, user_headers):
    h, _ = user_headers
    client.patch("/api/settings", headers=h, json={"starting_balance": "5000.00"})
    client.post("/api/transactions", headers=h, json={
        "amount": "1000.00", "type": "income", "category": "Allowance", "description": "Allowance"
    })
    p = client.post("/api/payments", headers=h, json={
        "title": "Library fee", "amount": "1200.00", "category": "Education",
        "due_date": "2026-12-30", "frequency": "monthly"
    })
    assert p.status_code == 201
    pid = p.json()["id"]

    rem = client.get("/api/remaining-money", headers=h).json()
    assert rem["wallet_balance"] == "6000.00"
    assert rem["unpaid_planned_payments"] == "1200.00"
    assert rem["available_after_commitments"] == "4800.00"
    assert rem["reserved_for_payments"] == "1200.00"

    paid = client.post(f"/api/payments/{pid}/mark-paid", headers=h, json={"create_transaction": True})
    assert paid.status_code == 200
    body = paid.json()
    assert body["transaction_created"] is True
    assert body["transaction"]["amount"] == "1200.00"
    assert body["next_payment"] is not None
    assert body["next_payment"]["due_date"] == "2027-01-30"
    assert body["next_payment"]["status"] == "planned"

    # One expense of 1200 exists; the paid payment is no longer reserved (no double count).
    wallet = client.get("/api/wallet", headers=h).json()
    assert wallet["total_expenses"] == "1200.00"
    assert wallet["balance"] == "4800.00"
    rem2 = client.get("/api/remaining-money", headers=h).json()
    assert rem2["unpaid_planned_payments"] == "1200.00"  # next recurring occurrence only
    assert rem2["available_after_commitments"] == "3600.00"

    # Duplicate mark-paid must fail with 409 and create no second expense.
    dup = client.post(f"/api/payments/{pid}/mark-paid", headers=h, json={"create_transaction": True})
    assert dup.status_code == 409
    assert client.get("/api/wallet", headers=h).json()["total_expenses"] == "1200.00"


def test_remaining_money_and_what_if_do_not_mutate_state(client, user_headers):
    h, _ = user_headers
    client.patch("/api/settings", headers=h, json={"starting_balance": "10000.00"})
    client.post("/api/budgets", headers=h, json={"period": "monthly", "total_limit": "8000.00"})
    client.post("/api/transactions", headers=h, json={
        "amount": "2000.00", "type": "expense", "category": "Food", "description": "Food"
    })
    base = client.get("/api/remaining-money", headers=h, params={"days": 20}).json()
    assert base["wallet_balance"] == "8000.00"
    assert base["remaining_budget"] == "6000.00"
    assert base["days_left"] == 20
    assert base["daily_allowance"] == "400.00"
    assert base["weekly_allowance"] == "2800.00"
    assert len(base["calculation_steps"]) == 6

    wi = client.post("/api/remaining-money/what-if", headers=h, json={
        "hypothetical_expense": "1000.00", "category": "Shopping"
    })
    assert wi.status_code == 200
    s = wi.json()
    assert s["is_hypothetical"] is True
    assert s["scenario"]["wallet_balance"] == "7000.00"
    assert s["scenario"]["remaining_budget"] == "5000.00"
    assert s["scenario"]["available_after_commitments"] == "7000.00"
    assert client.get("/api/wallet", headers=h).json()["balance"] == "8000.00"


def test_pocket_strength_explainable_and_neutral_for_empty_user(client, user_headers):
    h, _ = user_headers
    ps = client.get("/api/pocket-strength", headers=h).json()
    assert 0 <= ps["score"] <= 100
    assert abs(sum(WEIGHTS.values()) - 1.0) < 1e-9
    assert set(ps["weights_documented"].keys()) == set(WEIGHTS.keys())
    assert len(ps["dimensions"]) == 5
    for d in ps["dimensions"]:
        assert 0 <= d["score"] <= 100 and d["explanation"]
    assert all("neutral" in d["explanation"].lower() for d in ps["dimensions"][:3])
    assert any("not a credit score" in i.lower() for i in ps["insights"])

    breakdown = client.get("/api/pocket-strength/breakdown", headers=h).json()
    assert "credit score" in breakdown["disclaimer"].lower()
    assert len(breakdown["history"]) >= 1
    before = breakdown["score"]
    client.get("/api/pocket-strength", headers=h)
    assert client.get("/api/pocket-strength/breakdown", headers=h).json()["history"][-1]["score"] == before
