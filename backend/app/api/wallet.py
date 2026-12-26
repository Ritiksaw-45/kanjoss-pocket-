from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import ensure_owner, log_action
from app.core.rate_limit import rate_limit
from app.core.security import get_current_user
from app.database import get_db
from app.financial.engine import wallet_summary
from app.models.entities import Transaction, User
from app.schemas.models import TransactionCreate, TransactionOut, TransactionUpdate
from app.services.notifications import evaluate_alerts

router = APIRouter(prefix="/api", tags=["wallet"])


@router.get("/wallet")
def get_wallet(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return wallet_summary(db, current_user.id)


@router.get("/wallet/history")
def wallet_history(
    q: str | None = None,
    category: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    type: str = Query(default="all", pattern="^(all|income|expense)$"),
    sort: str = Query(default="date_desc", pattern="^(date_desc|date_asc|amount_desc|amount_asc)$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = select(Transaction).where(Transaction.user_id == current_user.id)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Transaction.description.ilike(like), Transaction.category.ilike(like), Transaction.notes.ilike(like)))
    if category and category != "all":
        stmt = stmt.where(Transaction.category == category)
    if date_from:
        stmt = stmt.where(Transaction.date >= date_from)
    if date_to:
        stmt = stmt.where(Transaction.date <= date_to)
    if type != "all":
        stmt = stmt.where(Transaction.type == type)
    order = {
        "date_desc": (Transaction.date.desc(), Transaction.id.desc()),
        "date_asc": (Transaction.date.asc(), Transaction.id.asc()),
        "amount_desc": (Transaction.amount.desc(), Transaction.date.desc()),
        "amount_asc": (Transaction.amount.asc(), Transaction.date.desc()),
    }[sort]
    rows = db.scalars(stmt.order_by(*order)).all()
    totals = db.execute(
        select(Transaction.type, func.sum(Transaction.amount))
        .where(Transaction.user_id == current_user.id)
        .group_by(Transaction.type)
    ).all()
    t = {r[0]: str(r[1]) for r in totals}
    return {
        "items": [TransactionOut.model_validate(r) for r in rows],
        "total": len(rows),
        "summary": {"income": t.get("income", "0.00"), "expense": t.get("expense", "0.00")},
    }


@router.post("/transactions", response_model=TransactionOut, status_code=status.HTTP_201_CREATED, dependencies=[Depends(rate_limit())])
def create_transaction(payload: TransactionCreate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    tx = Transaction(
        user_id=current_user.id, amount=payload.amount, type=payload.type,
        category=payload.category.strip(), date=payload.date or date.today(),
        description=payload.description.strip(), payment_method=payload.payment_method.strip() or "Cash",
        notes=payload.notes,
    )
    db.add(tx)
    db.commit()
    db.refresh(tx)
    log_action(db, current_user.id, "create_transaction", "transactions", tx.id)
    evaluate_alerts(db, current_user.id)
    return TransactionOut.model_validate(tx)


@router.patch("/transactions/{tx_id}", response_model=TransactionOut)
def update_transaction(tx_id: int, payload: TransactionUpdate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    tx = db.get(Transaction, tx_id)
    ensure_owner(tx, current_user.id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        if isinstance(value, str):
            value = value.strip()
        setattr(tx, field, value)
    db.commit()
    db.refresh(tx)
    log_action(db, current_user.id, "update_transaction", "transactions", tx.id)
    evaluate_alerts(db, current_user.id)
    return TransactionOut.model_validate(tx)


@router.delete("/transactions/{tx_id}")
def delete_transaction(tx_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    tx = db.get(Transaction, tx_id)
    ensure_owner(tx, current_user.id)
    db.delete(tx)
    db.commit()
    log_action(db, current_user.id, "delete_transaction", "transactions", tx_id)
    return {"ok": True, "wallet": wallet_summary(db, current_user.id)}
