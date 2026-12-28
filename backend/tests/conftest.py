"""Isolated test fixtures: fresh SQLite DB per test, no network calls by default."""

import os
import tempfile
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

# Set database URL before app import so module-level engine is harmless.
os.environ["DATABASE_URL"] = "sqlite:///:memory:"
os.environ["SARVAM_API_KEY"] = "test-sarvam-key-never-sent-to-browser"
os.environ["AUTH_SECRET"] = "test-secret-32-chars-at-least-for-jwt"
os.environ["RATE_LIMIT_PER_MINUTE"] = "10000"
os.environ["AI_RATE_LIMIT_PER_MINUTE"] = "10000"
os.environ["AUTH_RATE_LIMIT_PER_MINUTE"] = "10000"

from app.core.rate_limit import _hits  # noqa: E402
from app.database import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import entities  # noqa: E402,F401
from app.services.market_data import _cache as market_cache  # noqa: E402


@pytest.fixture()
def db_engine():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    yield engine
    engine.dispose()


@pytest.fixture()
def db_session(db_engine):
    Session = sessionmaker(bind=db_engine, autoflush=False, autocommit=False, expire_on_commit=False)
    session = Session()
    try:
        yield session
    finally:
        session.close()


class CookieAwareTestClient(TestClient):
    """Mimics the browser frontend by sending the double-submit CSRF header for cookie sessions."""

    def request(self, method, url, *args, **kwargs):
        headers = dict(kwargs.get("headers") or {})
        csrf = self.cookies.get("kanjoos_csrf")
        has_auth = any(k.lower() == "authorization" for k in headers)
        has_csrf = any(k.lower() == "x-csrf-token" for k in headers)
        if csrf and str(method).upper() in ("POST", "PATCH", "PUT", "DELETE") and not has_auth and not has_csrf:
            headers["X-CSRF-Token"] = csrf
        kwargs["headers"] = headers
        return super().request(method, url, *args, **kwargs)


@pytest.fixture()
def raw_client(db_engine, db_session):
    """Plain TestClient for explicitly testing CSRF rejection."""
    _hits.clear()
    market_cache.clear()

    def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    c = TestClient(app)
    yield c
    app.dependency_overrides.clear()


@pytest.fixture()
def client(db_engine, db_session):
    _hits.clear()
    market_cache.clear()

    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    # No context manager: avoids running app lifespan (which seeds a separate DB).
    c = CookieAwareTestClient(app)
    yield c
    app.dependency_overrides.clear()


@pytest.fixture()
def register(client):
    def _register(email="student@example.com", name="Test Student", password="StrongPass@2026"):
        resp = client.post("/api/auth/register", json={"name": name, "email": email, "password": password})
        assert resp.status_code == 201, resp.text
        data = resp.json()
        return data["access_token"], {"Authorization": f"Bearer {data['access_token']}"}, data["user"]
    return _register


@pytest.fixture()
def user_headers(client, register):
    _token, headers, user = register()
    return headers, user


@pytest.fixture()
def demo_headers(client):
    resp = client.post("/api/auth/demo")
    assert resp.status_code == 200, resp.text
    data = resp.json()
    return {"Authorization": f"Bearer {data['access_token']}"}, data["user"]


class FakeHTTPResponse:
    def __init__(self, body, status_code=200):
        self._body = body
        self.status_code = status_code
        self.headers = {}
        self.text = "" if isinstance(body, dict) else str(body)

    def json(self):
        return self._body


@pytest.fixture()
def sarvam_calls(monkeypatch):
    """Intercept ONLY outbound Sarvam POSTs (SDK + httpx); pass local TestClient requests through."""
    import httpx
    from app.ai.sarvam_client import SARVAM_BASE

    calls = []
    responses = []
    original_post = httpx.Client.post
    original_request = httpx.Client.request

    def _record(self, url, *args, **kwargs):
        calls.append({"url": str(url), "headers": kwargs.get("headers", {}), "json": kwargs.get("json")})
        if responses:
            return responses.pop(0)
        return FakeHTTPResponse({})

    def fake_post(self, url, *args, **kwargs):
        if not str(url).startswith(SARVAM_BASE):
            return original_post(self, url, *args, **kwargs)
        return _record(self, url, *args, **kwargs)

    def fake_request(self, method, url, *args, **kwargs):
        if not str(url).startswith(SARVAM_BASE):
            return original_request(self, method, url, *args, **kwargs)
        return _record(self, url, *args, **kwargs)

    monkeypatch.setattr("httpx.Client.post", fake_post)
    monkeypatch.setattr("httpx.Client.request", fake_request)
    return {"calls": calls, "responses": responses}
