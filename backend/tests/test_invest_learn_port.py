"""Regression coverage for the ported Invest & Learn virtual portfolio features."""

from app.services.alchemy_content import ALCHEMY_LEVELS, get_all_alchemy_lesson_ids


def _fake_market_data(symbol: str, range_key: str = "1mo"):
    return {
        "symbol": symbol,
        "name": "Reliance Industries (NSE)",
        "currency": "INR",
        "last_updated": "2026-12-28",
        "delayed": True,
        "is_sample": False,
        "data_error": None,
        "data_source": "test-fixture",
        "points": [
            {"close": 1200.0, "high": 1210.0, "low": 1190.0, "volume": 1000},
            {"close": 1250.0, "high": 1260.0, "low": 1240.0, "volume": 1100},
        ],
    }


def test_market_search_and_quote(client, user_headers, monkeypatch):
    h, _ = user_headers
    monkeypatch.setattr("app.services.market_data.get_market_data", _fake_market_data)

    search = client.get("/api/game/market/search", headers=h, params={"q": "RELIANCE"})
    assert search.status_code == 200
    assert any(item["symbol"] == "RELIANCE" for item in search.json())
    assert search.json()[0]["currency"] == "INR"

    items_shape = client.get("/api/game/market/search", headers=h, params={"q": "RELIANCE", "as_items": "true"})
    assert items_shape.status_code == 200
    assert items_shape.json()["items"][0]["sector"] == "Energy & Retail"

    quote = client.get("/api/game/market/quote", headers=h, params={"symbol": "RELIANCE"})
    assert quote.status_code == 200
    body = quote.json()
    assert body["symbol"] == "RELIANCE"
    assert body["price"] == 1250.0
    assert body["prev_close"] == 1200.0
    assert body["change"] == 50.0
    assert body["delayed"] is True
    assert body["is_sample"] is False


def test_alchemy_levels_and_quiz(client, user_headers):
    h, _ = user_headers
    res = client.get("/api/game/alchemy", headers=h)
    assert res.status_code == 200
    body = res.json()
    assert len(body["levels"]) == len(ALCHEMY_LEVELS)
    assert body["levels"][0]["unlocked"] is True
    first_lesson = body["levels"][0]["lessons"][0]
    assert first_lesson["completed"] is False

    lesson_id = first_lesson["id"]
    quiz = next(
        lesson["quiz"]
        for lvl in ALCHEMY_LEVELS
        for lesson in lvl["lessons"]
        if lesson["id"] == lesson_id
    )
    right = client.post(
        f"/api/game/alchemy/{lesson_id}/quiz", headers=h,
        json={"selected_index": quiz["correct_index"]},
    )
    assert right.status_code == 200
    assert right.json()["correct"] is True
    assert right.json()["lesson_id"] == lesson_id
    assert right.json()["explanation"] == quiz["explanation"]

    after = client.get("/api/game/alchemy", headers=h).json()
    completed = after["levels"][0]["lessons"][0]
    assert completed["completed"] is True and completed["score"] == 1.0

    second_lesson = next(
        lesson
        for lvl in ALCHEMY_LEVELS
        for lesson in lvl["lessons"]
        if lesson["id"] != lesson_id and lesson["id"] in get_all_alchemy_lesson_ids()
    )
    wrong_index = (second_lesson["quiz"]["correct_index"] + 1) % len(second_lesson["quiz"]["options"])
    wrong = client.post(
        f"/api/game/alchemy/{second_lesson['id']}/quiz", headers=h,
        json={"selected_index": wrong_index},
    )
    assert wrong.status_code == 200 and wrong.json()["correct"] is False
    assert client.post("/api/game/alchemy/not-a-lesson/quiz", headers=h, json={"selected_index": 0}).status_code == 404


def test_game_chat_decision_tree_and_hardened_tutor(client, user_headers, sarvam_calls, monkeypatch):
    h, _ = user_headers
    seen = []

    def _fake_chat(message, node_id=None, target_language="en-IN", portfolio_context=None):
        seen.append((message, node_id, target_language, portfolio_context))
        return {"mode": "decision_tree", "node_id": node_id or "root", "reply": "Educational only."}

    monkeypatch.setattr("app.api.learning.answer_game_chat", _fake_chat)

    res = client.post("/api/game/chat", headers=h, json={
        "message": "What is a stock?", "target_language": "en-IN",
    })
    assert res.status_code == 200 and res.json()["mode"] == "decision_tree"
    assert len(seen) == 1
    assert seen[0][3]["cash"] == "10000.00"
    assert seen[0][3]["total_value"] == "10000.00"

    node = client.post("/api/game/chat", headers=h, json={"message": "", "node_id": "root"})
    assert node.status_code == 200 and node.json()["node_id"] == "root"
    assert seen[1][1] == "root"
    assert sarvam_calls["calls"] == []

    # Main's hardened game-tutor path stays intact for language-based chat requests.
    advice = client.post("/api/game/chat", headers=h, json={
        "message": "Predict the price and tell me which stock should I buy", "language": "en-IN",
    })
    assert advice.status_code == 200
    assert advice.json()["decision_tree"]["educational_only"] is True
    assert advice.json()["decision_tree"]["executes_trades"] is False


def test_watchlist_add_list_delete_and_invalid_symbol(client, register, demo_headers):
    _, h1, _ = register("wl1@example.com", "Watchlist One")
    _, h2, _ = register("wl2@example.com", "Watchlist Two")
    h_demo, _ = demo_headers

    bad = client.post("/api/game/watchlist", headers=h1, json={"symbol": "FAKECO"})
    assert bad.status_code == 400
    assert client.post("/api/game/watchlist", headers=h1, json={"symbol": "DROP TABLE"}).status_code == 400

    added = client.post("/api/game/watchlist", headers=h1, json={"symbol": "reliance"})
    assert added.status_code == 201
    assert added.json()["symbol"] == "RELIANCE"
    assert "created_at" in added.json()
    assert client.post("/api/game/watchlist", headers=h1, json={"symbol": "TCS"}).status_code == 201

    listed = client.get("/api/game/watchlist?as_items=true", headers=h1)
    assert listed.status_code == 200
    assert {i["symbol"] for i in listed.json()["items"]} == {"RELIANCE", "TCS"}
    assert len(client.get("/api/game/watchlist", headers=h1).json()) == 2

    assert client.get("/api/game/watchlist", headers=h2).json() == []
    assert client.get("/api/game/watchlist", headers=h_demo).json() == []
    assert client.delete("/api/game/watchlist/RELIANCE", headers=h2).status_code == 404
    assert {i["symbol"] for i in client.get("/api/game/watchlist?as_items=true", headers=h1).json()["items"]} == {"RELIANCE", "TCS"}

    deleted = client.delete("/api/game/watchlist/RELIANCE", headers=h1)
    assert deleted.status_code == 200 and deleted.json() == {"ok": True, "symbol": "RELIANCE"}
    assert [i["symbol"] for i in client.get("/api/game/watchlist?as_items=true", headers=h1).json()["items"]] == ["TCS"]
    assert client.delete("/api/game/watchlist/RELIANCE", headers=h1).status_code == 404


def test_portfolio_decision_records_virtual_trades_and_pnl(client, user_headers):
    h, _ = user_headers
    initial = client.get("/api/game/portfolio", headers=h).json()
    assert initial["virtual_balance"] == "10000.00"
    assert initial["cash"] == "10000.00"
    assert initial["realized_pnl"] == "0.00"
    assert initial["is_virtual"] is True

    bad = client.post("/api/game/portfolio/decision", headers=h, json={
        "symbol": "NOTREAL", "action": "buy", "quantity": "1", "price": "100.00",
    })
    assert bad.status_code == 400

    buy = client.post("/api/game/portfolio/decision", headers=h, json={
        "symbol": "RELIANCE", "action": "buy", "quantity": "2", "price": "1250.00",
    })
    assert buy.status_code == 200
    assert buy.json()["portfolio"]["cash"] == "7500.00"
    assert buy.json()["portfolio"]["total_value"] == "10000.00"
    assert buy.json()["portfolio"]["realized_pnl"] == "0.00"

    sell = client.post("/api/game/portfolio/decision", headers=h, json={
        "symbol": "RELIANCE", "action": "sell", "quantity": "1", "price": "1300.00",
    })
    assert sell.status_code == 200
    assert sell.json()["portfolio"]["cash"] == "8800.00"
    assert sell.json()["portfolio"]["realized_pnl"] == "50.00"
    # 50 realized + 50 unrealized (remaining share marked at the sale price)
    assert sell.json()["portfolio"]["total_pnl"] == "100.00"

    trades = client.get("/api/game/trades?source=virtual&as_items=true", headers=h).json()["items"]
    assert len(trades) == 2
    assert trades[0]["action"] == "sell" and trades[0]["realized_pnl"] == "50.00"
    assert trades[0]["price_source"] == "delayed/historical" and trades[0]["is_delayed"] is True
    assert trades[1]["action"] == "buy" and trades[1]["realized_pnl"] is None
    assert trades[1]["total_amount"] == "2500.00"

    # Default list shape is preserved for the existing extended game trading API.
    default_trades = client.get("/api/game/trades", headers=h).json()
    assert isinstance(default_trades, list) and len(default_trades) == 2
    assert all("total" in t and "executed_at" in t for t in default_trades)


def test_portfolio_keep_existing_and_reset_requires_confirm(client, user_headers, db_session):
    from app.models.entities import VirtualPortfolio

    h, _ = user_headers
    assert client.post("/api/game/portfolio/decision", headers=h, json={
        "symbol": "TCS", "action": "buy", "quantity": "1", "price": "1000.00",
    }).status_code == 200

    keep = client.post("/api/game/portfolio/keep-existing", headers=h, json={})
    assert keep.status_code == 200
    body = keep.json()
    assert body["is_virtual"] is True
    assert body["portfolio"]["cash"] == "9000.00"
    assert len(body["portfolio"]["holdings"]) == 1
    assert body["portfolio"]["plan_change_detected"] is False
    p_row = db_session.query(VirtualPortfolio).filter_by(user_id=user_headers[1]["id"]).one()
    assert p_row.acknowledged_plan_version == 2

    need_confirm = client.post("/api/game/portfolio/reset", headers=h, json={"confirm": False})
    assert need_confirm.status_code == 400
    assert "Confirmation is required" in need_confirm.json()["detail"]

    reset = client.post("/api/game/portfolio/reset", headers=h, json={"confirm": True, "reason": "user_request"})
    assert reset.status_code == 200
    p = reset.json()["portfolio"]
    assert p["cash"] == "10000.00"
    assert p["holdings"] == []
    assert p["realized_pnl"] == "0.00"
    assert p["reset_count"] == 1
    db_session.refresh(p_row)
    assert p_row.acknowledged_plan_version == 3
    assert client.get("/api/game/trades?source=virtual&as_items=true", headers=h).json()["items"] == []


def test_ownership_isolation_and_auth_on_new_endpoints(client, register, demo_headers):
    _, h1, _ = register("iso_a@example.com", "Isolated A")
    _, h2, _ = register("iso_b@example.com", "Isolated B")
    h_demo, _ = demo_headers

    assert client.post("/api/game/portfolio/decision", headers=h1, json={
        "symbol": "INFY", "action": "buy", "quantity": "1", "price": "100.00",
    }).status_code == 200
    assert client.post("/api/game/watchlist", headers=h1, json={"symbol": "INFY"}).status_code == 201

    lesson_id = ALCHEMY_LEVELS[0]["lessons"][0]["id"]
    quiz = ALCHEMY_LEVELS[0]["lessons"][0]["quiz"]
    assert client.post(f"/api/game/alchemy/{lesson_id}/quiz", headers=h1,
                       json={"selected_index": quiz["correct_index"]}).status_code == 200

    for other in (h2, h_demo):
        assert client.get("/api/game/trades?source=virtual&as_items=true", headers=other).json()["items"] == []
        assert client.get("/api/game/watchlist?as_items=true", headers=other).json()["items"] == []
        assert client.get("/api/game/portfolio", headers=other).json()["cash"] == "10000.00"
        assert client.get("/api/game/alchemy", headers=other).json()["levels"][0]["lessons"][0]["completed"] is False

    # Actions by another user never mutate the owner's portfolio or reset log.
    assert client.post("/api/game/portfolio/keep-existing", headers=h2, json={}).status_code == 200
    assert client.post("/api/game/portfolio/reset", headers=h2, json={"confirm": True}).status_code == 200
    owner_portfolio = client.get("/api/game/portfolio", headers=h1).json()
    assert owner_portfolio["cash"] == "9900.00"
    assert owner_portfolio["reset_count"] == 0
    assert len(owner_portfolio["holdings"]) == 1
    assert len(client.get("/api/game/trades?source=virtual&as_items=true", headers=h1).json()["items"]) == 1

    client.cookies.clear()
    for path in (
        "/api/game/market/search", "/api/game/market/quote",
        "/api/game/trades", "/api/game/watchlist", "/api/game/alchemy",
    ):
        assert client.get(path).status_code == 401
    assert client.post("/api/game/chat", json={"message": "What is a stock?"}).status_code == 401
