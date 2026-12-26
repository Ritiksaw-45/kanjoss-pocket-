"""Regression coverage for the Invest & Learn virtual trading API."""

from datetime import date

from app.api import game_trading


def _fake_market(symbol: str, _range: str):
    return {
        "symbol": symbol,
        "points": [
            {"date": "2026-12-22", "close": 100.0},
            {"date": "2026-12-23", "close": 110.0},
            {"date": "2026-12-24", "close": 120.0},
        ],
        "is_sample": False,
        "data_source": "test-fixture",
    }


def _patch_market(monkeypatch):
    monkeypatch.setattr(game_trading, "get_market_data", _fake_market)
    monkeypatch.setattr(
        game_trading,
        "get_market_quotes",
        lambda symbols, _range: {s: _fake_market(s, _range) for s in symbols},
    )


def test_extended_portfolio_route_is_not_shadowed(client, user_headers):
    h, _ = user_headers
    legacy = client.get("/api/game/portfolio", headers=h)
    extended = client.get("/api/game/portfolio/extended", headers=h)
    assert legacy.status_code == 200 and "virtual_balance" in legacy.json()
    assert extended.status_code == 200
    assert {"starting_balance", "unrealized_pnl", "realized_pnl", "recent_trades"}.issubset(extended.json())
    assert extended.json()["is_virtual"] is True


def test_plan_bump_persists_and_game_reset_does_not_duplicate_account(client, user_headers, monkeypatch):
    _patch_market(monkeypatch)
    h, _ = user_headers
    assert client.patch("/api/settings", headers=h, json={"starting_balance": "5000.00"}).status_code == 200
    assert client.post("/api/transactions", headers=h, json={
        "amount": "2000.00", "type": "income", "category": "Allowance",
        "date": "2026-12-01", "description": "Allowance", "payment_method": "UPI"
    }).status_code == 201
    account = client.get("/api/game/account", headers=h).json()
    starting = account["cash"]

    bump = client.post("/api/game/expense-plan/version/bump", headers=h)
    assert bump.status_code == 200 and bump.json()["expense_plan_version"] == 1
    check = client.get("/api/game/expense-plan-check", headers=h).json()
    assert check["plan_changed"] is True and "reset" in (check["message"] or "").lower()

    ack = client.post("/api/game/expense-plan/ack", headers=h)
    assert ack.status_code == 200 and ack.json()["game_reset"] is False
    assert client.get("/api/game/expense-plan-check", headers=h).json()["plan_changed"] is False

    buy = client.post("/api/game/trade/buy", headers=h, json={
        "symbol": "TCS", "action": "buy", "quantity": "2", "idempotency_key": "test-reset-buy"
    })
    assert buy.status_code == 200
    assert len(client.get("/api/game/trades", headers=h).json()) == 1

    bad = client.post("/api/game/reset", headers=h, json={"confirm": False})
    assert bad.status_code == 400 and "confirm=true" in bad.json()["detail"]
    reset = client.post("/api/game/reset", headers=h, json={"confirm": True})
    assert reset.status_code == 200, reset.text
    assert reset.json()["cash"] == starting
    assert reset.json()["recent_trades"] == []
    assert client.get("/api/game/trades", headers=h).json() == []
    assert client.get("/api/game/account", headers=h).json()["cash"] == starting


def test_demo_reset_clears_virtual_game_state(client, demo_headers, monkeypatch):
    _patch_market(monkeypatch)
    h, _ = demo_headers
    assert client.get("/api/game/account", headers=h).status_code == 200
    buy = client.post("/api/game/trade/buy", headers=h, json={
        "symbol": "RELIANCE", "action": "buy", "quantity": "1", "idempotency_key": "test-demo-reset-buy"
    })
    assert buy.status_code == 200
    assert len(client.get("/api/game/trades", headers=h).json()) == 1

    reset = client.post("/api/demo/reset", headers=h)
    assert reset.status_code == 200, reset.text
    assert client.get("/api/game/trades", headers=h).json() == []
    fresh = client.get("/api/game/account", headers=h).json()
    assert fresh["cash"] == fresh["starting_balance"]
    assert fresh["initialized_at"].startswith(date.today().isoformat())
