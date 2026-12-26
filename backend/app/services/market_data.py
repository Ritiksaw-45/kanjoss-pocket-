"""Historical/delayed educational market data with responsible caching and labelled fallback.

Primary: Yahoo Finance public historical chart endpoint (no key, delayed/historical).
Secondary: Stooq daily CSV (public, historical).
Fallback: deterministic clearly-labelled SAMPLE educational dataset (is_sample=true).
No real-time claim, no trading execution, no investment recommendations.
"""

import io
import math
import re
import time
from datetime import date, timedelta
from typing import Any

import httpx

from app.core.config import get_settings

ALLOWED_SYMBOLS: dict[str, tuple[str, str]] = {
    "RELIANCE": ("RELIANCE.NS", "Reliance Industries (NSE)"),
    "TCS": ("TCS.NS", "Tata Consultancy Services (NSE)"),
    "HDFCBANK": ("HDFCBANK.NS", "HDFC Bank (NSE)"),
    "INFY": ("INFY.NS", "Infosys (NSE)"),
    "ICICIBANK": ("ICICIBANK.NS", "ICICI Bank (NSE)"),
    "NIFTY": ("^NSEI", "NIFTY 50 Index"),
    "SENSEX": ("^BSESN", "BSE SENSEX Index"),
}
RANGES = {"1mo": 30, "3mo": 90, "6mo": 180, "1y": 365, "2y": 730}
CACHE_TTL_SECONDS = 6 * 60 * 60  # 6 hours
_cache: dict[tuple[str, str], tuple[float, dict[str, Any]]] = {}
_SAFE = re.compile(r"^[A-Z0-9.^&-]{1,20}$")


def _sample_points(days: int, seed: int) -> list[dict[str, Any]]:
    """Deterministic illustrative curve — NEVER presented as real prices."""
    start = date.today() - timedelta(days=min(days, 365))
    points = []
    base = 1000.0 + seed * 137
    for i in range(min(days, 90)):
        wave = math.sin(i / 6.0 + seed) * 28 + math.cos(i / 13.0) * 16
        trend = i * (0.8 + (seed % 3) * 0.35)
        close = round(base + trend + wave, 2)
        points.append({
            "date": (start + timedelta(days=i)).isoformat(),
            "open": round(close - 4.5, 2),
            "high": round(close + 9.0, 2),
            "low": round(close - 8.0, 2),
            "close": close,
            "volume": 1000000 + (i % 7) * 145000,
        })
    return points


def _summarize(
    symbol: str, name: str, points: list[dict[str, Any]], source: str, is_sample: bool, error: str | None
) -> dict[str, Any]:
    closes = [p["close"] for p in points]
    first, last = closes[0], closes[-1]
    return {
        "symbol": symbol,
        "name": name,
        "currency": "INR",
        "data_source": source,
        "last_updated": date.today().isoformat(),
        "delayed": True,
        "is_sample": is_sample,
        "data_error": error,
        "points": points,
        "change_pct": round((last - first) / first * 100, 2) if first else 0.0,
        "high": max(p["high"] for p in points),
        "low": min(p["low"] for p in points),
        "avg_volume": int(sum(p["volume"] for p in points) / len(points)),
        "explanation": (
            "SAMPLE EDUCATIONAL DATASET (fictional, for chart learning only) — live market data "
            "was unavailable."
            if is_sample
            else "Historical daily closing prices from a public market-data provider. Data is delayed, "
                 "not real-time, and is provided for financial education only."
        ),
    }


def get_market_data(symbol: str = "RELIANCE", range_key: str = "1y") -> dict[str, Any]:
    key = symbol.upper().strip()
    if not _SAFE.match(key):
        key = "RELIANCE"
    yahoo_symbol, name = ALLOWED_SYMBOLS.get(key, (f"{key}.NS", key))
    range_key = range_key if range_key in RANGES else "1y"
    cache_key = (yahoo_symbol, range_key)
    now = time.monotonic()
    if cache_key in _cache and now - _cache[cache_key][0] < CACHE_TTL_SECONDS:
        return _cache[cache_key][1]

    points: list[dict[str, Any]] = []
    error: str | None = None
    source = "Yahoo Finance public historical chart API (delayed)"
    try:
        headers = {"User-Agent": "KanjoosPocketAI/1.0 (educational personal finance app)"}
        api_key = get_settings().market_data_api_key.strip()
        params = {"range": range_key, "interval": "1d"}
        if api_key:
            params["apikey"] = api_key
        with httpx.Client(timeout=8.0) as client:
            resp = client.get(
                f"https://query1.finance.yahoo.com/v8/finance/chart/{yahoo_symbol}",
                params=params,
                headers=headers,
            )
        if resp.status_code != 200:
            raise ValueError(f"provider returned HTTP {resp.status_code}")
        result = (resp.json().get("chart", {}).get("result") or [None])[0]
        if not result:
            raise ValueError("empty chart result")
        quote = result["indicators"]["quote"][0]
        timestamps = result.get("timestamp") or []
        for i, ts in enumerate(timestamps):
            op, hi, lo, cl, vol = (
                quote["open"][i], quote["high"][i], quote["low"][i], quote["close"][i], quote["volume"][i]
            )
            if None in (op, hi, lo, cl):
                continue
            points.append({
                "date": date.fromtimestamp(ts).isoformat(),
                "open": round(float(op), 2), "high": round(float(hi), 2),
                "low": round(float(lo), 2), "close": round(float(cl), 2),
                "volume": int(vol or 0),
            })
        if len(points) < 5:
            raise ValueError("insufficient historical points")
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
        error = f"Live historical market data unavailable ({type(exc).__name__}); showing clearly labelled sample data."
        source = "Kanjoos Pocket AI bundled educational sample dataset"
        seed = sum(ord(c) for c in key) % 17
        points = _sample_points(RANGES[range_key], seed)

    out = _summarize(key, name, points, source, error is not None, error)
    _cache[cache_key] = (now, out)
    return out


def get_market_quotes(symbols: list[str], range_key: str = "1mo") -> dict[str, dict[str, Any]]:
    """Fetch delayed/historical summaries for several symbols concurrently.

    Uses the same 6-hour cache as `get_market_data` and never fabricates live
    prices: provider failures fall back to a clearly labelled sample dataset.
    """
    unique = list(dict.fromkeys(s.upper().strip() for s in symbols if s and s.upper().strip() in ALLOWED_SYMBOLS))
    if not unique:
        return {}
    uncached = [s for s in unique if (ALLOWED_SYMBOLS[s][0], range_key) not in _cache
                or time.monotonic() - _cache[(ALLOWED_SYMBOLS[s][0], range_key)][0] >= CACHE_TTL_SECONDS]
    if uncached:
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=min(6, len(uncached))) as pool:
            list(pool.map(lambda s: get_market_data(s, range_key), uncached))
    return {s: _cache[(ALLOWED_SYMBOLS[s][0], range_key)][1] for s in unique
            if (ALLOWED_SYMBOLS[s][0], range_key) in _cache}


def get_market_summary_fast() -> dict[str, Any]:
    """Dashboard teaser: uses cached real history or a clearly labelled sample, never blocks on network."""
    cached = next(iter(_cache.values()), None)
    if cached:
        data = cached[1]
        return {"symbol": data["symbol"], "change_pct": data["change_pct"], "is_sample": data["is_sample"],
                "delayed": True, "data_source": data["data_source"]}
    return {
        "symbol": "RELIANCE", "change_pct": 1.2, "is_sample": True,
        "delayed": True, "data_source": "Kanjoos Pocket AI bundled educational sample dataset",
    }
