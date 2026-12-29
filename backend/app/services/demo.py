"""Clearly labelled fictional demo student account — completely isolated from real users."""

import json
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_password
from app.database.base import q2
from app.financial.engine import get_preferences, pocket_strength, record_pocket_history
from app.models.entities import (
    AIConversation, AIMessage, AuditLog, Budget, BudgetCategory, Category,
    GameAccount, GameHolding, GamePortfolioSnapshot, GameSettings, GameTrade, GameWatchlist,
    GoalContribution, LearningProgress, MLModelArtifact, Notification, PlannedPayment,
    PocketStrengthHistory, QuizAttempt, SavingsGoal, Transaction, User,
    UserPreference, VirtualGameHistory, VirtualGameSession, VirtualPortfolio, WalletAccount,
)
from app.services import qr_payments as qr_service
from app.services.content import GAME_SCENARIOS
from app.services.notifications import evaluate_alerts

DEMO_LABEL = "FICTIONAL SAMPLE STUDENT ACCOUNT — FOR DEMONSTRATION ONLY"
DEMO_ACCOUNT_PASSWORD = "DemoStudent@2026"
DEMO_QR_ACCOUNTS = (
    {
        "label": "FICTIONAL DEMO A — student sender",
        "name": "Aarav (Demo A)",
        "email": "demoA@kanjoospocket.local",
        "verified_phone": "+919000000001",
        "virtual_balance": Decimal("5000.00"),
    },
    {
        "label": "FICTIONAL DEMO B — student receiver",
        "name": "Diya (Demo B)",
        "email": "demoB@kanjoospocket.local",
        "verified_phone": "+919000000002",
        "virtual_balance": Decimal("2000.00"),
    },
)


def ensure_demo_user(db: Session) -> User:
    settings = get_settings()
    user = db.scalar(select(User).where(User.email == settings.demo_email))
    if user is None:
        user = User(
            name="Aarav (Demo Student)",
            email=settings.demo_email,
            password_hash=hash_password(settings.demo_password),
            is_demo=True,
        )
        db.add(user)
        db.flush()
        db.add(UserPreference(user_id=user.id, language="en-IN", starting_balance=Decimal("2000.00")))
        db.commit()
        db.refresh(user)
        seed_demo_data(db, user)
    ensure_demo_qr_accounts(db)
    return user


def ensure_demo_qr_accounts(db: Session) -> list[User]:
    """Ensure both clearly labelled fictional QR demo accounts exist with starting virtual balances."""
    password = get_settings().demo_password or DEMO_ACCOUNT_PASSWORD
    users: list[User] = []
    for spec in DEMO_QR_ACCOUNTS:
        user = db.scalar(select(User).where(User.email == spec["email"]))
        if user is None:
            user = User(
                name=spec["name"], email=spec["email"],
                password_hash=hash_password(password), is_demo=True,
            )
            db.add(user)
            db.flush()
        profile = qr_service.get_or_create_profile(
            db, user.id, spec["virtual_balance"], spec["verified_phone"]
        )
        if not profile.is_simulated:
            profile.is_simulated = True
        users.append(user)
    db.commit()
    return users


def _clear_user_data(db: Session, user_id: int) -> None:
    for model in (
        AIMessage, AIConversation, AuditLog, Notification, QuizAttempt, LearningProgress,
        VirtualGameHistory, VirtualGameSession, VirtualPortfolio, PocketStrengthHistory,
        GoalContribution, SavingsGoal, PlannedPayment, BudgetCategory, Budget,
        Transaction, Category, UserPreference, WalletAccount, MLModelArtifact,
        GameAccount, GameSettings, GameHolding, GameTrade, GameWatchlist, GamePortfolioSnapshot,
    ):
        db.query(model).filter(model.user_id == user_id).delete(synchronize_session="fetch")
    db.commit()
    db.expire_all()


def reset_demo_data(db: Session) -> User:
    user = ensure_demo_user(db)
    _clear_user_data(db, user.id)
    demo_qr_users = ensure_demo_qr_accounts(db)
    qr_service.purge_user_payment_data(db, [user.id] + [u.id for u in demo_qr_users])
    for spec, account in zip(DEMO_QR_ACCOUNTS, demo_qr_users):
        profile = qr_service.get_or_create_profile(
            db, account.id, spec["virtual_balance"], spec["verified_phone"]
        )
        profile.virtual_balance = q2(spec["virtual_balance"])
        profile.verified_phone = spec["verified_phone"]
        profile.is_simulated = True
    db.commit()
    db.expire_all()
    # Another request can lazily insert preferences/wallet while reset is in flight;
    # get-or-create instead of blind inserts keeps repeat/concurrent resets deterministic.
    prefs = db.scalar(select(UserPreference).where(UserPreference.user_id == user.id))
    if prefs is None:
        db.add(UserPreference(user_id=user.id, language="en-IN", starting_balance=Decimal("2000.00")))
    else:
        prefs.language = "en-IN"
        prefs.starting_balance = q2(Decimal("2000.00"))
    wallet = db.scalar(select(WalletAccount).where(WalletAccount.user_id == user.id))
    if wallet is None:
        db.add(WalletAccount(user_id=user.id, account_kind="tracked", opening_balance=Decimal("2000.00"), currency="INR"))
    else:
        wallet.opening_balance = q2(Decimal("2000.00"))
    db.commit()
    seed_demo_data(db, user)
    return user


def seed_demo_data(db: Session, user: User) -> None:
    today = date.today()
    d = lambda n: today - timedelta(days=n)  # noqa: E731
    uid = user.id

    # 16 fictional expenses give the personal spending model enough history for
    # silhouette-selected clusters, an OLS trend and a description classifier, while
    # keeping the documented wallet/budget totals unchanged (extra expenses are
    # offset by the allowance and budget limit).
    db.add_all([
        Transaction(user_id=uid, amount=Decimal("9400.00"), type="income", category="Allowance",
                    date=d(20), description="Monthly student allowance (FICTIONAL SAMPLE)", payment_method="UPI"),
        Transaction(user_id=uid, amount=Decimal("450.00"), type="expense", category="Food",
                    date=d(19), description="College canteen lunch (SAMPLE)", payment_method="UPI"),
        Transaction(user_id=uid, amount=Decimal("60.00"), type="expense", category="Food",
                    date=d(18), description="Hostel mess tea (SAMPLE)", payment_method="Cash"),
        Transaction(user_id=uid, amount=Decimal("800.00"), type="expense", category="Travel",
                    date=d(17), description="Monthly bus pass (SAMPLE)", payment_method="UPI"),
        Transaction(user_id=uid, amount=Decimal("120.00"), type="expense", category="Travel",
                    date=d(16), description="Auto rickshaw to library (SAMPLE)", payment_method="Cash"),
        Transaction(user_id=uid, amount=Decimal("180.00"), type="expense", category="Food",
                    date=d(15), description="Canteen dinner (SAMPLE)", payment_method="UPI"),
        Transaction(user_id=uid, amount=Decimal("650.00"), type="expense", category="Food",
                    date=d(13), description="Groceries with roommates (SAMPLE)", payment_method="Card"),
        Transaction(user_id=uid, amount=Decimal("240.00"), type="expense", category="Travel",
                    date=d(12), description="Train ticket home (SAMPLE)", payment_method="UPI"),
        Transaction(user_id=uid, amount=Decimal("95.00"), type="expense", category="Shopping",
                    date=d(11), description="Notebook refill (SAMPLE)", payment_method="UPI"),
        Transaction(user_id=uid, amount=Decimal("900.00"), type="expense", category="Education",
                    date=d(10), description="Semester textbook (SAMPLE)", payment_method="UPI"),
        Transaction(user_id=uid, amount=Decimal("55.00"), type="expense", category="Food",
                    date=d(9), description="Canteen coffee (SAMPLE)", payment_method="Cash"),
        Transaction(user_id=uid, amount=Decimal("350.00"), type="expense", category="Entertainment",
                    date=d(7), description="Weekend movie (SAMPLE)", payment_method="Cash"),
        Transaction(user_id=uid, amount=Decimal("300.00"), type="expense", category="Entertainment",
                    date=d(6), description="Concert ticket (SAMPLE)", payment_method="Card"),
        Transaction(user_id=uid, amount=Decimal("210.00"), type="expense", category="Education",
                    date=d(5), description="Online course subscription (SAMPLE)", payment_method="UPI"),
        Transaction(user_id=uid, amount=Decimal("420.00"), type="expense", category="Shopping",
                    date=d(4), description="Notebook and stationery (SAMPLE)", payment_method="UPI"),
        Transaction(user_id=uid, amount=Decimal("280.00"), type="expense", category="Food",
                    date=d(2), description="Coffee and snacks (SAMPLE)", payment_method="Cash"),
        Transaction(user_id=uid, amount=Decimal("140.00"), type="expense", category="Food",
                    date=d(1), description="Lunch with friends (SAMPLE)", payment_method="UPI"),
    ])

    month_start = today.replace(day=1)
    if today.month == 12:
        month_end = today.replace(day=31)
    else:
        month_end = (today.replace(day=1) + timedelta(days=32)).replace(day=1) - timedelta(days=1)
    budget = Budget(
        user_id=uid, period="monthly", period_start=month_start, period_end=month_end,
        total_limit=Decimal("11400.00"),
    )
    budget.category_limits = [
        BudgetCategory(user_id=uid, category="Food", limit_amount=Decimal("3000.00")),
        BudgetCategory(user_id=uid, category="Travel", limit_amount=Decimal("1500.00")),
        BudgetCategory(user_id=uid, category="Education", limit_amount=Decimal("2500.00")),
        BudgetCategory(user_id=uid, category="Shopping", limit_amount=Decimal("1500.00")),
        BudgetCategory(user_id=uid, category="Entertainment", limit_amount=Decimal("1000.00")),
    ]
    db.add(budget)

    db.add_all([
        PlannedPayment(user_id=uid, title="College library fee (SAMPLE)", amount=Decimal("1000.00"),
                       category="Education", due_date=today + timedelta(days=5), frequency="one_time",
                       description="Fictional upcoming fee for demo", status="planned"),
        PlannedPayment(user_id=uid, title="Internet bill (SAMPLE)", amount=Decimal("500.00"),
                       category="Other", due_date=today + timedelta(days=11), frequency="monthly",
                       description="Fictional recurring bill for demo", status="planned"),
        SavingsGoal(user_id=uid, name="New books (SAMPLE)", target_amount=Decimal("3000.00"),
                    current_saved=Decimal("1200.00"), target_date=today + timedelta(days=90),
                    description="Fictional savings goal"),
        SavingsGoal(user_id=uid, name="Emergency buffer (SAMPLE)", target_amount=Decimal("5000.00"),
                    current_saved=Decimal("800.00"), target_date=today + timedelta(days=180),
                    description="Fictional emergency savings"),
        VirtualPortfolio(user_id=uid, cash=Decimal("10000.00"), starting_balance=Decimal("10000.00"),
                         holdings_json="[]"),
    ])
    db.flush()

    goal = db.scalars(select(SavingsGoal).where(SavingsGoal.user_id == uid).order_by(SavingsGoal.id)).first()
    if goal:
        db.add(GoalContribution(user_id=uid, goal_id=goal.id, amount=Decimal("700.00"), note="Sample contribution"))
        db.add(GoalContribution(user_id=uid, goal_id=goal.id, amount=Decimal("500.00"), note="Sample contribution"))

    session = VirtualGameSession(
        user_id=uid, difficulty="beginner", starting_allowance=Decimal("5000.00"),
        remaining_balance=Decimal("5000.00"), spent=Decimal("0.00"), status="active",
        scenarios_json=json.dumps(GAME_SCENARIOS["beginner"]), decisions_json="[]",
    )
    db.add(session)
    db.add(LearningProgress(user_id=uid, item_type="lesson", item_id="uptrend", completed=True))
    db.add(Notification(
        user_id=uid, title=DEMO_LABEL,
        message="All balances, transactions and goals in this account are fictional sample data. Use 'Reset demo data' in Settings to restore the scenario.",
        type="demo",
    ))
    db.commit()
    evaluate_alerts(db, uid)
    get_preferences(db, uid)
    record_pocket_history(db, uid, pocket_strength(db, uid))
