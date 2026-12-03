"""Unit tests for the analytics logic (no database required)."""

from datetime import datetime

import pandas as pd
import pytest

from analysis.analysis_queries import (
    GET_CITIES_COMPARISON_QUERY,
    GET_CITY_PROFILES_QUERY,
    GET_EARLY_WARNING_HOURS_QUERY,
    GET_HOURLY_PATTERN_BY_CITY_QUERY,
    GET_HOURLY_PATTERN_QUERY,
    GET_META_QUERY,
    GET_PREDICTIONS_VS_ACTUAL_QUERY,
    GET_RAIN_RESPONSE_QUERY,
    GET_RISK_DRIVERS_CURRENT_QUERY,
    GET_RISK_DRIVERS_PEAK_QUERY,
    GET_SEASONALITY_QUERY,
    GET_STORM_REPLAY_QUERY,
    GET_TOP_EVENTS_QUERY,
    GET_WEATHER_SIGNATURE_QUERY,
    GET_WEEKLY_TREND_QUERY,
    GET_YEARLY_TREND_QUERY,
)
from analysis.kpi_calculations import (
    build_meta,
    calculate_early_warning_stats,
    calculate_extended_kpis,
    calculate_prediction_quality,
    calculate_regional_summary,
    calculate_risk_decomposition,
    calculate_summary_kpis,
    canonical_level,
    summarize_ml_artifacts,
)


def current_status_frame() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "city": ["Taba", "St_Catherine", "Dahab", "Suez"],
            "risk_score": [14, 32, 9, 5],
            "risk_level": ["Safe", "Watch", "Safe", "Safe"],
            "avg_rainfall": [0.0, 0.4, 0.0, 0.1],
            "rain_sum_24h": [0.0, 8.0, 0.0, 0.2],
            "rain_sum_72h": [0.0, 12.0, 0.0, 0.4],
            "risk_delta_1h": [0, 3, -1, 0],
        }
    )


# ---------------------------------------------------------------------------
# Summary / extended KPIs
# ---------------------------------------------------------------------------


def test_summary_kpis_empty_frame():
    assert calculate_summary_kpis(pd.DataFrame()) == {
        "total_monitored_cities": 0,
        "critical_risk_count": 0,
        "warning_risk_count": 0,
        "max_rain_24h": 0.0,
    }


def test_summary_kpis_counts_english_and_arabic_levels():
    df = pd.DataFrame(
        {
            "city": ["A", "B", "C", "D", "E"],
            "risk_level": ["Severe Danger", "خطر شديد", "Danger", "مراقبة", "آمن"],
            "rain_sum_24h": [1.0, 2.0, 3.0, 4.05, 5.0],
        }
    )
    kpis = calculate_summary_kpis(df)
    assert kpis["total_monitored_cities"] == 5
    assert kpis["critical_risk_count"] == 2
    assert kpis["warning_risk_count"] == 1
    assert kpis["max_rain_24h"] == 5.0


def test_extended_kpis_are_consistent():
    kpis = calculate_extended_kpis(current_status_frame())

    assert kpis["total_monitored_cities"] == 4
    assert kpis["safe_count"] == 3
    assert kpis["watch_count"] == 1
    assert kpis["danger_count"] == 0
    assert kpis["avg_risk_score"] == 15.0
    assert kpis["highest_risk_city"] == "St_Catherine"
    assert kpis["highest_risk_score"] == 32
    assert kpis["max_rain_24h"] == 8.0
    assert kpis["active_rain_cities"] == 2
    assert kpis["escalating_cities_count"] == 1


def test_extended_kpis_use_only_the_latest_prediction_per_city():
    df = current_status_frame()
    predictions = pd.DataFrame(
        {
            "city": ["Taba", "Taba", "St_Catherine", "Dahab"],
            "predicted_for": pd.to_datetime(
                [
                    "2026-10-31 18:00",
                    "2026-10-31 20:00",
                    "2026-10-31 20:00",
                    "2026-10-31 20:00",
                ]
            ),
            "predicted_risk_level": ["Danger", "Safe", "Severe Danger", "Watch"],
            "generated_at": pd.to_datetime(
                [
                    "2026-10-31 17:00",
                    "2026-10-31 19:00",
                    "2026-10-31 19:00",
                    "2026-10-31 19:00",
                ]
            ),
        }
    )

    kpis = calculate_extended_kpis(df, predictions)

    # Taba's newest prediction is Safe, so only St_Catherine is high risk.
    assert kpis["predicted_high_risk_count"] == 1


def test_extended_kpis_empty_frame():
    kpis = calculate_extended_kpis(pd.DataFrame())
    assert kpis["total_monitored_cities"] == 0
    assert kpis["highest_risk_city"] is None
    assert kpis["predicted_high_risk_count"] == 0


def test_canonical_level_handles_aliases_and_unknowns():
    assert canonical_level("  severe danger ") == "Severe Danger"
    assert canonical_level("خطر شديد") == "Severe Danger"
    assert canonical_level("مراقبة") == "Watch"
    assert canonical_level("nonsense") is None
    assert canonical_level(None) is None


# ---------------------------------------------------------------------------
# Prediction quality
# ---------------------------------------------------------------------------


def test_prediction_quality_scores_only_matched_hours():
    df = pd.DataFrame(
        {
            "predicted_risk_score": [10, 40, 30],
            "actual_risk_score": [12, 42, None],
            "predicted_rainfall": [0.0, 5.0, 1.0],
            "actual_rainfall": [0.0, 4.0, None],
            "predicted_risk_level": ["Safe", "Severe Danger", "Watch"],
            "actual_risk_level": ["Safe", "Danger", None],
        }
    )
    quality = calculate_prediction_quality(df)

    assert quality["predictions_total"] == 3
    assert quality["evaluated_pairs"] == 2
    assert quality["mae_risk_score"] == 2.0
    assert quality["rmse_risk_score"] == pytest.approx(2.0)
    assert quality["mae_rainfall_mm"] == 0.5
    assert quality["level_agreement_pct"] == 50.0
    assert quality["high_risk_pairs"] == 1
    assert quality["high_risk_precision_pct"] == 100.0
    assert quality["high_risk_recall_pct"] == 100.0


def test_prediction_quality_all_safe_does_not_report_fake_100_percent():
    df = pd.DataFrame(
        {
            "predicted_risk_score": [5, 6],
            "actual_risk_score": [5, 6],
            "predicted_rainfall": [0.0, 0.0],
            "actual_rainfall": [0.0, 0.0],
            "predicted_risk_level": ["Safe", "Safe"],
            "actual_risk_level": ["Safe", "Safe"],
        }
    )
    quality = calculate_prediction_quality(df)

    assert quality["evaluated_pairs"] == 2
    assert quality["level_agreement_pct"] == 100.0
    assert quality["high_risk_pairs"] == 0
    assert quality["high_risk_precision_pct"] is None
    assert quality["high_risk_recall_pct"] is None


def test_prediction_quality_empty_frame():
    quality = calculate_prediction_quality(pd.DataFrame())
    assert quality["evaluated_pairs"] == 0
    assert quality["mae_risk_score"] is None


# ---------------------------------------------------------------------------
# Metadata
# ---------------------------------------------------------------------------


def test_build_meta_marks_old_data_as_stale():
    meta = build_meta(
        {
            "data_as_of": datetime(2026, 10, 31, 22, 0),
            "history_start": datetime(2021, 10, 16, 0, 0),
            "total_rows": 657943,
            "monitored_cities": 15,
            "days_with_data": 1829,
            "latest_prediction_for": datetime(2026, 10, 31, 23, 0),
            "latest_model_version": "mix-abc",
            "latest_prediction_generated_at": datetime(2026, 10, 31, 22, 5),
            "hours_since_latest": 778,
            "minutes_since_latest": 46737,
        }
    )

    assert meta["is_stale"] is True
    assert meta["stale_after_hours"] == 24
    assert meta["total_rows"] == 657943
    assert meta["data_as_of"] == "2026-10-31T22:00:00"


def test_build_meta_marks_fresh_data_as_not_stale():
    meta = build_meta({"hours_since_latest": 2})
    assert meta["is_stale"] is False
    assert meta["data_as_of"] is None


# ---------------------------------------------------------------------------
# SQL regression tests for the bugs that were fixed
# ---------------------------------------------------------------------------


def test_weekly_trend_aggregates_daily_not_hourly():
    # The old query grouped by DATEPART(HOUR, ...), making avg == max.
    assert "GROUP BY city, CAST(" in GET_WEEKLY_TREND_QUERY
    assert "DATEPART(HOUR" not in GET_WEEKLY_TREND_QUERY
    assert "total_rainfall" in GET_WEEKLY_TREND_QUERY
    assert "reading_hours" in GET_WEEKLY_TREND_QUERY


def test_city_comparison_does_not_sort_the_whole_fact_table():
    # The old version used LAG() over all ~658k rows before filtering to rn = 1.
    assert "LAG(" not in GET_CITIES_COMPARISON_QUERY
    assert "DATEADD(hour, 1, f.event_time)" in GET_CITIES_COMPARISON_QUERY


def test_time_of_day_and_top_events_use_egypt_local_time():
    assert "Egypt Standard Time" in GET_HOURLY_PATTERN_QUERY
    assert "Egypt Standard Time" in GET_TOP_EVENTS_QUERY
    assert "alert_rate_pct" in GET_HOURLY_PATTERN_QUERY


def test_rain_response_buckets_are_ordered():
    assert "bucket_order" in GET_RAIN_RESPONSE_QUERY
    assert "ORDER BY bucket_order" in GET_RAIN_RESPONSE_QUERY
    assert "alert_rate_pct" in GET_RAIN_RESPONSE_QUERY


def test_top_events_ranks_only_rainy_rows():
    # Ranking used to run a window over all ~658k rows; the rainy filter keeps
    # the sort on the few thousand rows that can produce an event.
    assert "WHERE rain_sum_24h >= 1" in GET_TOP_EVENTS_QUERY
    assert "SUM(avg_rainfall) OVER" not in GET_TOP_EVENTS_QUERY
    assert "TOP 12" in GET_TOP_EVENTS_QUERY


def test_top_events_join_daily_rainfall_totals():
    # A city-day total must be summed from hourly rainfall, not read from one
    # hour's trailing 24h window.
    assert "SUM(avg_rainfall) AS total_rainfall" in GET_TOP_EVENTS_QUERY
    assert "INNER JOIN daily d" in GET_TOP_EVENTS_QUERY
    assert "d.event_date = t.event_date" in GET_TOP_EVENTS_QUERY


def test_seasonality_averages_over_years_not_calendar_year_count():
    # Dividing by COUNT(DISTINCT YEAR) miscounts partial years (6 instead of
    # ~5.04) and inflates every per-year figure.
    assert "DATEDIFF(day, MIN(event_time), MAX(event_time)) / 365.25" in GET_SEASONALITY_QUERY
    assert "COUNT(DISTINCT YEAR" not in GET_SEASONALITY_QUERY
    assert "rainy_hours_per_year" in GET_SEASONALITY_QUERY
    assert "alert_hours_per_year" in GET_SEASONALITY_QUERY


def test_city_profiles_report_rates_and_terrain():
    assert "alert_rate_pct" in GET_CITY_PROFILES_QUERY
    assert "gold.dim_location" in GET_CITY_PROFILES_QUERY
    assert "GROUP BY f.city" in GET_CITY_PROFILES_QUERY


def test_meta_query_exposes_freshness_and_coverage():
    assert "MAX(event_time)" in GET_META_QUERY
    assert "minutes_since_latest" in GET_META_QUERY
    assert "total_rows" in GET_META_QUERY


def test_predictions_comparison_deduplicates_model_versions():
    assert "PARTITION BY city, predicted_for" in GET_PREDICTIONS_VS_ACTUAL_QUERY
    assert "ORDER BY generated_at DESC" in GET_PREDICTIONS_VS_ACTUAL_QUERY
    assert "WHERE p.rn = 1" in GET_PREDICTIONS_VS_ACTUAL_QUERY


def test_cities_comparison_joins_latest_prediction():
    assert "latest_pred" in GET_CITIES_COMPARISON_QUERY
    assert "predicted_risk_score" in GET_CITIES_COMPARISON_QUERY


def test_new_queries_use_cairo_time_and_proper_joins():
    assert "Egypt Standard Time" in GET_YEARLY_TREND_QUERY
    assert "storm_days" in GET_YEARLY_TREND_QUERY
    assert "Egypt Standard Time" in GET_HOURLY_PATTERN_BY_CITY_QUERY
    assert "DATEADD(hour, -36, @peak_utc)" in GET_STORM_REPLAY_QUERY
    assert "silver.fact_weather_features" in GET_RISK_DRIVERS_CURRENT_QUERY
    assert "silver.fact_weather_features" in GET_RISK_DRIVERS_PEAK_QUERY


# ---------------------------------------------------------------------------
# Risk decomposition, regional zones, and ML artifact summary
# ---------------------------------------------------------------------------


def test_risk_decomposition_matches_gold_formula_weights():
    df = pd.DataFrame(
        [
            {
                "city": "DryCity",
                "event_time": datetime(2026, 12, 3, 10, 0),
                "rain_sum_1h": 0.0,
                "rain_sum_3h": 0.0,
                "rain_sum_6h": 0.0,
                "rain_sum_24h": 0.0,
                "rain_sum_72h": 0.0,
                "soil_moisture_0_to_7cm": 0.0,
                "elevation": 0.0,
                "slope_degree": 0.0,
                "risk_score": 5,
                "risk_level": "Safe",
            },
            {
                "city": "Taba",
                "event_time": datetime(2024, 2, 16, 14, 0),
                "rain_sum_1h": 5.0,
                "rain_sum_3h": 12.0,
                "rain_sum_6h": 18.0,
                "rain_sum_24h": 26.4,
                "rain_sum_72h": 33.3,
                "soil_moisture_0_to_7cm": 0.25,
                "elevation": 13.7,
                "slope_degree": 70.6,
                "risk_score": 40,
                "risk_level": "Severe Danger",
            },
        ]
    )
    out = calculate_risk_decomposition(df)
    assert len(out) == 2

    dry = out[0]
    assert dry["rainfall_pts"] == 0.0
    assert dry["antecedent_pts"] == 0.0
    # At elevation=0, slope=0: terrain = 0.30 * exp(0) = 0.30 -> 100 * 0.15 * 0.30 = 4.5 -> 5
    assert dry["terrain_pts"] == pytest.approx(4.5, abs=0.05)
    assert dry["computed_score"] == 5

    storm = out[1]
    assert storm["rainfall_pts"] > storm["antecedent_pts"]
    assert storm["rainfall_pts"] > 15.0
    assert storm["rainfall_share_pct"] + storm["antecedent_share_pct"] + storm["terrain_share_pct"] == pytest.approx(100.0, abs=0.2)


def test_regional_summary_aggregates_three_egypt_zones():
    profiles = pd.DataFrame(
        [
            {"city": "Taba", "hours": 1000, "rainy_hours": 30, "alert_hours": 20, "danger_hours": 5, "max_rain_24h": 26.4, "max_risk_score": 41, "alert_rate_pct": 2.0},
            {"city": "St_Catherine", "hours": 1000, "rainy_hours": 40, "alert_hours": 10, "danger_hours": 2, "max_rain_24h": 18.2, "max_risk_score": 32, "alert_rate_pct": 1.0},
            {"city": "Hurghada", "hours": 1000, "rainy_hours": 10, "alert_hours": 2, "danger_hours": 0, "max_rain_24h": 9.0, "max_risk_score": 20, "alert_rate_pct": 0.2},
            {"city": "Aswan", "hours": 1000, "rainy_hours": 2, "alert_hours": 0, "danger_hours": 0, "max_rain_24h": 1.5, "max_risk_score": 10, "alert_rate_pct": 0.0},
        ]
    )
    zones = calculate_regional_summary(profiles)
    assert [z["zone"] for z in zones] == ["Sinai_Aqaba", "Red_Sea_Suez", "Upper_Egypt_Nile"]
    sinai = zones[0]
    assert sinai["cities_count"] == 2
    assert sinai["alert_hours"] == 30
    assert sinai["alert_rate_pct"] == 1.5
    assert sinai["top_city"] == "Taba"


def test_summarize_ml_artifacts_handles_missing_dir(tmp_path):
    summary = summarize_ml_artifacts(tmp_path)
    assert summary == {"models": {"risk_score": None, "risk_level": None, "rainfall": None}}


def test_early_warning_stats_computes_lead_time_and_buckets():
    df = pd.DataFrame(
        [
            {"city": "Taba", "event_time": datetime(2024, 2, 16, 10, 0), "risk_level": "Watch"},
            {"city": "Taba", "event_time": datetime(2024, 2, 16, 12, 0), "risk_level": "Danger"},
            {"city": "Taba", "event_time": datetime(2024, 2, 16, 13, 0), "risk_level": "Severe Danger"},
            {"city": "Dahab", "event_time": datetime(2024, 3, 1, 8, 0), "risk_level": "Danger"},
        ]
    )
    stats = calculate_early_warning_stats(df)
    assert stats["total_danger_events"] == 2
    assert stats["events_with_advance_watch"] == 1
    assert stats["early_warning_rate_pct"] == 50.0
    assert stats["avg_lead_time_hours"] == 1.0
    assert stats["max_lead_time_hours"] == 2.0
    assert "risk_level" in GET_WEATHER_SIGNATURE_QUERY
    assert "RISK_ALERT_LEVELS" or "Watch" in GET_EARLY_WARNING_HOURS_QUERY
