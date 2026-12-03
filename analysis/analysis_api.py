"""FastAPI service behind the analytics dashboard.

Run locally with::

    uvicorn analysis.analysis_api:app --reload --port 8000

Every endpoint returns ``{"status": "success", ...}`` so the frontend can use a
single response shape.
"""

from __future__ import annotations

import os
import sys
from functools import lru_cache

import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

sys.path.append(
    os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
)
from warehouse.db_connection import get_engine  # noqa: E402

from analysis.analysis_queries import (  # noqa: E402
    GET_CITIES_COMPARISON_QUERY,
    GET_CITY_HISTORY_QUERY,
    GET_CITY_PROFILES_QUERY,
    GET_CURRENT_STATUS_QUERY,
    GET_EARLY_WARNING_HOURS_QUERY,
    GET_HOURLY_PATTERN_BY_CITY_QUERY,
    GET_HOURLY_PATTERN_QUERY,
    GET_LATEST_PREDICTIONS_QUERY,
    GET_META_QUERY,
    GET_PREDICTIONS_VS_ACTUAL_QUERY,
    GET_RAIN_RESPONSE_QUERY,
    GET_RISK_DRIVERS_CURRENT_QUERY,
    GET_RISK_DRIVERS_PEAK_QUERY,
    GET_SEASONALITY_QUERY,
    GET_SOIL_VS_RISK_QUERY,
    GET_STORM_REPLAY_QUERY,
    GET_TOP_EVENTS_QUERY,
    GET_WEATHER_SIGNATURE_QUERY,
    GET_WEEKLY_TREND_QUERY,
    GET_YEARLY_TREND_QUERY,
)
from analysis.kpi_calculations import (  # noqa: E402
    build_meta,
    calculate_early_warning_stats,
    calculate_extended_kpis,
    calculate_prediction_quality,
    calculate_regional_summary,
    calculate_risk_decomposition,
    calculate_summary_kpis,
    summarize_ml_artifacts,
)

app = FastAPI(
    title="Egypt Flash Flood Analysis API",
    description="APIs for current status, historical data, and KPIs.",
    version="1.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from notifications.warn_me_service import router as warn_me_router

app.include_router(warn_me_router, prefix="/analysis")

import time as _time
from fastapi import Response as _FastAPIResponse

_RESPONSE_CACHE: dict[str, tuple[float, bytes, int]] = {}
_CACHE_TTL_SECONDS = 180.0


@app.middleware("http")
async def cache_analysis_gets(request, call_next):
    if request.method == "GET" and request.url.path.startswith("/analysis/") and not request.url.path.startswith("/analysis/warn-me"):
        key = f"{request.url.path}?{request.url.query}"
        cached = _RESPONSE_CACHE.get(key)
        now = _time.monotonic()
        if cached and (now - cached[0]) < _CACHE_TTL_SECONDS:
            return _FastAPIResponse(content=cached[1], status_code=cached[2], media_type="application/json")
        response = await call_next(request)
        if response.status_code == 200:
            body = b"".join([chunk async for chunk in response.body_iterator])
            _RESPONSE_CACHE[key] = (now, body, response.status_code)
            return _FastAPIResponse(content=body, status_code=response.status_code, media_type=response.media_type)
        return response
    return await call_next(request)


@lru_cache(maxsize=1)
def _engine():
    """Reuse one connection pool instead of building an engine per request."""

    return get_engine()


def _read(query: str, params=None) -> pd.DataFrame:
    return pd.read_sql(query, _engine(), params=params)


def _records(df: pd.DataFrame) -> list[dict]:
    """DataFrame -> JSON-safe records (NaN/NaT become null).

    ``astype(object)`` is required: assigning ``None`` into a float column keeps
    it NaN, which Starlette's JSON encoder rejects as "out of range".
    """

    clean = df.astype(object).where(pd.notnull(df), None)
    return clean.to_dict(orient="records")


def _iso(value):
    if value is None:
        return None
    return value.isoformat() if hasattr(value, "isoformat") else value


# ---------------------------------------------------------------------------
# Current state & KPIs
# ---------------------------------------------------------------------------


@app.get("/analysis/current-status")
def get_current_status():
    try:
        df = _read(GET_CURRENT_STATUS_QUERY)
        return {"status": "success", "data": _records(df)}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/history/{city}")
def get_city_history(city: str):
    try:
        df = _read(GET_CITY_HISTORY_QUERY, params=(city, city))
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))

    if df.empty:
        raise HTTPException(status_code=404, detail=f"No history found for city: {city}")

    return {
        "status": "success",
        "city": city,
        "data": _records(df),
    }


@app.get("/analysis/kpis")
def get_kpis():
    try:
        df = _read(GET_CURRENT_STATUS_QUERY)
        return {"status": "success", "kpis": calculate_summary_kpis(df)}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/kpis/extended")
def get_extended_kpis():
    """The 13 KPI cards on the dashboard's overview tab."""

    try:
        df = _read(GET_CITIES_COMPARISON_QUERY)
        predictions = _read(GET_LATEST_PREDICTIONS_QUERY)
        return {
            "status": "success",
            "kpis": calculate_extended_kpis(df, predictions),
        }
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/meta")
def get_meta():
    """Data coverage and freshness, so the dashboard never hides stale data."""

    try:
        df = _read(GET_META_QUERY)
        row = df.iloc[0].to_dict() if not df.empty else {}
        meta = _records(pd.DataFrame([build_meta(row)]))[0]
        return {"status": "success", "meta": meta}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


# ---------------------------------------------------------------------------
# Charts
# ---------------------------------------------------------------------------


@app.get("/analysis/charts/cities-overview")
def get_cities_overview():
    """City comparison, risk distribution, rainfall and terrain charts."""

    try:
        df = _read(GET_CITIES_COMPARISON_QUERY)
        records = _records(df)

        distribution: dict[str, int] = {}
        if not df.empty and "risk_level" in df.columns:
            distribution = {
                str(level): int(count)
                for level, count in df["risk_level"].value_counts().items()
            }

        return {
            "status": "success",
            "risk_distribution": distribution,
            "cities": records,
        }
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/weekly-trend")
def get_weekly_trend(days: int = Query(30, ge=7, le=90)):
    """Daily average / max risk and daily rainfall for the last ``days`` days."""

    try:
        # -(days - 1) includes exactly `days` calendar days ending at the anchor.
        df = _read(GET_WEEKLY_TREND_QUERY, params=(-(days - 1),))
        return {"status": "success", "days": days, "data": _records(df)}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/hourly-pattern")
def get_hourly_pattern(city: str | None = Query(None)):
    """Time-of-day pattern in Egypt local time (all cities or one city)."""

    try:
        if city:
            df = _read(GET_HOURLY_PATTERN_BY_CITY_QUERY, params=(city,))
        else:
            df = _read(GET_HOURLY_PATTERN_QUERY)
        return {"status": "success", "city": city, "data": _records(df)}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/rain-response")
def get_rain_response():
    """Average risk and alert rate for each 24h-rainfall bucket."""

    try:
        df = _read(GET_RAIN_RESPONSE_QUERY)
        return {"status": "success", "data": _records(df)}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/seasonality")
def get_seasonality():
    """Average rainy/alert hours per calendar month across the record."""

    try:
        df = _read(GET_SEASONALITY_QUERY)
        return {"status": "success", "data": _records(df)}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/predictions-comparison")
def get_predictions_comparison():
    """Predicted vs actual plus an honest accuracy summary."""

    try:
        df = _read(GET_PREDICTIONS_VS_ACTUAL_QUERY)
        quality = calculate_prediction_quality(df)

        meta = {
            "predictions": int(len(df)),
            "matched": int(df["actual_risk_score"].notna().sum()) if "actual_risk_score" in df else 0,
            "latest_prediction_for": _iso(df["predicted_for"].max()) if not df.empty else None,
            "earliest_prediction_for": _iso(df["predicted_for"].min()) if not df.empty else None,
            "latest_generated_at": _iso(df["generated_at"].max())
            if "generated_at" in df.columns and not df.empty
            else None,
            "model_versions": sorted(
                {str(value) for value in df.get("model_version", pd.Series(dtype=str)).dropna()}
            )
            if not df.empty
            else [],
        }

        return {
            "status": "success",
            "quality": quality,
            "meta": meta,
            "data": _records(df),
        }
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/soil-moisture-impact")
def get_soil_moisture_impact():
    """Soil moisture vs risk, sampled evenly across all rainy hours."""

    try:
        df = _read(GET_SOIL_VS_RISK_QUERY)
        return {"status": "success", "data": _records(df)}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/top-events")
def get_top_events():
    """The strongest rainy city-days in the record."""

    try:
        df = _read(GET_TOP_EVENTS_QUERY)
        return {"status": "success", "data": _records(df)}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/city-profiles")
def get_city_profiles():
    """Long-run risk profile per city (alert rate, danger hours, extremes)."""

    try:
        df = _read(GET_CITY_PROFILES_QUERY)
        return {"status": "success", "data": _records(df)}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/regional-summary")
def get_regional_summary():
    """Hydrological zone aggregation plus year-over-year storm history."""

    try:
        profiles = _read(GET_CITY_PROFILES_QUERY)
        yearly = _read(GET_YEARLY_TREND_QUERY)
        return {
            "status": "success",
            "zones": calculate_regional_summary(profiles),
            "yearly": _records(yearly),
        }
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/risk-drivers")
def get_risk_drivers():
    """Physical risk-score decomposition (Rainfall / Antecedent / Terrain)."""

    try:
        current_df = _read(GET_RISK_DRIVERS_CURRENT_QUERY)
        peaks_df = _read(GET_RISK_DRIVERS_PEAK_QUERY)
        return {
            "status": "success",
            "current": calculate_risk_decomposition(current_df),
            "peaks": calculate_risk_decomposition(peaks_df),
        }
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/storm-replay")
def get_storm_replay(city: str | None = Query(None), date: str | None = Query(None)):
    """Hourly [-36h, +36h] replay of a storm event (defaults to strongest event)."""

    try:
        target_city = city
        target_date = date
        if not target_city or not target_date:
            top_df = _read(GET_TOP_EVENTS_QUERY)
            if top_df.empty:
                return {"status": "success", "city": None, "event_date": None, "data": []}
            first = top_df.iloc[0]
            target_city = str(first["city"])
            raw_date = first["event_date"]
            target_date = raw_date.isoformat()[:10] if hasattr(raw_date, "isoformat") else str(raw_date)[:10]

        df = _read(GET_STORM_REPLAY_QUERY, params=(target_city, target_date))
        return {
            "status": "success",
            "city": target_city,
            "event_date": target_date,
            "data": _records(df),
        }
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/model-performance")
def get_model_performance():
    """Offline holdout metrics, baseline comparisons, and feature importances."""

    try:
        return {"status": "success", **summarize_ml_artifacts()}
    except Exception as exc:  # pragma: no cover - depends on model files
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/early-warning-effectiveness")
def get_early_warning_effectiveness():
    """Advance Watch lead-time statistics before Danger/Severe Danger events."""

    try:
        df = _read(GET_EARLY_WARNING_HOURS_QUERY)
        return {"status": "success", **calculate_early_warning_stats(df)}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/analysis/charts/weather-signature")
def get_weather_signature():
    """Average atmospheric conditions (humidity, pressure, wind, cloud, soil) by risk level."""

    try:
        df = _read(GET_WEATHER_SIGNATURE_QUERY)
        order = {"Safe": 0, "Watch": 1, "Danger": 2, "Severe Danger": 3}
        records = _records(df)
        records.sort(key=lambda r: order.get(r.get("risk_level"), 99))
        return {"status": "success", "data": records}
    except Exception as exc:  # pragma: no cover - depends on the live DB
        raise HTTPException(status_code=500, detail=str(exc))
