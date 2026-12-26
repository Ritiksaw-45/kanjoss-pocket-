"""Invest & Learn — strictly educational and simulated. No real trading or payments."""

import json
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.ai import prism
from app.api.deps import ensure_owner, log_action
from app.core.rate_limit import rate_limit
from app.core.security import get_current_user
from app.database import get_db
from app.financial.engine import pct, q2
from app.models.entities import (
    LearningProgress, Quiz, QuizAttempt, User, VirtualGameHistory,
    VirtualGameSession, VirtualPortfolio,
)
from app.schemas.models import (
    GameSessionCreate, PortfolioDecisionRequest, QuizAttemptRequest, ScenarioDecisionRequest,
)
from app.services.content import GAME_SCENARIOS, LESSONS, QUIZZES
from app.services.market_data import get_market_data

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


def _portfolio_out(db: Session, p: VirtualPortfolio) -> dict[str, Any]:
    holdings = json.loads(p.holdings_json)
    total_value = q2(p.cash)
    for h in holdings:
        total_value = q2(total_value + Decimal(str(h["quantity"])) * Decimal(str(h["current_price"])))
    return {
        "cash": p.cash, "virtual_balance": total_value, "holdings": holdings,
        "total_value": total_value, "total_invested": q2(p.starting_balance),
        "pnl": q2(total_value - p.starting_balance), "is_virtual": True,
        "disclaimer": "Educational simulation using historical prices only. No real trades, no real money, no investment advice.",
    }


def _get_portfolio(db: Session, user_id: int) -> VirtualPortfolio:
    p = db.scalar(select(VirtualPortfolio).where(VirtualPortfolio.user_id == user_id))
    if p is None:
        p = VirtualPortfolio(user_id=user_id, cash=Decimal("10000.00"), starting_balance=Decimal("10000.00"), holdings_json="[]")
        db.add(p)
        db.commit()
        db.refresh(p)
    return p


@router.get("/market")
def market(
    symbol: str = Query(default="RELIANCE", max_length=20),
    range: str = Query(default="1y", pattern="^(1mo|3mo|6mo|1y|2y)$"),
    current_user: User = Depends(get_current_user),
):
    return get_market_data(symbol, range)


@router.get("/portfolio")
def portfolio(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _portfolio_out(db, _get_portfolio(db, current_user.id))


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
    cost = q2(payload.quantity * payload.price)
    idx = next((i for i, h in enumerate(holdings) if h["symbol"] == symbol), None)
    if payload.action == "buy":
        if cost > p.cash:
            raise HTTPException(status_code=400, detail=f"Virtual cash ₹{p.cash} is insufficient for ₹{cost}")
        p.cash = q2(p.cash - cost)
        if idx is None:
            holdings.append({"symbol": symbol, "quantity": float(payload.quantity), "avg_price": float(payload.price), "current_price": float(payload.price)})
        else:
            h = holdings[idx]
            total_qty = Decimal(str(h["quantity"])) + payload.quantity
            h["avg_price"] = float((Decimal(str(h["avg_price"])) * Decimal(str(h["quantity"])) + cost) / total_qty)
            h["quantity"] = float(total_qty)
            h["current_price"] = float(payload.price)
    else:
        if idx is None or Decimal(str(holdings[idx]["quantity"])) < payload.quantity:
            raise HTTPException(status_code=400, detail="Not enough virtual holdings to sell")
        holdings[idx]["quantity"] = float(Decimal(str(holdings[idx]["quantity"])) - payload.quantity)
        p.cash = q2(p.cash + cost)
        if holdings[idx]["quantity"] == 0:
            holdings.pop(idx)
    p.holdings_json = json.dumps(holdings)
    db.commit()
    db.refresh(p)
    log_action(db, current_user.id, "virtual_portfolio_decision", "virtual_portfolios", p.id,
               {"symbol": symbol, "action": payload.action, "is_virtual": True})
    return {"portfolio": _portfolio_out(db, p), "is_virtual": True}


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
