from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from fastapi import Request
from sqlalchemy import Numeric, create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.types import TypeDecorator

from app.core.config import get_settings


class Money(TypeDecorator):
    """Decimal-safe monetary column (2 decimal places, HALF_UP) for SQLite and PostgreSQL."""

    impl = Numeric
    cache_ok = True

    def __init__(self, precision: int = 14, scale: int = 2, asdecimal: bool = True, **kwargs) -> None:
        super().__init__(precision=precision, scale=scale, asdecimal=asdecimal, **kwargs)

    def process_bind_param(self, value: Any, dialect: Any) -> Any:
        if value is None:
            return None
        return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    def process_result_value(self, value: Any, dialect: Any) -> Decimal | None:
        if value is None:
            return None
        return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


class Base(DeclarativeBase):
    pass


def q2(value: Any) -> Decimal:
    """Coerce any numeric value to a 2-decimal Decimal using ROUND_HALF_UP."""
    return Decimal(str(value or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def make_engine(database_url: str | None = None) -> Engine:
    url = database_url or get_settings().database_url
    connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {}
    return create_engine(url, connect_args=connect_args, future=True)


engine: Engine = make_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


@event.listens_for(Session, "after_begin")
def _apply_rls_user_context(session: Session, _transaction: Any, connection: Any) -> None:
    """Bind each PostgreSQL transaction to the authenticated user id (defense in depth)."""
    uid = session.info.get("rls_user_id")
    if uid is None or connection.dialect.name != "postgresql":
        return
    connection.execute(text("SELECT set_config('app.current_user_id', :uid, true)"), {"uid": str(uid)})


def get_db(request: Request):
    """Per-request DB session with PostgreSQL RLS context set from the verified JWT subject."""
    db = SessionLocal()
    try:
        from app.core.security import COOKIE_SESSION, decode_token_payload

        auth = request.headers.get("authorization", "")
        token = auth[7:].strip() if auth.lower().startswith("bearer ") else request.cookies.get(COOKIE_SESSION, "")
        if token:
            try:
                payload = decode_token_payload(token)
                db.info["rls_user_id"] = payload["uid"]
            except Exception:  # noqa: BLE001 - invalid tokens are handled by get_current_user
                pass
        yield db
    finally:
        db.close()


def init_db(target_engine: Engine | None = None) -> None:
    from app import models  # noqa: F401 - register mapped classes

    Base.metadata.create_all(bind=target_engine or engine)
