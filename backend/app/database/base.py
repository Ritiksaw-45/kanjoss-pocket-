from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from sqlalchemy import Numeric, create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker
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


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db(target_engine: Engine | None = None) -> None:
    from app import models  # noqa: F401 - register mapped classes

    Base.metadata.create_all(bind=target_engine or engine)
