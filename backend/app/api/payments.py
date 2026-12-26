import calendar
from datetime import date, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import ensure_owner, log_action
from app.api.game_trading import _bump_expense_plan_version
from app.core.rate_limit import rate_limit
from app.core.security import get_current_user
from app.database import get_db
from app.financial.engine import payment_summary
from app.models.entities import PlannedPayment, Transaction, User
from app.models.entities import utcnow
from app.schemas.models import MarkPaidRequest, PaymentCreate, PaymentOut, PaymentUpdate
from app.services.notifications import evaluate_alerts

router = APIRouter(prefix="/api", tags=["payments"])


def _next_due(due: date, frequency: str) -> date:
    if frequency == "weekly":
        return due + timedelta(days=7)
    year = due.year + (due.month // 12)
    month = (due.month % 12) + 1
    day = min(due.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


@router.get("/payments")
def list_payments(
    status_filter: str | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = select(PlannedPayment).where(PlannedPayment.user_id == current_user.id)
    if status_filter in ("planned", "paid"):
        stmt = stmt.where(PlannedPayment.status == status_filter)
    rows = db.scalars(stmt.order_by(PlannedPayment.due_date.asc(), PlannedPayment.id.asc())).all()
    return {
        "items": [PaymentOut.model_validate(r) for r in rows],
        "summary": payment_summary(db, current_user.id),
    }


@router.post("/payments", response_model=PaymentOut, status_code=status.HTTP_201_CREATED, dependencies=[Depends(rate_limit())])
def create_payment(payload: PaymentCreate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    payment = PlannedPayment(
        user_id=current_user.id, title=payload.title.strip(), amount=payload.amount,
        category=payload.category.strip() or "Other", due_date=payload.due_date,
        frequency=payload.frequency, description=payload.description, status="planned",
    )
    db.add(payment)
    db.commit()
    db.refresh(payment)
    log_action(db, current_user.id, "create_payment", "planned_payments", payment.id)
    evaluate_alerts(db, current_user.id)
    _bump_expense_plan_version(db, current_user.id)
    return PaymentOut.model_validate(payment)


@router.patch("/payments/{payment_id}", response_model=PaymentOut)
def update_payment(payment_id: int, payload: PaymentUpdate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    payment = db.get(PlannedPayment, payment_id)
    ensure_owner(payment, current_user.id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(payment, field, value.strip() if isinstance(value, str) else value)
    db.commit()
    db.refresh(payment)
    log_action(db, current_user.id, "update_payment", "planned_payments", payment.id)
    _bump_expense_plan_version(db, current_user.id)
    return PaymentOut.model_validate(payment)


@router.delete("/payments/{payment_id}")
def delete_payment(payment_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    payment = db.get(PlannedPayment, payment_id)
    ensure_owner(payment, current_user.id)
    db.delete(payment)
    db.commit()
    log_action(db, current_user.id, "delete_payment", "planned_payments", payment_id)
    _bump_expense_plan_version(db, current_user.id)
    return {"ok": True, "summary": payment_summary(db, current_user.id)}


@router.post("/payments/{payment_id}/mark-paid")
def mark_paid(
    payment_id: int,
    payload: MarkPaidRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Mark a planned payment as paid, with reviewable linked-expense creation.

    Double counting is prevented because: (1) paid payments are excluded from the
    unpaid commitment reserve, and (2) at most one linked expense transaction exists
    per payment (linked_transaction_id guard + paid status guard).
    """
    payment = db.get(PlannedPayment, payment_id)
    ensure_owner(payment, current_user.id)
    if payment.status == "paid":
        raise HTTPException(status_code=409, detail="This payment is already marked as paid; no duplicate deduction was made")

    tx = None
    if payload.create_transaction and payment.linked_transaction_id is None:
        tx = Transaction(
            user_id=current_user.id, amount=payment.amount, type="expense",
            category=payment.category, date=date.today(),
            description=f"Paid planned payment: {payment.title}",
            payment_method="Planned payment",
            notes=f"Linked to planned payment #{payment.id}",
        )
        db.add(tx)
        db.flush()
        payment.linked_transaction_id = tx.id
    payment.status = "paid"
    payment.paid_at = utcnow()

    next_payment = None
    if payment.frequency in ("weekly", "monthly"):
        next_payment = PlannedPayment(
            user_id=current_user.id, title=payment.title, amount=payment.amount,
            category=payment.category, due_date=_next_due(payment.due_date, payment.frequency),
            frequency=payment.frequency, description=payment.description, status="planned",
        )
        db.add(next_payment)

    db.commit()
    db.refresh(payment)
    if tx:
        db.refresh(tx)
    log_action(db, current_user.id, "mark_paid", "planned_payments", payment.id,
               {"create_transaction": payload.create_transaction, "linked_transaction_id": payment.linked_transaction_id})
    _bump_expense_plan_version(db, current_user.id)
    return {
        "payment": PaymentOut.model_validate(payment),
        "transaction_created": tx is not None,
        "transaction": tx,
        "reserve_released": str(payment.amount),
        "next_payment": PaymentOut.model_validate(next_payment) if next_payment else None,
    }
