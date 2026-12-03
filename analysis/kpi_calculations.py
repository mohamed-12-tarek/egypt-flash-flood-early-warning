"""Pure-Python KPI calculations for the analysis API.

Keeping these functions free of SQL makes them cheap to unit test: the API hands
them DataFrames, they return dictionaries that FastAPI serialises as-is.
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import joblib
import pandas as pd

# The Spark job writes English labels; older/manual rows may still carry the
# Arabic ones.  Both spellings are treated as the same level everywhere.
LEVEL_ALIASES = {
    "safe": "Safe",
    "آمن": "Safe",
    "watch": "Watch",
    "مراقبة": "Watch",
    "danger": "Danger",
    "خطر": "Danger",
    "severe danger": "Severe Danger",
    "severe": "Severe Danger",
    "خطر شديد": "Severe Danger",
}
HIGH_RISK_LEVELS = {"Danger", "Severe Danger"}


def canonical_level(value) -> str | None:
    if not isinstance(value, str):
        return None
    return LEVEL_ALIASES.get(value.strip().lower())


def _count_levels(df: pd.DataFrame) -> dict:
    levels = df["risk_level"].map(canonical_level) if "risk_level" in df.columns else None
    counts = {"severe": 0, "danger": 0, "watch": 0, "safe": 0}
    if levels is None:
        return counts
    counts["severe"] = int((levels == "Severe Danger").sum())
    counts["danger"] = int((levels == "Danger").sum())
    counts["watch"] = int((levels == "Watch").sum())
    counts["safe"] = int((levels == "Safe").sum())
    return counts


def _numeric(df: pd.DataFrame, column: str) -> pd.Series:
    if column not in df.columns:
        return pd.Series(dtype="float64")
    return pd.to_numeric(df[column], errors="coerce")


def _max_or_zero(values: pd.Series) -> float:
    clean = values.dropna()
    return float(clean.max()) if not clean.empty else 0.0


def calculate_summary_kpis(df: pd.DataFrame) -> dict:
    """Compact four-card KPI set (kept for backwards compatibility)."""

    if df is None or df.empty:
        return {
            "total_monitored_cities": 0,
            "critical_risk_count": 0,
            "warning_risk_count": 0,
            "max_rain_24h": 0.0,
        }

    counts = _count_levels(df)
    max_rain = _max_or_zero(_numeric(df, "rain_sum_24h"))

    return {
        "total_monitored_cities": int(df["city"].nunique()) if "city" in df.columns else 0,
        "critical_risk_count": counts["severe"],
        "warning_risk_count": counts["danger"],
        "max_rain_24h": round(max_rain, 2),
    }


def _latest_prediction_per_city(predictions_df: pd.DataFrame | None) -> pd.DataFrame:
    """Guarantee one row per city, even if the caller passed the full history.

    The SQL already returns the latest row per city, but de-duplicating here
    keeps the KPI correct (and testable) regardless of the query used.
    """

    if predictions_df is None or predictions_df.empty or "city" not in predictions_df.columns:
        return pd.DataFrame()

    df = predictions_df.copy()
    if "predicted_for" in df.columns:
        df["_predicted_for"] = pd.to_datetime(df["predicted_for"], errors="coerce")
    else:
        df["_predicted_for"] = pd.NaT
    if "generated_at" in df.columns:
        df["_generated_at"] = pd.to_datetime(df["generated_at"], errors="coerce")
    else:
        df["_generated_at"] = pd.NaT

    df = df.sort_values(
        ["_predicted_for", "_generated_at"], ascending=False, na_position="last"
    )
    df = df.drop_duplicates(subset=["city"], keep="first")
    return df.drop(columns=["_predicted_for", "_generated_at"])


def calculate_extended_kpis(
    df: pd.DataFrame, predictions_df: pd.DataFrame | None = None
) -> dict:
    """The 13 KPI cards shown on the dashboard."""

    if df is None or df.empty:
        return {
            "total_monitored_cities": 0,
            "severe_danger_count": 0,
            "danger_count": 0,
            "watch_count": 0,
            "safe_count": 0,
            "avg_risk_score": 0.0,
            "highest_risk_city": None,
            "highest_risk_score": 0,
            "max_rain_24h": 0.0,
            "max_rain_72h": 0.0,
            "active_rain_cities": 0,
            "escalating_cities_count": 0,
            "predicted_high_risk_count": 0,
        }

    counts = _count_levels(df)
    risk_scores = _numeric(df, "risk_score")
    rain24 = _numeric(df, "rain_sum_24h")
    rain72 = _numeric(df, "rain_sum_72h")

    top_row = df.assign(_risk=risk_scores, _rain=rain24).sort_values(
        ["_risk", "_rain"], ascending=False, na_position="last"
    ).iloc[0]

    active_rain_cities = 0
    rain_now = _numeric(df, "avg_rainfall")
    if "city" in df.columns:
        active_rain_cities = int(df.loc[rain_now > 0, "city"].nunique())

    escalating = 0
    if "risk_delta_1h" in df.columns:
        delta = pd.to_numeric(df["risk_delta_1h"], errors="coerce")
        cities = df.loc[delta > 0, "city"] if "city" in df.columns else None
        escalating = int(cities.nunique()) if cities is not None else int((delta > 0).sum())

    latest_predictions = _latest_prediction_per_city(predictions_df)
    predicted_high = 0
    if not latest_predictions.empty and "predicted_risk_level" in latest_predictions.columns:
        predicted_levels = latest_predictions["predicted_risk_level"].map(canonical_level)
        predicted_high = int(predicted_levels.isin(HIGH_RISK_LEVELS).sum())

    return {
        "total_monitored_cities": int(df["city"].nunique()) if "city" in df.columns else 0,
        "severe_danger_count": counts["severe"],
        "danger_count": counts["danger"],
        "watch_count": counts["watch"],
        "safe_count": counts["safe"],
        "avg_risk_score": round(float(risk_scores.mean()), 1)
        if risk_scores.notna().any()
        else 0.0,
        "highest_risk_city": str(top_row["city"]) if "city" in df.columns else None,
        "highest_risk_score": int(top_row["_risk"])
        if pd.notna(top_row["_risk"])
        else 0,
        "max_rain_24h": round(_max_or_zero(rain24), 2),
        "max_rain_72h": round(_max_or_zero(rain72), 2),
        "active_rain_cities": active_rain_cities,
        "escalating_cities_count": escalating,
        "predicted_high_risk_count": predicted_high,
    }


def calculate_prediction_quality(df: pd.DataFrame | None) -> dict:
    """Accuracy of the next-hour predictions on the hours that have actuals.

    Only matched rows count: a prediction for a future hour cannot be scored
    yet.  Precision/recall are reported for "Danger or worse" and are ``None``
    when the evaluated window contains no high-risk hour at all (which is the
    honest answer for an all-safe window, rather than a misleading 100%).
    """

    empty = {
        "predictions_total": 0,
        "evaluated_pairs": 0,
        "mae_risk_score": None,
        "rmse_risk_score": None,
        "mae_rainfall_mm": None,
        "level_agreement_pct": None,
        "high_risk_pairs": 0,
        "high_risk_precision_pct": None,
        "high_risk_recall_pct": None,
    }
    if df is None or df.empty:
        return empty

    required = {"predicted_risk_score", "actual_risk_score"}
    if not required.issubset(df.columns):
        return {**empty, "predictions_total": int(len(df))}

    predicted = _numeric(df, "predicted_risk_score")
    actual = _numeric(df, "actual_risk_score")
    matched = predicted.notna() & actual.notna()

    result = {**empty, "predictions_total": int(len(df)), "evaluated_pairs": int(matched.sum())}
    if not matched.any():
        return result

    pred = predicted[matched].astype(float)
    act = actual[matched].astype(float)
    error = pred - act

    result["mae_risk_score"] = round(float(error.abs().mean()), 2)
    result["rmse_risk_score"] = round(float(math.sqrt((error**2).mean())), 2)

    if {"predicted_rainfall", "actual_rainfall"}.issubset(df.columns):
        pred_rain = _numeric(df, "predicted_rainfall")[matched]
        act_rain = _numeric(df, "actual_rainfall")[matched]
        rain_error = (pred_rain - act_rain).abs()
        result["mae_rainfall_mm"] = (
            round(float(rain_error.mean()), 3) if rain_error.notna().any() else None
        )

    if {"predicted_risk_level", "actual_risk_level"}.issubset(df.columns):
        pred_level = df.loc[matched, "predicted_risk_level"].map(canonical_level)
        act_level = df.loc[matched, "actual_risk_level"].map(canonical_level)
        both = pred_level.notna() & act_level.notna()
        if both.any():
            result["level_agreement_pct"] = round(
                100.0 * float((pred_level[both] == act_level[both]).mean()), 1
            )
            pred_high = pred_level[both].isin(HIGH_RISK_LEVELS)
            act_high = act_level[both].isin(HIGH_RISK_LEVELS)
            result["high_risk_pairs"] = int(act_high.sum())
            if int(pred_high.sum()) > 0:
                result["high_risk_precision_pct"] = round(
                    100.0 * float((pred_high & act_high).sum()) / int(pred_high.sum()), 1
                )
            if int(act_high.sum()) > 0:
                result["high_risk_recall_pct"] = round(
                    100.0 * float((pred_high & act_high).sum()) / int(act_high.sum()), 1
                )

    return result


def build_meta(row: dict, stale_after_hours: int = 24) -> dict:
    """Normalise the single-row metadata query into a JSON-friendly dict."""

    defaults = {
        "data_as_of": None,
        "history_start": None,
        "total_rows": 0,
        "monitored_cities": 0,
        "days_with_data": 0,
        "latest_prediction_for": None,
        "latest_model_version": None,
        "latest_prediction_generated_at": None,
        "hours_since_latest": None,
        "minutes_since_latest": None,
    }
    if row:
        defaults.update(row)

    meta = dict(defaults)
    hours = meta.get("hours_since_latest")
    meta["is_stale"] = bool(hours is None or hours > stale_after_hours)
    meta["stale_after_hours"] = stale_after_hours
    for key in (
        "total_rows",
        "monitored_cities",
        "days_with_data",
        "hours_since_latest",
        "minutes_since_latest",
    ):
        if meta.get(key) is not None:
            meta[key] = int(meta[key])
    for key in (
        "data_as_of",
        "history_start",
        "latest_prediction_for",
        "latest_prediction_generated_at",
    ):
        value = meta.get(key)
        if hasattr(value, "isoformat"):
            meta[key] = value.isoformat()
    return meta


# ---------------------------------------------------------------------------
# Risk explainability, hydrological zones & ML artifact summary
# ---------------------------------------------------------------------------

HYDROLOGICAL_ZONES: dict[str, str] = {
    "St_Catherine": "Sinai_Aqaba",
    "Taba": "Sinai_Aqaba",
    "Nuweiba": "Sinai_Aqaba",
    "Dahab": "Sinai_Aqaba",
    "Sharm_El_Sheikh": "Sinai_Aqaba",
    "Suez": "Red_Sea_Suez",
    "Ain_Sokhna": "Red_Sea_Suez",
    "Ras_Gharib": "Red_Sea_Suez",
    "Hurghada": "Red_Sea_Suez",
    "Safaga": "Red_Sea_Suez",
    "Quseir": "Red_Sea_Suez",
    "Marsa_Alam": "Red_Sea_Suez",
    "Sohag": "Upper_Egypt_Nile",
    "Luxor": "Upper_Egypt_Nile",
    "Aswan": "Upper_Egypt_Nile",
}

_RISK_REFS = {
    "rain_sum_1h": 15.0,
    "rain_sum_3h": 30.0,
    "rain_sum_6h": 45.0,
    "rain_sum_24h": 60.0,
    "rain_sum_72h": 80.0,
    "soil_moisture_0_to_7cm": 0.5,
    "slope_degree": 30.0,
}
_ELEVATION_REF_METERS = 1600.0


def _smooth_norm(value: float, reference: float) -> float:
    return 1.0 - math.exp(-max(0.0, value) / reference)


def calculate_risk_decomposition(df: pd.DataFrame | None) -> list[dict]:
    """Decompose risk_score into Rainfall (60%), Antecedent (25%), Terrain (15%).

    Mirrors ``spark/silver_to_gold_load.py`` so every point on the dashboard is
    explainable in terms of its physical drivers.
    """

    if df is None or df.empty:
        return []

    rows: list[dict] = []
    for _, record in df.iterrows():
        def _val(col: str) -> float:
            raw = record.get(col)
            if raw is None or pd.isna(raw):
                return 0.0
            return float(raw)

        r1 = _smooth_norm(_val("rain_sum_1h"), _RISK_REFS["rain_sum_1h"])
        r3 = _smooth_norm(_val("rain_sum_3h"), _RISK_REFS["rain_sum_3h"])
        r6 = _smooth_norm(_val("rain_sum_6h"), _RISK_REFS["rain_sum_6h"])
        r24 = _smooth_norm(_val("rain_sum_24h"), _RISK_REFS["rain_sum_24h"])
        r72 = _smooth_norm(_val("rain_sum_72h"), _RISK_REFS["rain_sum_72h"])
        soil = _smooth_norm(max(0.0, _val("soil_moisture_0_to_7cm")), _RISK_REFS["soil_moisture_0_to_7cm"])
        slope = _smooth_norm(_val("slope_degree"), _RISK_REFS["slope_degree"])
        elev_factor = math.exp(-_val("elevation") / _ELEVATION_REF_METERS)

        rainfall_hazard = 0.35 * r1 + 0.25 * r3 + 0.15 * r6 + 0.25 * r24
        antecedent = 0.60 * r72 + 0.40 * soil
        terrain = 0.70 * slope + 0.30 * elev_factor

        rainfall_pts = round(100.0 * 0.60 * rainfall_hazard, 2)
        antecedent_pts = round(100.0 * 0.25 * antecedent, 2)
        terrain_pts = round(100.0 * 0.15 * terrain, 2)
        total_pts = rainfall_pts + antecedent_pts + terrain_pts
        # Match Spark's F.round (HALF_UP) rather than Python's round-half-to-even.
        computed_score = int(min(100, max(0, math.floor(total_pts + 0.5))))

        if total_pts > 0:
            rainfall_share = round(100.0 * rainfall_pts / total_pts, 1)
            antecedent_share = round(100.0 * antecedent_pts / total_pts, 1)
            terrain_share = round(max(0.0, 100.0 - rainfall_share - antecedent_share), 1)
        else:
            rainfall_share = antecedent_share = terrain_share = 0.0

        event_time = record.get("event_time")
        event_date = record.get("event_date")
        raw_score = record.get("risk_score")
        rows.append(
            {
                "city": str(record.get("city", "")),
                "event_time": event_time.isoformat() if hasattr(event_time, "isoformat") else event_time,
                "event_date": event_date.isoformat() if hasattr(event_date, "isoformat") else event_date,
                "risk_score": int(raw_score) if pd.notna(raw_score) else computed_score,
                "computed_score": computed_score,
                "risk_level": record.get("risk_level"),
                "rain_sum_24h": round(_val("rain_sum_24h"), 2),
                "rainfall_pts": rainfall_pts,
                "antecedent_pts": antecedent_pts,
                "terrain_pts": terrain_pts,
                "rainfall_share_pct": rainfall_share,
                "antecedent_share_pct": antecedent_share,
                "terrain_share_pct": terrain_share,
            }
        )
    return rows


def calculate_regional_summary(city_profiles_df: pd.DataFrame | None) -> list[dict]:
    """Aggregate long-run city profiles into Egypt's 3 hydrological zones."""

    if city_profiles_df is None or city_profiles_df.empty or "city" not in city_profiles_df.columns:
        return []

    df = city_profiles_df.copy()
    df["zone"] = df["city"].map(HYDROLOGICAL_ZONES).fillna("Other")

    for col in ("hours", "rainy_hours", "alert_hours", "danger_hours", "max_rain_24h", "max_risk_score", "alert_rate_pct"):
        if col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0)
        else:
            df[col] = 0

    summaries: list[dict] = []
    for zone, group in df.groupby("zone", sort=False):
        total_hours = int(group["hours"].sum())
        rainy_hours = int(group["rainy_hours"].sum())
        alert_hours = int(group["alert_hours"].sum())
        danger_hours = int(group["danger_hours"].sum())
        alert_rate = round(100.0 * alert_hours / total_hours, 2) if total_hours > 0 else 0.0
        top_row = group.sort_values(["alert_rate_pct", "max_risk_score"], ascending=False).iloc[0]

        summaries.append(
            {
                "zone": str(zone),
                "cities_count": int(group["city"].nunique()),
                "total_hours": total_hours,
                "rainy_hours": rainy_hours,
                "alert_hours": alert_hours,
                "danger_hours": danger_hours,
                "alert_rate_pct": alert_rate,
                "max_rain_24h": round(float(group["max_rain_24h"].max()), 2),
                "max_risk_score": int(group["max_risk_score"].max()),
                "top_city": str(top_row["city"]),
            }
        )

    summaries.sort(key=lambda item: (-item["alert_rate_pct"], -item["danger_hours"]))
    return summaries


def _json_safe_dict(mapping: Any) -> dict[str, Any]:
    if not isinstance(mapping, dict):
        return {}
    clean: dict[str, Any] = {}
    for key, val in mapping.items():
        if isinstance(val, (str, bool, int)) or val is None:
            clean[str(key)] = val
        elif isinstance(val, float):
            clean[str(key)] = round(val, 4) if math.isfinite(val) else None
        elif isinstance(val, (dict, list)):
            clean[str(key)] = val
        elif hasattr(val, "item"):
            scalar = val.item()
            clean[str(key)] = round(scalar, 4) if isinstance(scalar, float) and math.isfinite(scalar) else scalar
    return clean


def _extract_feature_importances(pipeline: Any, top_n: int = 8) -> list[dict[str, Any]]:
    try:
        named = getattr(pipeline, "named_steps", {})
        prep = named.get("preprocessing")
        estimator = named.get("model")
        if prep is None or estimator is None or not hasattr(estimator, "feature_importances_"):
            return []
        names = list(prep.get_feature_names_out())
        importances = [float(x) for x in estimator.feature_importances_]
        if len(names) != len(importances):
            return []
        total = sum(importances) or 1.0
        ranked = sorted(zip(names, importances), key=lambda pair: -pair[1])[:top_n]
        return [
            {"feature": str(name), "importance_pct": round(100.0 * val / total, 1)}
            for name, val in ranked
            if val > 0
        ]
    except Exception:
        return []


def summarize_ml_artifacts(model_dir: Path | str | None = None) -> dict[str, Any]:
    """Read safe evaluation & feature-importance metadata from saved ML artifacts."""

    root = Path(model_dir) if model_dir is not None else Path(__file__).resolve().parents[1] / "ml" / "models"
    models: dict[str, Any] = {}

    for name in ("risk_score", "risk_level", "rainfall"):
        prod_path = root / f"{name}_production.joblib"
        cand_path = root / f"{name}_candidate.joblib"
        selected_path = prod_path if prod_path.is_file() else (cand_path if cand_path.is_file() else None)
        if selected_path is None:
            models[name] = None
            continue

        try:
            artifact = joblib.load(selected_path)
            cand_artifact = joblib.load(cand_path) if selected_path == prod_path and cand_path.is_file() else None
        except Exception:
            models[name] = None
            continue

        if not isinstance(artifact, dict):
            models[name] = None
            continue

        metrics = _json_safe_dict(artifact.get("metrics"))
        baseline_metrics = _json_safe_dict(artifact.get("baseline_metrics"))
        if not baseline_metrics and isinstance(cand_artifact, dict):
            baseline_metrics = _json_safe_dict(cand_artifact.get("baseline_metrics"))

        models[name] = {
            "stage": "production" if selected_path == prod_path else "candidate",
            "model_version": artifact.get("model_version"),
            "trained_at_utc": artifact.get("trained_at_utc"),
            "forecast_horizon_hours": artifact.get("forecast_horizon_hours"),
            "training_cutoff": artifact.get("training_cutoff"),
            "test_start": artifact.get("test_start"),
            "row_counts": _json_safe_dict(artifact.get("row_counts")),
            "metrics": metrics,
            "baseline_metrics": baseline_metrics,
            "top_features": _extract_feature_importances(artifact.get("model")),
        }

    return {"models": models}


def calculate_early_warning_stats(alert_df: pd.DataFrame | None) -> dict[str, Any]:
    """Compute how much advance Watch lead time precedes Danger/Severe events."""

    empty = {
        "total_danger_events": 0,
        "events_with_advance_watch": 0,
        "early_warning_rate_pct": 0.0,
        "avg_lead_time_hours": 0.0,
        "max_lead_time_hours": 0.0,
        "buckets": [],
    }
    if alert_df is None or alert_df.empty:
        return empty

    df = alert_df.copy()
    df["event_time"] = pd.to_datetime(df["event_time"], errors="coerce")
    df["canonical_level"] = df["risk_level"].map(canonical_level)
    df = df.dropna(subset=["city", "event_time", "canonical_level"]).sort_values(["city", "event_time"])

    lead_times: list[float] = []
    for _, group in df.groupby("city", sort=False):
        times = group["event_time"].tolist()
        levels = group["canonical_level"].tolist()
        # Group into storm spells separated by > 6h of Safe
        spell_start = None
        first_watch_in_spell = None
        in_danger_spell = False
        prev_time = None

        for t, lvl in zip(times, levels):
            if prev_time is None or (t - prev_time).total_seconds() > 6 * 3600:
                spell_start = t
                first_watch_in_spell = t if lvl == "Watch" else None
                in_danger_spell = False

            if lvl == "Watch" and first_watch_in_spell is None and not in_danger_spell:
                first_watch_in_spell = t

            if lvl in HIGH_RISK_LEVELS and not in_danger_spell:
                in_danger_spell = True
                if first_watch_in_spell is not None:
                    lead_h = (t - first_watch_in_spell).total_seconds() / 3600.0
                    lead_times.append(max(0.0, lead_h))
                else:
                    lead_times.append(0.0)

            prev_time = t

    if not lead_times:
        return empty

    with_watch = sum(1 for h in lead_times if h > 0)
    buckets = [
        {"bucket": "0h", "count": sum(1 for h in lead_times if h == 0)},
        {"bucket": "1-2h", "count": sum(1 for h in lead_times if 0 < h <= 2)},
        {"bucket": "3-6h", "count": sum(1 for h in lead_times if 2 < h <= 6)},
        {"bucket": "6h+", "count": sum(1 for h in lead_times if h > 6)},
    ]

    return {
        "total_danger_events": len(lead_times),
        "events_with_advance_watch": with_watch,
        "early_warning_rate_pct": round(100.0 * with_watch / len(lead_times), 1),
        "avg_lead_time_hours": round(sum(lead_times) / len(lead_times), 1),
        "max_lead_time_hours": round(max(lead_times), 1),
        "buckets": buckets,
    }
