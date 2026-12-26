import json
from datetime import date, timedelta
from decimal import Decimal

from app.services.market_data import get_market_data
from tests.conftest import FakeHTTPResponse


def test_ml_insufficient_data_then_clusters_and_trend(client, user_headers):
    h, _ = user_headers
    assert client.get("/api/ml/spending-clusters", headers=h).json()["status"] == "insufficient_data"
    assert client.get("/api/ml/spending-trend", headers=h).json()["status"] == "insufficient_data"

    today = date.today()
    amounts = ["50.00", "60.00", "55.00", "48.00", "350.00", "420.00", "380.00",
               "400.00", "52.00", "65.00", "500.00", "60.00", "450.00", "58.00", "55.00"]
    for i, amt in enumerate(amounts):
        assert client.post("/api/transactions", headers=h, json={
            "amount": amt, "type": "expense", "category": "Food" if i % 2 else "Shopping",
            "date": (today - timedelta(days=len(amounts) - i)).isoformat(),
            "description": f"Expense {i}",
        }).status_code == 201

    clusters = client.get("/api/ml/spending-clusters", headers=h).json()
    assert clusters["status"] == "ready"
    assert clusters["sample_size"] == 15
    assert 2 <= clusters["clusters_selected"] <= 5
    assert len(clusters["points"]) == 15
    assert "mathematical clusters" in clusters["limitations"].lower()
    assert "not automatically" in clusters["limitations"].lower()

    trend = client.get("/api/ml/spending-trend", headers=h).json()
    assert trend["status"] == "ready"
    assert trend["sample_size"] == 15
    assert trend["direction"] in ("increasing", "decreasing", "flat")
    assert "not a forecast" in trend["limitations"].lower()
    assert len(trend["points"]) == 15


def test_learning_lessons_quizzes_portfolio_and_game(client, user_headers, sarvam_calls):
    h, _ = user_headers
    lessons = client.get("/api/game/lessons", headers=h).json()["lessons"]
    assert len(lessons) == 8
    assert all("chart_points" in l and "caution" in l for l in lessons)
    assert client.post("/api/game/lessons/uptrend/complete", headers=h).json()["ok"] is True
    assert client.get("/api/game/lessons", headers=h).json()["lessons"][0]["completed"] is True

    quizzes = client.get("/api/game/quizzes", headers=h).json()["quizzes"]
    assert len(quizzes) == 10
    q = quizzes[0]
    sarvam_calls["responses"].append(FakeHTTPResponse({
        "answers": {"outcome": {
            "type": "choice", "choice": "Balanced planning", "confidence": 0.88,
            "probabilities": {"Balanced planning": 0.88, "Budget exceeded": 0.04,
                              "Insufficient planned-payment coverage": 0.03, "High discretionary spending": 0.05},
        }}
    }))
    attempt = client.post("/api/game/quizzes/attempt", headers=h, json={"quiz_id": q["id"], "selected_index": 1})
    assert attempt.status_code == 200
    assert attempt.json()["correct"] is True

    portfolio = client.get("/api/game/portfolio", headers=h).json()
    assert portfolio["virtual_balance"] == "10000.00"
    assert portfolio["is_virtual"] is True
    buy = client.post("/api/game/portfolio/decision", headers=h, json={
        "symbol": "RELIANCE", "action": "buy", "quantity": "2", "price": "1250.00"
    })
    assert buy.status_code == 200
    assert buy.json()["portfolio"]["cash"] == "7500.00"
    assert buy.json()["portfolio"]["total_value"] == "10000.00"
    assert client.post("/api/game/portfolio/decision", headers=h, json={
        "symbol": "RELIANCE", "action": "sell", "quantity": "1", "price": "1300.00"
    }).json()["portfolio"]["cash"] == "8800.00"

    session = client.post("/api/game/session", headers=h, json={"difficulty": "beginner"}).json()
    assert session["is_virtual"] is True and len(session["scenarios"]) == 6
    # Pay essential + skip essential -> coverage warning must override Prism's "Balanced planning".
    d1 = client.post("/api/game/scenario", headers=h, json={
        "session_id": session["id"], "scenario_id": "b1", "decision": "pay"
    }).json()
    assert d1["session"]["remaining_balance"] == "4400.00"
    d2 = client.post("/api/game/scenario", headers=h, json={
        "session_id": session["id"], "scenario_id": "b2", "decision": "skip"
    }).json()
    assert d2["feedback"]["essential_skipped"] is True
    assert d2["feedback"]["classification"] == "Insufficient planned-payment coverage"
    assert sarvam_calls["calls"][-1]["json"]["model"] == "sarvam-prism"
    dup = client.post("/api/game/scenario", headers=h, json={
        "session_id": session["id"], "scenario_id": "b1", "decision": "pay"
    })
    assert dup.status_code == 409
    assert len(client.get("/api/game/history", headers=h).json()["items"]) == 1


def test_market_data_labelled_sample_fallback(client, user_headers, monkeypatch):
    import httpx
    original_get = httpx.Client.get

    def fake_get(self, url, *args, **kwargs):
        if not str(url).startswith("https://query1.finance.yahoo.com/"):
            return original_get(self, url, *args, **kwargs)
        raise httpx.ConnectError("offline")

    monkeypatch.setattr(httpx.Client, "get", fake_get)
    h, _ = user_headers
    res = client.get("/api/game/market", headers=h, params={"symbol": "RELIANCE", "range": "1mo"})
    assert res.status_code == 200
    body = res.json()
    assert body["is_sample"] is True
    assert body["delayed"] is True
    assert "SAMPLE" in body["explanation"]
    assert body["data_error"]
    assert len(body["points"]) > 5
    assert "sample" in client.get("/api/dashboard", headers=h).json()["invest_learn"]["market_sample"]["data_source"].lower()


def test_reports_monthly_and_exports(client, user_headers):
    h, _ = user_headers
    client.post("/api/transactions", headers=h, json={
        "amount": "9000.00", "type": "income", "category": "Allowance", "description": "Allowance"
    })
    client.post("/api/transactions", headers=h, json={
        "amount": "1500.00", "type": "expense", "category": "Food", "description": "Mess"
    })
    client.post("/api/budgets", headers=h, json={"period": "monthly", "total_limit": "8000.00"})
    report = client.get("/api/reports/monthly", headers=h).json()
    assert report["income"] == "9000.00"
    assert report["expenses"] == "1500.00"
    assert report["net"] == "7500.00"
    assert report["budget_limit"] == "8000.00"
    assert report["category_breakdown"][0]["category"] == "Food"

    csv = client.get("/api/reports/export", headers=h, params={"format": "csv"})
    assert csv.status_code == 200 and "text/csv" in csv.headers["content-type"]
    assert "Mess" in csv.text
    js = client.get("/api/reports/export", headers=h, params={"format": "json"})
    assert js.status_code == 200 and len(js.json()["transactions"]) == 2
