"""Kanjoos Pocket AI — FastAPI application entrypoint."""

from contextlib import asynccontextmanager
from decimal import Decimal

import fastapi.routing as fastapi_routing
from pathlib import Path

from fastapi import FastAPI
from fastapi.encoders import jsonable_encoder as _base_jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.database.base import q2


def _decimal_safe_jsonable_encoder(obj, **kwargs):
    """Serialize Decimal monetary values as 2-decimal strings (never lossy JSON floats)."""
    kwargs.setdefault("custom_encoder", {Decimal: lambda value: f"{q2(value):.2f}"})
    return _base_jsonable_encoder(obj, **kwargs)


fastapi_routing.jsonable_encoder = _decimal_safe_jsonable_encoder

from app.api import (
    ai, auth, budgets, dashboard, game_trading, learning, ml, payments, pocket_strength,
    qr_payments, reports, savings, settings as settings_api, wallet,
)
from app.core.config import get_settings
from app.database import init_db
from app.services.content import CATEGORY_ICONS, EXPENSE_CATEGORIES, INCOME_CATEGORIES, seed_quizzes
from app.services.demo import ensure_demo_user
from app.models.entities import Category


def seed_reference_data() -> None:
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        for name in EXPENSE_CATEGORIES:
            if db.query(Category).filter(Category.user_id.is_(None), Category.name == name, Category.kind == "expense").first() is None:
                db.add(Category(user_id=None, name=name, kind="expense", icon=CATEGORY_ICONS.get(name, "wallet"), is_system=True))
        for name in INCOME_CATEGORIES:
            if db.query(Category).filter(Category.user_id.is_(None), Category.name == name, Category.kind == "income").first() is None:
                db.add(Category(user_id=None, name=name, kind="income", icon=CATEGORY_ICONS.get(name, "coins"), is_system=True))
        db.commit()
        seed_quizzes(db)
        ensure_demo_user(db)
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    seed_reference_data()
    yield


app_settings = get_settings()
app = FastAPI(
    title="Kanjoos Pocket AI",
    description="AI-powered personal money manager and financial literacy platform (tracking wallet, not a bank).",
    version="1.0.0",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=app_settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

for router in (
    auth.router, dashboard.router, wallet.router, budgets.router, payments.router,
    qr_payments.router, pocket_strength.router, savings.router, learning.router,
    game_trading.router, ai.router, ml.router, reports.router, settings_api.router,
):
    app.include_router(router)


@app.get("/health", tags=["system"])
def health():
    return {
        "status": "ok", "app": app_settings.app_name,
        "sarvam_configured": app_settings.sarvam_configured,
        "demo_account": "fictional sample student account",
        "tracking_wallet_only": True,
    }


@app.exception_handler(Exception)
async def unhandled_exception_handler(_, exc: Exception):
    return JSONResponse(status_code=500, content={"detail": "An unexpected server error occurred.", "error_type": type(exc).__name__})


# Serve the built frontend (phone/standalone mode) when frontend_dist is present next to the repo root.
_FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend_dist"
if _FRONTEND_DIST.is_dir():
    _assets = _FRONTEND_DIST / "assets"
    if _assets.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets)), name="assets")
    _icons = _FRONTEND_DIST / "icons"
    if _icons.is_dir():
        app.mount("/icons", StaticFiles(directory=str(_icons)), name="icons")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa_fallback(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            return JSONResponse(status_code=404, content={"detail": "Not found"})
        candidate = (_FRONTEND_DIST / full_path).resolve()
        if full_path and candidate.is_file() and _FRONTEND_DIST.resolve() in candidate.parents:
            return FileResponse(str(candidate))
        return FileResponse(str(_FRONTEND_DIST / "index.html"))
