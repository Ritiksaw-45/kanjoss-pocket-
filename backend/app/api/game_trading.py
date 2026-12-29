"""Virtual stock trading game API — educational simulation only.

Endpoints here manage a per-user virtual portfolio backed by
`game_accounts`, `game_holdings`, and `game_trades`.  They never touch
the real tracked wallet (`wallet_accounts` / `transactions`) and never
execute real market orders.  All prices come from the delayed/historical
market data service (`app.services.market_data`).
"""

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import ensure_owner, log_action
from app.core.config import get_settings
from app.core.rate_limit import ai_rate_limit, rate_limit
from app.core.security import get_current_user
from app.database import get_db
from app.financial.engine import q2, remaining_money
from app.models.entities import (
    GameAccount,
    GameHolding,
    GamePortfolioSnapshot,
    GameSettings,
    GameTrade,
    GameWatchlist,
    User,
    VirtualPortfolio,
)
from app.schemas.models import (
    ExpensePlanCheckOut,
    GameAccountInitRequest,
    GameAccountOut,
    GameChatRequest,
    GameChatResponse,
    GameHoldingOut,
    GameResetRequest,
    GameSnapshotOut,
    GameTradeCreate,
    GameTradeOut,
    GameTranslateRequest,
    MarketQuote,
    MarketSearchResult,
    PortfolioExtendedOut,
    WatchlistAdd,
    WatchlistOut,
)
from app.services.market_data import ALLOWED_SYMBOLS, get_market_data, get_market_quotes

router = APIRouter(prefix="/api/game", tags=["invest-and-learn"])

ZERO = Decimal("0.00")


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _reference() -> str:
    return f"GT{uuid.uuid4().hex[:16]}"


def _get_or_create_settings(db: Session, user_id: int) -> GameSettings:
    s = db.scalar(select(GameSettings).where(GameSettings.user_id == user_id))
    if s is not None:
        return s
    # Concurrent first-load requests can both miss the row; use a savepoint so a
    # losing insert rolls back cleanly and we return the row created by the winner.
    candidate = GameSettings(user_id=user_id)
    try:
        with db.begin_nested():
            db.add(candidate)
            db.flush()
        return candidate
    except IntegrityError:
        s = db.scalar(select(GameSettings).where(GameSettings.user_id == user_id))
        if s is None:
            raise
        return s


def _bump_expense_plan_version(db: Session, user_id: int) -> int:
    """Increment the expense-plan version when the user changes their budget/payments."""
    s = _get_or_create_settings(db, user_id)
    s.expense_plan_version = (s.expense_plan_version or 0) + 1
    s.updated_at = _utcnow()
    db.add(s)
    db.flush()
    return s.expense_plan_version


def _get_account(db: Session, user_id: int) -> GameAccount | None:
    return db.scalar(select(GameAccount).where(GameAccount.user_id == user_id))


def _get_holdings_map(db: Session, user_id: int) -> dict[str, GameHolding]:
    rows = db.scalars(select(GameHolding).where(GameHolding.user_id == user_id)).all()
    return {h.symbol: h for h in rows}


def _quote_info_from_data(data: dict[str, Any]) -> dict[str, Any]:
    """Return the latest delayed/historical close + metadata, never zeroing missing prices."""
    points = data.get("points") or []
    last = points[-1] if points else None
    return {
        "price": Decimal(str(last["close"])) if last else None,
        "previous_close": Decimal(str(points[-2]["close"])) if len(points) > 1 else None,
        "as_of": last.get("date") if last else None,
        "is_sample": bool(data.get("is_sample")),
        "data_source": data.get("data_source"),
        "data_error": data.get("data_error"),
        "change_pct": data.get("change_pct"),
    }


def _price_info(symbol: str) -> dict[str, Any]:
    return _quote_info_from_data(get_market_data(symbol, "1mo"))


def _holding_out(h: GameHolding, info: dict[str, Any] | None = None) -> GameHoldingOut:
    info = info or {}
    latest = info.get("price")
    # If market data has no points, keep the last execution price and clearly flag it.
    price = latest if latest is not None else Decimal(str(h.current_price))
    current_value = q2(Decimal(str(h.quantity)) * price)
    invested = q2(h.invested)
    unrealized_pnl = q2(current_value - invested)
    pnl_pct = float((unrealized_pnl / invested * Decimal("100")).quantize(Decimal("0.01"))) if invested > ZERO else 0.0
    return GameHoldingOut(
        id=h.id,
        symbol=h.symbol,
        quantity=h.quantity,
        avg_price=h.avg_price,
        current_price=price,
        invested=invested,
        current_value=current_value,
        unrealized_pnl=unrealized_pnl,
        unrealized_pnl_pct=pnl_pct,
        price_date=info.get("as_of"),
        price_is_sample=bool(info.get("is_sample", False)),
        price_error=info.get("data_error"),
    )


def _trade_out(t: GameTrade) -> GameTradeOut:
    return GameTradeOut(
        id=t.id,
        reference=t.reference,
        symbol=t.symbol,
        action=t.action,
        quantity=t.quantity,
        price=t.price,
        total=t.total,
        realized_pnl=q2(t.realized_pnl or ZERO),
        executed_at=t.executed_at,
    )


def _portfolio_snapshot(db: Session, user_id: int, cash: Decimal, holdings_value: Decimal,
                        invested: Decimal, unrealized_pnl: Decimal, realized_pnl: Decimal) -> None:
    today = date.today()
    existing = db.scalar(
        select(GamePortfolioSnapshot).where(
            GamePortfolioSnapshot.user_id == user_id,
            GamePortfolioSnapshot.snapshot_date == today,
        )
    )
    total_value = q2(cash + holdings_value)
    if existing:
        existing.total_value = total_value
        existing.cash = cash
        existing.invested = invested
        existing.unrealized_pnl = unrealized_pnl
        existing.realized_pnl = realized_pnl
    else:
        db.add(GamePortfolioSnapshot(
            user_id=user_id, snapshot_date=today, total_value=total_value,
            cash=cash, invested=invested, unrealized_pnl=unrealized_pnl, realized_pnl=realized_pnl,
        ))


def _buy_or_sell_price(symbol: str) -> Decimal:
    info = _price_info(symbol)
    if info["price"] is None:
        raise HTTPException(status_code=402, detail=f"No market data available for {symbol}.")
    return info["price"]


# ---------------------------------------------------------------------------
# Account initialization (virtual balance from remaining unplanned money)
# ---------------------------------------------------------------------------

@router.get("/account", response_model=GameAccountOut)
def game_account(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Return the user's virtual game account, initializing on first use."""
    settings = _get_or_create_settings(db, current_user.id)
    account = _get_account(db, current_user.id)

    if account is None:
        # Initialize from the user's remaining unplanned monthly money.
        rem = remaining_money(db, current_user.id)
        available = q2(rem["available_after_commitments"])
        account = GameAccount(
            user_id=current_user.id,
            cash=available,
            starting_balance=available,
            remaining_money_at_init=available,
            expense_plan_version=settings.expense_plan_version or 0,
            game_initialized=True,
            initialized_at=_utcnow(),
            last_plan_check=_utcnow(),
            is_active=True,
        )
        db.add(account)
        settings.game_initialized = True
        settings.game_balance_initialized_from = available
        settings.last_plan_version_seen = settings.expense_plan_version or 0
        db.add(settings)
        try:
            db.commit()
            db.refresh(account)
            log_action(db, current_user.id, "game_account_initialized", "game_accounts", account.id,
                       {"initialized_from": str(available), "is_virtual": True})
        except IntegrityError:
            # Concurrent first-use requests: another request initialized the account first.
            db.rollback()
            existing = _get_account(db, current_user.id)
            if existing is None:
                raise
            account = existing

    if account.last_plan_check is None:
        account.last_plan_check = _utcnow()
        db.add(account)
        db.commit()

    return GameAccountOut(
        user_id=account.user_id,
        cash=account.cash,
        starting_balance=account.starting_balance,
        remaining_money_at_init=account.remaining_money_at_init,
        expense_plan_version=account.expense_plan_version,
        game_initialized=account.game_initialized,
        initialized_at=account.initialized_at,
        last_plan_check=account.last_plan_check,
        is_active=account.is_active,
    )


@router.post("/account/initialize", response_model=GameAccountOut)
def initialize_game_account(
    payload: GameAccountInitRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """(Re-)initialize the virtual game account from current remaining money."""
    settings = _get_or_create_settings(db, current_user.id)
    account = _get_account(db, current_user.id)

    rem = remaining_money(db, current_user.id)
    available = q2(rem["available_after_commitments"])

    if account is None or payload.force_reinit:
        if account is not None and payload.force_reinit:
            for h in db.scalars(select(GameHolding).where(GameHolding.user_id == current_user.id)).all():
                db.delete(h)
            db.query(GameTrade).filter(GameTrade.user_id == current_user.id).delete(synchronize_session=False)
            account.cash = available
            account.starting_balance = available
            account.remaining_money_at_init = available
            account.expense_plan_version = settings.expense_plan_version or 0
            account.game_initialized = True
            account.initialized_at = _utcnow()
            account.last_plan_check = _utcnow()
            db.add(account)
        else:
            account = GameAccount(
                user_id=current_user.id,
                cash=available,
                starting_balance=available,
                remaining_money_at_init=available,
                expense_plan_version=settings.expense_plan_version or 0,
                game_initialized=True,
                initialized_at=_utcnow(),
                last_plan_check=_utcnow(),
                is_active=True,
            )
            db.add(account)
        settings.game_initialized = True
        settings.game_balance_initialized_from = available
        settings.last_plan_version_seen = settings.expense_plan_version or 0
        settings.last_reset_at = _utcnow()
        db.add(settings)
        db.commit()
        db.refresh(account)
        log_action(db, current_user.id, "game_account_reinitialized", "game_accounts", account.id,
                   {"initialized_from": str(available), "force": payload.force_reinit, "is_virtual": True})

    return GameAccountOut(
        user_id=account.user_id,
        cash=account.cash,
        starting_balance=account.starting_balance,
        remaining_money_at_init=account.remaining_money_at_init,
        expense_plan_version=account.expense_plan_version,
        game_initialized=account.game_initialized,
        initialized_at=account.initialized_at,
        last_plan_check=account.last_plan_check,
        is_active=account.is_active,
    )


@router.get("/expense-plan-check", response_model=ExpensePlanCheckOut)
def expense_plan_check(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Detect whether the user's expense plan changed since the game was initialized."""
    settings = _get_or_create_settings(db, current_user.id)
    account = _get_account(db, current_user.id)

    rem = remaining_money(db, current_user.id)
    current_available = q2(rem["available_after_commitments"])
    current_version = settings.expense_plan_version or 0
    last_seen = settings.last_plan_version_seen or 0

    plan_changed = current_version != last_seen
    message = None
    if plan_changed and account is not None and account.game_initialized:
        message = (
            f"Your monthly expense plan has changed. Your new available amount is ₹{current_available}, "
            f"while your game balance was initialized with ₹{account.remaining_money_at_init}. "
            "Would you like to reset your virtual investment account?"
        )

    return ExpensePlanCheckOut(
        plan_changed=plan_changed,
        current_available=current_available,
        game_balance_at_init=q2(account.remaining_money_at_init if account else ZERO),
        expense_plan_version=current_version,
        last_plan_version_seen=last_seen,
        message=message,
    )


@router.post("/expense-plan/ack")
def acknowledge_expense_plan_change(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """User chose 'Keep Existing Game': acknowledge the version without resetting."""
    settings = _get_or_create_settings(db, current_user.id)
    version = settings.expense_plan_version or 0
    settings.last_plan_version_seen = version
    settings.updated_at = _utcnow()
    db.add(settings)
    db.commit()
    return {"expense_plan_version": version, "game_reset": False, "is_virtual": True}


# ---------------------------------------------------------------------------
# Holdings & portfolio
# ---------------------------------------------------------------------------

@router.get("/holdings", response_model=list[GameHoldingOut])
def get_holdings(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Return current holdings with latest available (delayed) prices."""
    holdings = _get_holdings_map(db, current_user.id)
    market = get_market_quotes(list(holdings.keys()), "1mo")
    info_by_symbol = {s: _quote_info_from_data(d) for s, d in market.items()}
    out: list[GameHoldingOut] = []
    for symbol, h in holdings.items():
        out.append(_holding_out(h, info_by_symbol.get(symbol)))
    out.sort(key=lambda x: x.symbol)
    return out


@router.get("/portfolio/extended", response_model=PortfolioExtendedOut)
def game_portfolio(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Extended portfolio with realized/unrealized P&L and recent trades."""
    account = _get_account(db, current_user.id)
    if account is None:
        return _initialize_and_portfolio(current_user, db)

    holdings = _get_holdings_map(db, current_user.id)
    market = get_market_quotes(list(holdings.keys()), "1mo")
    info_by_symbol = {s: _quote_info_from_data(d) for s, d in market.items()}
    holding_outs: list[GameHoldingOut] = []
    holdings_value = ZERO
    invested_total = ZERO
    unrealized_total = ZERO

    for symbol, h in holdings.items():
        h_out = _holding_out(h, info_by_symbol.get(symbol))
        holding_outs.append(h_out)
        holdings_value = q2(holdings_value + h_out.current_value)
        invested_total = q2(invested_total + h_out.invested)
        unrealized_total = q2(unrealized_total + h_out.unrealized_pnl)
    holding_outs.sort(key=lambda x: x.symbol)

    trades = db.scalars(
        select(GameTrade).where(GameTrade.user_id == current_user.id)
        .order_by(GameTrade.executed_at.desc()).limit(50)
    ).all()
    # Realized P&L is stored on each sell trade as (sale_price - avg_cost) * quantity.
    realized_rows = db.scalars(
        select(GameTrade.realized_pnl).where(GameTrade.user_id == current_user.id)
    ).all()
    realized_total = q2(sum((Decimal(str(v or ZERO)) for v in realized_rows), ZERO))

    cash = q2(account.cash)
    total_value = q2(cash + holdings_value)
    total_pnl = q2(total_value - q2(account.starting_balance))

    _portfolio_snapshot(db, current_user.id, cash, holdings_value, invested_total, unrealized_total, realized_total)
    db.commit()

    return PortfolioExtendedOut(
        cash=cash,
        starting_balance=q2(account.starting_balance),
        total_value=total_value,
        total_invested=invested_total,
        cash_available=cash,
        unrealized_pnl=unrealized_total,
        realized_pnl=realized_total,
        total_pnl=total_pnl,
        total_pnl_pct=float((total_pnl / q2(account.starting_balance) * Decimal("100")).quantize(Decimal("0.01"))) if account.starting_balance > ZERO else 0.0,
        holdings=holding_outs,
        recent_trades=[_trade_out(t) for t in trades],
        is_virtual=True,
    )


def _initialize_and_portfolio(current_user: User, db: Session) -> PortfolioExtendedOut:
    rem = remaining_money(db, current_user.id)
    available = q2(rem["available_after_commitments"])
    settings = _get_or_create_settings(db, current_user.id)
    account = _get_account(db, current_user.id)
    if account is None:
        account = GameAccount(
            user_id=current_user.id, cash=available, starting_balance=available,
            remaining_money_at_init=available, expense_plan_version=settings.expense_plan_version or 0,
            game_initialized=True, initialized_at=_utcnow(), last_plan_check=_utcnow(), is_active=True,
        )
        db.add(account)
    else:
        account.cash = available
        account.starting_balance = available
        account.remaining_money_at_init = available
        account.expense_plan_version = settings.expense_plan_version or 0
        account.game_initialized = True
        account.initialized_at = _utcnow()
        account.last_plan_check = _utcnow()
        db.add(account)
    settings.game_initialized = True
    settings.game_balance_initialized_from = available
    settings.last_plan_version_seen = settings.expense_plan_version or 0
    db.add(settings)
    db.commit()
    db.refresh(account)
    log_action(db, current_user.id, "game_account_initialized", "game_accounts", account.id,
               {"initialized_from": str(available), "is_virtual": True})
    return PortfolioExtendedOut(
        cash=available, starting_balance=available, total_value=available, total_invested=ZERO,
        cash_available=available, unrealized_pnl=ZERO, realized_pnl=ZERO, total_pnl=ZERO,
        total_pnl_pct=0.0, holdings=[], recent_trades=[], is_virtual=True,
    )


# ---------------------------------------------------------------------------
# Buy / sell (database transaction, idempotent)
# ---------------------------------------------------------------------------

@router.post("/trade/buy", response_model=PortfolioExtendedOut)
def buy_stock(
    payload: GameTradeCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Simulated buy at the latest available (delayed) market price."""
    symbol = payload.symbol.upper().strip()
    if symbol not in ALLOWED_SYMBOLS:
        raise HTTPException(status_code=400, detail=f"Symbol {symbol} is not available for trading.")
    quantity = q2(payload.quantity)
    if quantity <= ZERO:
        raise HTTPException(status_code=400, detail="Quantity must be greater than zero.")

    price = _buy_or_sell_price(symbol)
    total = q2(price * quantity)

    if payload.idempotency_key:
        existing = db.scalar(select(GameTrade).where(GameTrade.idempotency_key == payload.idempotency_key))
        if existing is not None:
            raise HTTPException(status_code=409, detail="This trade has already been executed.")

    account = _get_account(db, current_user.id)
    if account is None:
        raise HTTPException(status_code=400, detail="Game account not initialized. Open Invest & Learn first.")
    if account.cash < total:
        raise HTTPException(status_code=400, detail=f"Insufficient virtual cash: ₹{account.cash} available, ₹{total} required.")

    with db.begin_nested():
        account.cash = q2(account.cash - total)
        db.add(account)

        h = db.scalar(select(GameHolding).where(
            GameHolding.user_id == current_user.id, GameHolding.symbol == symbol
        ))
        if h is None:
            h = GameHolding(
                user_id=current_user.id, symbol=symbol, quantity=quantity,
                avg_price=price, current_price=price, invested=total,
            )
            db.add(h)
        else:
            total_qty = q2(Decimal(str(h.quantity)) + quantity)
            new_avg = q2((Decimal(str(h.avg_price)) * Decimal(str(h.quantity)) + total) / total_qty)
            h.quantity = total_qty
            h.avg_price = new_avg
            h.invested = q2(Decimal(str(h.invested)) + total)
            h.current_price = price
            db.add(h)

        trade = GameTrade(
            user_id=current_user.id, reference=_reference(), symbol=symbol, action="buy",
            quantity=quantity, price=price, total=total, realized_pnl=ZERO,
            idempotency_key=payload.idempotency_key, executed_at=_utcnow(),
        )
        db.add(trade)
        log_action(db, current_user.id, "game_trade_buy", "game_trades", trade.id,
                   {"symbol": symbol, "quantity": str(quantity), "price": str(price), "total": str(total),
                    "is_virtual": True})

    db.commit()
    return game_portfolio(current_user, db)


@router.post("/trade/sell", response_model=PortfolioExtendedOut)
def sell_stock(
    payload: GameTradeCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Simulated sell at the latest available (delayed) market price."""
    symbol = payload.symbol.upper().strip()
    if symbol not in ALLOWED_SYMBOLS:
        raise HTTPException(status_code=400, detail=f"Symbol {symbol} is not available for trading.")
    quantity = q2(payload.quantity)
    if quantity <= ZERO:
        raise HTTPException(status_code=400, detail="Quantity must be greater than zero.")

    price = _buy_or_sell_price(symbol)
    total = q2(price * quantity)

    if payload.idempotency_key:
        existing = db.scalar(select(GameTrade).where(GameTrade.idempotency_key == payload.idempotency_key))
        if existing is not None:
            raise HTTPException(status_code=409, detail="This trade has already been executed.")

    account = _get_account(db, current_user.id)
    if account is None:
        raise HTTPException(status_code=400, detail="Game account not initialized.")
    h = db.scalar(select(GameHolding).where(
        GameHolding.user_id == current_user.id, GameHolding.symbol == symbol
    ))
    if h is None or Decimal(str(h.quantity)) < quantity:
        raise HTTPException(status_code=400, detail=f"Not enough virtual shares of {symbol} to sell.")

    with db.begin_nested():
        account.cash = q2(account.cash + total)
        db.add(account)

        original_qty = Decimal(str(h.quantity))
        remaining_qty = q2(original_qty - quantity)
        # Realized P&L on this sell: (sale_price - avg_price) * quantity.
        realized_on_sell = q2((price - h.avg_price) * quantity)

        h.quantity = remaining_qty
        if remaining_qty <= ZERO:
            db.delete(h)
        else:
            h.invested = q2(Decimal(str(h.invested)) * (remaining_qty / original_qty))
            h.current_price = price
            db.add(h)

        trade = GameTrade(
            user_id=current_user.id, reference=_reference(), symbol=symbol, action="sell",
            quantity=quantity, price=price, total=total, realized_pnl=realized_on_sell,
            idempotency_key=payload.idempotency_key, executed_at=_utcnow(),
        )
        db.add(trade)
        log_action(db, current_user.id, "game_trade_sell", "game_trades", trade.id,
                   {"symbol": symbol, "quantity": str(quantity), "price": str(price), "total": str(total),
                    "is_virtual": True})

    db.commit()
    return game_portfolio(current_user, db)


@router.get("/trades", response_model=list[GameTradeOut])
def get_trades(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    limit: int = Query(default=50, ge=1, le=200),
):
    rows = db.scalars(
        select(GameTrade).where(GameTrade.user_id == current_user.id)
        .order_by(GameTrade.executed_at.desc()).limit(limit)
    ).all()
    return [_trade_out(t) for t in rows]


# ---------------------------------------------------------------------------
# Watchlist
# ---------------------------------------------------------------------------

@router.get("/watchlist", response_model=list[WatchlistOut])
def get_watchlist(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(GameWatchlist).where(GameWatchlist.user_id == current_user.id)
        .order_by(GameWatchlist.added_at.desc())
    ).all()
    return [WatchlistOut(id=w.id, symbol=w.symbol, added_at=w.added_at) for w in rows]


@router.post("/watchlist", response_model=WatchlistOut, status_code=status.HTTP_201_CREATED)
def add_watchlist(
    payload: WatchlistAdd,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    symbol = payload.symbol.upper().strip()
    if symbol not in ALLOWED_SYMBOLS:
        raise HTTPException(status_code=400, detail=f"Symbol {symbol} is not available.")
    existing = db.scalar(select(GameWatchlist).where(
        GameWatchlist.user_id == current_user.id, GameWatchlist.symbol == symbol
    ))
    if existing is not None:
        raise HTTPException(status_code=409, detail="Symbol already in watchlist.")
    w = GameWatchlist(user_id=current_user.id, symbol=symbol)
    db.add(w)
    db.commit()
    db.refresh(w)
    return WatchlistOut(id=w.id, symbol=w.symbol, added_at=w.added_at)


@router.delete("/watchlist/{symbol}")
def remove_watchlist(
    symbol: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    symbol = symbol.upper().strip()
    w = db.scalar(select(GameWatchlist).where(
        GameWatchlist.user_id == current_user.id, GameWatchlist.symbol == symbol
    ))
    if w is None:
        raise HTTPException(status_code=404, detail="Symbol not in watchlist.")
    db.delete(w)
    db.commit()
    return {"ok": True, "symbol": symbol}


# ---------------------------------------------------------------------------
# Market data helpers
# ---------------------------------------------------------------------------

@router.get("/market/symbols", response_model=list[MarketSearchResult])
def list_market_symbols():
    out = []
    for symbol, (yahoo, name) in ALLOWED_SYMBOLS.items():
        exchange = "NSE" if ".NS" in yahoo else "BSE"
        out.append(MarketSearchResult(symbol=symbol, name=name, exchange=exchange))
    return out


@router.get("/market/search", response_model=list[MarketSearchResult])
def search_market_symbols(q: str = Query(default="", min_length=1, max_length=20)):
    query = q.upper().strip()
    out = []
    for symbol, (yahoo, name) in ALLOWED_SYMBOLS.items():
        if query in symbol or query in name.upper():
            exchange = "NSE" if ".NS" in yahoo else "BSE"
            out.append(MarketSearchResult(symbol=symbol, name=name, exchange=exchange))
    return out


@router.get("/market/quotes", response_model=list[MarketQuote])
def market_quotes(symbols: str = Query(default="", max_length=300)):
    """Bulk delayed/historical quotes with timestamps and error/status flags.

    Accepts a comma-separated list of allowed NSE/BSE symbols (empty = all).
    Never returns fabricated live prices: sample fallback is clearly labelled
    with `is_sample=True` and `data_error`.
    """
    requested = [s.strip().upper() for s in symbols.split(",") if s.strip()]
    selected = requested if requested else list(ALLOWED_SYMBOLS.keys())
    selected = [s for s in dict.fromkeys(selected) if s in ALLOWED_SYMBOLS][:20]
    market = get_market_quotes(selected, "1mo")
    out: list[MarketQuote] = []
    for symbol in selected:
        yahoo, name = ALLOWED_SYMBOLS[symbol]
        info = _quote_info_from_data(market[symbol]) if symbol in market else {}
        price = info.get("price")
        prev = info.get("previous_close")
        change = q2(price - prev) if price is not None and prev is not None else None
        change_pct = (
            round(float((change / prev) * Decimal("100")), 2)
            if change is not None and prev and prev > ZERO else None
        )
        out.append(MarketQuote(
            symbol=symbol,
            name=name,
            exchange="NSE" if ".NS" in yahoo else "BSE",
            price=price,
            previous_close=prev,
            change=change,
            change_pct=change_pct,
            as_of=info.get("as_of"),
            delayed=True,
            is_sample=bool(info.get("is_sample", False)),
            data_source=info.get("data_source"),
            data_error=info.get("data_error"),
        ))
    return out


# ---------------------------------------------------------------------------
# Reset
# ---------------------------------------------------------------------------

@router.post("/reset", response_model=PortfolioExtendedOut)
def reset_game(
    payload: GameResetRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Reset the virtual game account (requires confirm=True)."""
    if not payload.confirm:
        raise HTTPException(status_code=400, detail="Reset requires confirm=true.")

    account = _get_account(db, current_user.id)
    if account is None:
        raise HTTPException(status_code=400, detail="No game account to reset.")

    rem = remaining_money(db, current_user.id)
    available = q2(rem["available_after_commitments"])
    settings = _get_or_create_settings(db, current_user.id)

    with db.begin_nested():
        for h in db.scalars(select(GameHolding).where(GameHolding.user_id == current_user.id)).all():
            db.delete(h)
        db.query(GameTrade).filter(GameTrade.user_id == current_user.id).delete(synchronize_session=False)

        account.cash = available
        account.starting_balance = available
        account.remaining_money_at_init = available
        account.expense_plan_version = settings.expense_plan_version or 0
        account.game_initialized = True
        account.initialized_at = _utcnow()
        account.last_plan_check = _utcnow()
        db.add(account)

        settings.game_balance_initialized_from = available
        settings.last_plan_version_seen = settings.expense_plan_version or 0
        settings.last_reset_at = _utcnow()
        db.add(settings)

        log_action(db, current_user.id, "game_reset", "game_accounts", account.id,
                   {"reset_to": str(available), "is_virtual": True})

    db.commit()
    db.refresh(account)
    return _initialize_and_portfolio(current_user, db)


# ---------------------------------------------------------------------------
# Chatbot (Mayura + Prism)
# ---------------------------------------------------------------------------

@router.post("/chat", response_model=GameChatResponse)
def game_chat(
    payload: GameChatRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Game-only financial learning chatbot inside Invest & Learn.

    Decision tree: Mayura source translation → Sarvam Prism intent + advice
    guardrail → Python-computed verified game facts → Sarvam 105B grounded
    explanation → Mayura target translation.  Educational only; never trades.
    """
    from app.ai.game_tutor import respond as game_respond

    result = game_respond(db, current_user.id, payload.message, payload.language)
    return GameChatResponse(**result)


@router.post("/chat/translate", dependencies=[Depends(ai_rate_limit)])
def game_translate(payload: GameTranslateRequest, current_user: User = Depends(get_current_user)):
    """Translate a financial explanation using Mayura (server-side only)."""
    from app.ai.mayura import translate
    res = translate(
        payload.input,
        source_language_code=payload.source_language_code,
        target_language_code=payload.target_language_code,
        mode=payload.mode,
    )
    return {
        "translated_text": res.get("translated_text"),
        "source_language_code": res.get("source_language_code"),
        "target_language_code": res.get("target_language_code"),
        "model": res.get("model"),
        "error": res.get("error"),
        "applied": res.get("applied", False),
    }


# ---------------------------------------------------------------------------
# Expense plan version bump (called by budget/payment APIs)
# ---------------------------------------------------------------------------

@router.post("/expense-plan/version/bump", dependencies=[Depends(rate_limit())])
def bump_expense_plan_version_endpoint(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Called when the user modifies their budget or planned payments.
    Increments the expense-plan version so the game can detect the change
    on next launch."""
    new_version = _bump_expense_plan_version(db, current_user.id)
    db.commit()
    return {"expense_plan_version": new_version, "is_virtual": True}
