"""Invest & Learn — strictly educational and simulated. No real trading or payments."""

import json
from datetime import date
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.ai import prism
from app.api.deps import ensure_owner, log_action
from app.core.rate_limit import ai_rate_limit, rate_limit
from app.core.security import get_current_user
from app.database import get_db
from app.financial.engine import pct, q2, remaining_money
from app.models.entities import (
    GameWatchlist, LearningProgress, Quiz, QuizAttempt, User, VirtualGameHistory,
    VirtualGameResetLog, VirtualGameSession, VirtualPortfolio,
    VirtualPortfolioSnapshot, VirtualTrade, VirtualWatchlistItem,
)
from app.schemas.models import (
    GameSessionCreate, PortfolioDecisionRequest, QuizAttemptRequest, ScenarioDecisionRequest,
    allowed_languages,
)
from app.services.alchemy_content import ALCHEMY_LEVELS, get_all_alchemy_lesson_ids
from app.services.content import GAME_SCENARIOS, LESSONS, QUIZZES
from app.services.game_chatbot import answer_game_chat
from app.services.market_data import ALLOWED_SYMBOLS, get_market_data, get_quote, search_symbols

router = APIRouter(prefix="/api/game", tags=["invest-and-learn"])

EDUCATIONAL_FEEDBACK = {
    "Balanced planning": "Good balance: essential needs are covered while optional spending stays controlled.",
    "Budget exceeded": "Your simulated expenses exceeded the allowance. Try reducing optional items next round.",
    "Insufficient planned-payment coverage": "Essential needs or commitments were left uncovered. Plan essentials first, then optional spending.",
    "High discretionary spending": "Most of this month's simulated budget went to optional items. Review what can wait.",
}


def _session_out(s: VirtualGameSession) -> dict[str, Any]:
    return {
        "id": s.id, "difficulty": s.difficulty,
        "starting_allowance": s.starting_allowance, "remaining_balance": s.remaining_balance,
        "spent": s.spent, "status": s.status,
        "scenarios": json.loads(s.scenarios_json), "decisions": json.loads(s.decisions_json),
        "created_at": s.created_at, "is_virtual": True,
    }


def _current_unplanned_amount(db: Session, user_id: int) -> Decimal:
    """Read remaining unplanned monthly money from Pocket Strength / Payment Planner."""
    rem = remaining_money(db, user_id)
    val = q2(rem.get("available_after_commitments", Decimal("0.00")))
    return val if val >= Decimal("0.00") else Decimal("0.00")


def _portfolio_out(db: Session, p: VirtualPortfolio) -> dict[str, Any]:
    holdings = json.loads(p.holdings_json)
    holdings_value = Decimal("0.00")
    invested_cost = Decimal("0.00")
    for h in holdings:
        qty = Decimal(str(h["quantity"]))
        avg = Decimal(str(h["avg_price"]))
        cur = Decimal(str(h["current_price"]))
        h_val = q2(qty * cur)
        h_cost = q2(qty * avg)
        h["value"] = float(h_val)
        h["invested"] = float(h_cost)
        h["unrealized_pnl"] = float(q2(h_val - h_cost))
        holdings_value = q2(holdings_value + h_val)
        invested_cost = q2(invested_cost + h_cost)

    total_value = q2(p.cash + holdings_value)
    unrealized_pnl = q2(holdings_value - invested_cost)
    realized_pnl = q2(p.realized_pnl or Decimal("0.00"))
    total_pnl = q2(total_value - p.starting_balance)
    return_pct = pct(total_pnl, p.starting_balance) if p.starting_balance > 0 else 0.0

    current_plan = _current_unplanned_amount(db, p.user_id)
    ack_plan = q2(
        p.acknowledged_plan_amount
        if p.acknowledged_plan_amount is not None else p.starting_balance
    )
    plan_change_detected = current_plan != ack_plan

    return {
        "cash": p.cash,
        "virtual_balance": total_value,
        "starting_balance": p.starting_balance,
        "holdings": holdings,
        "holdings_value": holdings_value,
        "total_value": total_value,
        "total_invested": invested_cost,
        "unrealized_pnl": unrealized_pnl,
        "realized_pnl": realized_pnl,
        "pnl": total_pnl,
        "total_pnl": total_pnl,
        "return_pct": return_pct,
        "initialized_from_plan_amount": p.initialized_from_plan_amount,
        "acknowledged_plan_amount": ack_plan,
        "acknowledged_plan_version": p.acknowledged_plan_version or 1,
        "current_plan_amount": current_plan,
        "plan_change_detected": plan_change_detected,
        "reset_count": p.reset_count or 0,
        "is_virtual": True,
        "disclaimer": "Educational simulation using delayed/historical prices only. No real trades, no real money, no investment advice.",
    }


def _get_portfolio(db: Session, user_id: int) -> VirtualPortfolio:
    p = db.scalar(select(VirtualPortfolio).where(VirtualPortfolio.user_id == user_id))
    if p is None:
        unplanned = _current_unplanned_amount(db, user_id)
        initial = unplanned if unplanned > Decimal("0.00") else Decimal("10000.00")
        p = VirtualPortfolio(
            user_id=user_id,
            cash=initial,
            starting_balance=initial,
            holdings_json="[]",
            realized_pnl=Decimal("0.00"),
            initialized_from_plan_amount=unplanned,
            acknowledged_plan_amount=unplanned,
            acknowledged_plan_version=1,
            reset_count=0,
        )
        db.add(p)
        db.commit()
        db.refresh(p)
    return p


class ResetPortfolioRequest(BaseModel):
    confirm: bool = False
    reason: str = Field(default="plan_change_reset", max_length=120)


class WatchlistAddRequest(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=20)


class AlchemyQuizRequest(BaseModel):
    selected_index: int = Field(..., ge=0, le=10)


class GameChatRequest(BaseModel):
    """Accepts both the guided decision-tree fields and the hardened game-tutor fields."""

    message: str = Field(default="", max_length=1000)
    node_id: str | None = Field(default=None, max_length=60)
    target_language: str = Field(default="en-IN", max_length=12)
    language: str | None = Field(default=None, max_length=12)
    conversation_id: int | None = None

    @field_validator("language")
    @classmethod
    def check_language(cls, v: str | None) -> str | None:
        if v is not None and v not in allowed_languages():
            raise ValueError(f"Unsupported language: {v}")
        return v


@router.get("/market")
def market(
    symbol: str = Query(default="RELIANCE", max_length=20),
    range: str = Query(default="1y", pattern="^(1mo|3mo|6mo|1y|2y)$"),
    current_user: User = Depends(get_current_user),
):
    return get_market_data(symbol, range)


@router.get("/market/search")
def market_search(
    q: str = Query(default="", max_length=40),
    as_items: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
):
    """Search supported simulated symbols; as_items=true returns the scratch shape."""
    items = search_symbols(q)
    if as_items:
        return {"items": items}
    return [{
        "symbol": item["symbol"],
        "name": item["name"],
        "exchange": item["exchange"],
        "currency": "INR",
        "sector": item["sector"],
        "exchange_symbol": item["exchange_symbol"],
    } for item in items]


@router.get("/market/quote")
def market_quote(symbol: str = Query(default="RELIANCE", max_length=20), current_user: User = Depends(get_current_user)):
    return get_quote(symbol)


@router.get("/portfolio")
def portfolio(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _portfolio_out(db, _get_portfolio(db, current_user.id))


@router.post("/portfolio/keep-existing")
def keep_existing_portfolio(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Acknowledge an expense-plan change without modifying the virtual portfolio."""
    p = _get_portfolio(db, current_user.id)
    current_plan = _current_unplanned_amount(db, current_user.id)
    p.acknowledged_plan_amount = current_plan
    p.acknowledged_plan_version = (p.acknowledged_plan_version or 1) + 1
    db.commit()
    db.refresh(p)
    log_action(db, current_user.id, "virtual_portfolio_keep_existing", "virtual_portfolios", p.id, {"plan_amount": str(current_plan)})
    return {"portfolio": _portfolio_out(db, p), "is_virtual": True}


@router.post("/portfolio/reset")
def reset_portfolio(
    payload: ResetPortfolioRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Explicitly reset virtual game account after double confirmation."""
    if not payload.confirm:
        raise HTTPException(status_code=400, detail="Confirmation is required to reset the virtual portfolio.")
    p = _get_portfolio(db, current_user.id)
    new_amount = _current_unplanned_amount(db, current_user.id)
    if new_amount <= Decimal("0.00"):
        new_amount = Decimal("10000.00")

    db.add(VirtualGameResetLog(
        user_id=current_user.id,
        previous_balance=p.starting_balance,
        previous_cash=p.cash,
        new_balance=new_amount,
        reason=payload.reason,
    ))
    db.execute(delete(VirtualTrade).where(VirtualTrade.user_id == current_user.id))
    db.execute(delete(VirtualPortfolioSnapshot).where(VirtualPortfolioSnapshot.user_id == current_user.id))

    p.cash = new_amount
    p.starting_balance = new_amount
    p.holdings_json = "[]"
    p.realized_pnl = Decimal("0.00")
    p.initialized_from_plan_amount = new_amount
    p.acknowledged_plan_amount = new_amount
    p.acknowledged_plan_version = (p.acknowledged_plan_version or 1) + 1
    p.reset_count = (p.reset_count or 0) + 1
    db.commit()
    db.refresh(p)
    log_action(db, current_user.id, "virtual_portfolio_reset", "virtual_portfolios", p.id, {"new_balance": str(new_amount)})
    return {"portfolio": _portfolio_out(db, p), "is_virtual": True}


@router.post("/portfolio/decision")
def portfolio_decision(
    payload: PortfolioDecisionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Simulated buy/sell against a user-supplied historical price. Never touches real wallet."""
    p = _get_portfolio(db, current_user.id)
    holdings = json.loads(p.holdings_json)
    symbol = payload.symbol.upper().strip()
    if symbol not in ALLOWED_SYMBOLS:
        raise HTTPException(status_code=400, detail=f"Symbol {symbol} is not available.")
    qty = int(payload.quantity)
    if qty < 1:
        raise HTTPException(status_code=400, detail="Quantity must be at least 1 share")
    price = q2(payload.price)
    cost = q2(Decimal(qty) * price)
    idx = next((i for i, h in enumerate(holdings) if h["symbol"] == symbol), None)
    trade_realized_pnl: Decimal | None = None

    if payload.action == "buy":
        if cost > p.cash:
            raise HTTPException(status_code=400, detail=f"Virtual cash ₹{p.cash} is insufficient for ₹{cost}")
        p.cash = q2(p.cash - cost)
        if idx is None:
            holdings.append({
                "symbol": symbol,
                "quantity": qty,
                "avg_price": float(price),
                "current_price": float(price),
            })
        else:
            h = holdings[idx]
            prev_qty = Decimal(str(h["quantity"]))
            total_qty = prev_qty + Decimal(qty)
            h["avg_price"] = float(q2((Decimal(str(h["avg_price"])) * prev_qty + cost) / total_qty))
            h["quantity"] = int(total_qty)
            h["current_price"] = float(price)
    else:
        if idx is None or int(holdings[idx]["quantity"]) < qty:
            raise HTTPException(status_code=400, detail="Not enough virtual holdings to sell")
        avg_cost = Decimal(str(holdings[idx]["avg_price"]))
        trade_realized_pnl = q2((price - avg_cost) * Decimal(qty))
        p.realized_pnl = q2((p.realized_pnl or Decimal("0.00")) + trade_realized_pnl)
        holdings[idx]["quantity"] = int(holdings[idx]["quantity"]) - qty
        holdings[idx]["current_price"] = float(price)
        p.cash = q2(p.cash + cost)
        if holdings[idx]["quantity"] == 0:
            holdings.pop(idx)

    p.holdings_json = json.dumps(holdings)
    db.add(VirtualTrade(
        user_id=current_user.id,
        symbol=symbol,
        action=payload.action,
        quantity=qty,
        price=price,
        total_amount=cost,
        realized_pnl=trade_realized_pnl,
        price_source="delayed/historical",
        is_delayed=True,
    ))
    db.commit()
    db.refresh(p)
    log_action(db, current_user.id, "virtual_portfolio_decision", "virtual_portfolios", p.id,
               {"symbol": symbol, "action": payload.action, "quantity": qty, "is_virtual": True})
    return {"portfolio": _portfolio_out(db, p), "is_virtual": True}


@router.get("/trades")
def trade_history(
    source: str = Query(default="all", pattern="^(all|game|virtual)$"),
    as_items: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Unified simulated trade log (list by default for main compatibility; as_items=true for scratch shape)."""
    from app.api.game_trading import get_trades as get_game_trades

    items: list[dict[str, Any]] = []
    if source in ("all", "game"):
        items.extend(t.model_dump() for t in get_game_trades(current_user=current_user, db=db, limit=limit))
    if source in ("all", "virtual"):
        rows = db.scalars(
            select(VirtualTrade)
            .where(VirtualTrade.user_id == current_user.id)
            .order_by(VirtualTrade.created_at.desc())
            .limit(limit)
        ).all()
        items.extend([{
            "id": t.id,
            "reference": f"VT-{t.id}",
            "symbol": t.symbol,
            "action": t.action,
            "quantity": t.quantity,
            "price": t.price,
            "total": t.total_amount,
            "total_amount": t.total_amount,
            "realized_pnl": t.realized_pnl,
            "price_source": t.price_source,
            "is_delayed": t.is_delayed,
            "executed_at": t.created_at,
            "created_at": t.created_at,
        } for t in rows])
    if as_items:
        return {"items": items}
    return items


def _watchlist_rows(db: Session, user_id: int) -> list[dict[str, Any]]:
    by_symbol: dict[str, dict[str, Any]] = {}
    for r in db.scalars(select(GameWatchlist).where(GameWatchlist.user_id == user_id)).all():
        by_symbol[r.symbol] = {"id": r.id, "symbol": r.symbol, "created_at": r.added_at, "added_at": r.added_at}
    for r in db.scalars(select(VirtualWatchlistItem).where(VirtualWatchlistItem.user_id == user_id)).all():
        by_symbol[r.symbol] = {"id": r.id, "symbol": r.symbol, "created_at": r.created_at, "added_at": r.created_at}
    return [by_symbol[k] for k in sorted(by_symbol, reverse=True)]


@router.get("/watchlist")
def get_watchlist(
    as_items: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    items = _watchlist_rows(db, current_user.id)
    return {"items": items} if as_items else items


@router.post("/watchlist", status_code=status.HTTP_201_CREATED)
def add_watchlist(
    payload: WatchlistAddRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    sym = payload.symbol.upper().strip()
    if sym not in ALLOWED_SYMBOLS:
        raise HTTPException(status_code=400, detail=f"Symbol {sym} is not available.")
    existing = db.scalar(select(VirtualWatchlistItem).where(
        VirtualWatchlistItem.user_id == current_user.id, VirtualWatchlistItem.symbol == sym
    )) or db.scalar(select(GameWatchlist).where(
        GameWatchlist.user_id == current_user.id, GameWatchlist.symbol == sym
    ))
    if existing is not None:
        ts = getattr(existing, "created_at", None) or existing.added_at
        return {"id": existing.id, "symbol": existing.symbol, "created_at": ts, "added_at": ts}
    item = VirtualWatchlistItem(user_id=current_user.id, symbol=sym)
    db.add(item)
    db.add(GameWatchlist(user_id=current_user.id, symbol=sym))
    db.commit()
    db.refresh(item)
    return {"id": item.id, "symbol": item.symbol, "created_at": item.created_at, "added_at": item.created_at}


@router.delete("/watchlist/{symbol}")
def remove_watchlist(symbol: str, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    sym = symbol.upper().strip()
    deleted = False
    for model in (VirtualWatchlistItem, GameWatchlist):
        rows = db.scalars(select(model).where(model.user_id == current_user.id, model.symbol == sym)).all()
        for row in rows:
            db.delete(row)
            deleted = True
    if not deleted:
        raise HTTPException(status_code=404, detail="Symbol not in watchlist.")
    db.commit()
    return {"ok": True, "symbol": sym}


@router.get("/alchemy")
def get_alchemy(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    completed_rows = db.scalars(
        select(LearningProgress).where(
            LearningProgress.user_id == current_user.id,
            LearningProgress.item_type == "alchemy",
        )
    ).all()
    completed_map = {r.item_id: r for r in completed_rows}

    levels_out = []
    prev_level_complete = True
    for lvl in ALCHEMY_LEVELS:
        lessons_out = []
        level_done = True
        for lesson in lvl["lessons"]:
            rec = completed_map.get(lesson["id"])
            is_done = bool(rec and rec.completed)
            if not is_done:
                level_done = False
            lessons_out.append({
                **lesson,
                "completed": is_done,
                "score": rec.score if rec else None,
            })
        levels_out.append({
            **lvl,
            "unlocked": prev_level_complete,
            "completed": level_done,
            "lessons": lessons_out,
        })
        prev_level_complete = level_done

    return {
        "levels": levels_out,
        "caution": "Learn Alchemy is for financial education only. Historical chart patterns never guarantee future prices.",
    }


@router.post("/alchemy/{lesson_id}/quiz")
def submit_alchemy_quiz(
    lesson_id: str,
    payload: AlchemyQuizRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if lesson_id not in get_all_alchemy_lesson_ids():
        raise HTTPException(status_code=404, detail="Alchemy lesson not found")
    target = None
    for lvl in ALCHEMY_LEVELS:
        for lesson in lvl["lessons"]:
            if lesson["id"] == lesson_id:
                target = lesson
                break
    quiz = target["quiz"]
    correct = payload.selected_index == quiz["correct_index"]
    row = db.scalar(
        select(LearningProgress).where(
            LearningProgress.user_id == current_user.id,
            LearningProgress.item_type == "alchemy",
            LearningProgress.item_id == lesson_id,
        )
    )
    if row is None:
        row = LearningProgress(user_id=current_user.id, item_type="alchemy", item_id=lesson_id)
        db.add(row)
    row.completed = True
    row.score = 1.0 if correct else 0.0
    db.commit()
    return {
        "correct": correct,
        "correct_index": quiz["correct_index"],
        "explanation": quiz["explanation"],
        "lesson_id": lesson_id,
    }


@router.post("/chat", dependencies=[Depends(ai_rate_limit)])
def game_chat(
    payload: GameChatRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # Preserve the hardened game_tutor route for main requests (message + language).
    # Guided decision-tree requests (node_id or explicit target_language) use answer_game_chat.
    use_game_tutor = (
        payload.node_id is None
        and (payload.language is not None or "target_language" not in payload.model_fields_set)
    )
    if use_game_tutor:
        from app.ai.game_tutor import respond as game_respond
        from app.schemas.models import GameChatResponse
        if not payload.message.strip():
            raise HTTPException(status_code=422, detail="Message is required")
        return GameChatResponse(**game_respond(db, current_user.id, payload.message, payload.language or "en-IN"))

    p = _get_portfolio(db, current_user.id)
    summary = _portfolio_out(db, p)
    return answer_game_chat(
        message=payload.message,
        node_id=payload.node_id,
        target_language=payload.target_language,
        portfolio_context={
            "cash": str(summary["cash"]),
            "total_value": str(summary["total_value"]),
            "total_pnl": str(summary["total_pnl"]),
        },
    )


@router.post("/session", status_code=status.HTTP_201_CREATED, dependencies=[Depends(rate_limit())])
def create_session(payload: GameSessionCreate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    scenarios = GAME_SCENARIOS[payload.difficulty]
    s = VirtualGameSession(
        user_id=current_user.id, difficulty=payload.difficulty,
        starting_allowance=payload.starting_allowance, remaining_balance=payload.starting_allowance,
        spent=q2(0), status="active",
        scenarios_json=json.dumps(scenarios), decisions_json="[]",
    )
    db.add(s)
    db.commit()
    db.refresh(s)
    log_action(db, current_user.id, "create_game_session", "virtual_game_sessions", s.id)
    return _session_out(s)


@router.post("/scenario")
def decide_scenario(
    payload: ScenarioDecisionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    s = db.get(VirtualGameSession, payload.session_id)
    ensure_owner(s, current_user.id)
    if s.status != "active":
        raise HTTPException(status_code=400, detail="This game session is already completed")
    scenarios = json.loads(s.scenarios_json)
    scenario = next((x for x in scenarios if x["id"] == payload.scenario_id), None)
    if scenario is None:
        raise HTTPException(status_code=404, detail="Scenario not found in this session")
    decisions = json.loads(s.decisions_json)
    if any(d["scenario_id"] == payload.scenario_id for d in decisions):
        raise HTTPException(status_code=409, detail="You already decided on this scenario")

    full = Decimal(str(scenario["amount"]))
    if payload.decision == "skip":
        spent = q2(0)
    elif payload.decision == "reduce":
        spent = q2(payload.custom_amount if payload.custom_amount is not None else full * Decimal("0.6"))
        if spent >= full:
            raise HTTPException(status_code=400, detail="Reduced amount must be less than the scenario amount")
    else:
        spent = full
    essential_skipped = bool(scenario["essential"] and spent == 0)

    s.spent = q2(s.spent + spent)
    s.remaining_balance = q2(s.starting_allowance - s.spent)
    decisions.append({
        "scenario_id": payload.scenario_id, "title": scenario["title"],
        "category": scenario["category"], "essential": scenario["essential"],
        "decision": payload.decision, "amount": str(spent), "essential_skipped": essential_skipped,
    })
    s.decisions_json = json.dumps(decisions)

    discretionary = q2(sum(
        (Decimal(str(d["amount"])) for d in decisions if not d["essential"]), q2(0)
    ))
    essential_planned = q2(sum(
        (Decimal(str(d["amount"])) for d in decisions if d["essential"]), q2(0)
    ))
    state = {
        "starting_allowance": str(s.starting_allowance),
        "remaining_balance": str(s.remaining_balance),
        "total_simulated_spent": str(s.spent),
        "discretionary_spent": str(discretionary),
        "essential_planned": str(essential_planned),
        "essential_skipped": essential_skipped,
        "decisions_count": len(decisions),
    }
    prism_result = prism.classify("game_outcome", state=state)
    # Prism is supplementary; deterministic lesson framing ensures essentials are never rewarded for being skipped.
    classification = "Insufficient planned-payment coverage" if essential_skipped else (
        prism_result["predicted"] or "Balanced planning"
    )
    feedback = {
        "classification": classification,
        "probabilities": prism_result["probabilities"],
        "confidence": prism_result["confidence"],
        "source": prism_result["source"],
        "error": prism_result.get("error"),
        "educational_message": EDUCATIONAL_FEEDBACK.get(classification, "Review your simulated choices."),
        "essential_skipped": essential_skipped,
    }

    if len(decisions) >= len(scenarios):
        s.status = "completed"
        db.add(VirtualGameHistory(
            user_id=current_user.id, session_id=s.id, classification=classification,
            outcome_json=json.dumps({
                "spent": str(s.spent), "remaining_balance": str(s.remaining_balance),
                "utilization_pct": pct(s.spent, s.starting_allowance),
                "decisions": decisions,
            }),
        ))
    db.commit()
    db.refresh(s)
    return {"session": _session_out(s), "feedback": feedback, "is_virtual": True}


@router.get("/history")
def game_history(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(VirtualGameSession).where(VirtualGameSession.user_id == current_user.id)
        .order_by(VirtualGameSession.created_at.desc()).limit(30)
    ).all()
    return {"items": [_session_out(r) for r in rows]}


@router.get("/lessons")
def lessons(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    completed = set(
        db.scalars(
            select(LearningProgress.item_id).where(
                LearningProgress.user_id == current_user.id,
                LearningProgress.item_type == "lesson", LearningProgress.completed.is_(True),
            )
        ).all()
    )
    return {
        "lessons": [{**l, "completed": l["id"] in completed} for l in LESSONS],
        "caution": "Historical chart patterns are educational examples only and do not predict future prices.",
    }


@router.post("/lessons/{lesson_id}/complete")
def complete_lesson(lesson_id: str, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if lesson_id not in {l["id"] for l in LESSONS}:
        raise HTTPException(status_code=404, detail="Lesson not found")
    row = db.scalar(
        select(LearningProgress).where(
            LearningProgress.user_id == current_user.id,
            LearningProgress.item_type == "lesson", LearningProgress.item_id == lesson_id,
        )
    )
    if row is None:
        row = LearningProgress(user_id=current_user.id, item_type="lesson", item_id=lesson_id)
        db.add(row)
    row.completed = True
    db.commit()
    return {"ok": True, "lesson_id": lesson_id}


@router.get("/quizzes")
def quizzes(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Quiz).order_by(Quiz.id)).all()
    if not rows:
        from app.services.content import seed_quizzes
        seed_quizzes(db)
        rows = db.scalars(select(Quiz).order_by(Quiz.id)).all()
    return {"quizzes": [{"id": q.id, "topic": q.topic, "question": q.question, "options": json.loads(q.options_json)} for q in rows]}


@router.post("/quizzes/attempt")
def attempt_quiz(
    payload: QuizAttemptRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    quiz = db.get(Quiz, payload.quiz_id)
    if quiz is None:
        raise HTTPException(status_code=404, detail="Quiz not found")
    options = json.loads(quiz.options_json)
    if payload.selected_index >= len(options):
        raise HTTPException(status_code=400, detail="Invalid option index")
    correct = payload.selected_index == quiz.correct_index
    db.add(QuizAttempt(user_id=current_user.id, quiz_id=quiz.id, selected_index=payload.selected_index, correct=correct))
    lp = db.scalar(
        select(LearningProgress).where(
            LearningProgress.user_id == current_user.id,
            LearningProgress.item_type == "quiz", LearningProgress.item_id == str(quiz.id),
        )
    )
    if lp is None:
        lp = LearningProgress(user_id=current_user.id, item_type="quiz", item_id=str(quiz.id))
        db.add(lp)
    lp.completed = True
    lp.score = 1.0 if correct else 0.0
    db.commit()
    total_quizzes = db.scalar(select(func.count(Quiz.id))) or len(QUIZZES)
    attempted = db.scalar(
        select(func.count(LearningProgress.id)).where(
            LearningProgress.user_id == current_user.id,
            LearningProgress.item_type == "quiz", LearningProgress.completed.is_(True),
        )
    ) or 0
    return {
        "correct": correct, "correct_index": quiz.correct_index,
        "explanation": quiz.explanation,
        "progress_pct": round(attempted / total_quizzes * 100, 1) if total_quizzes else 0.0,
    }
