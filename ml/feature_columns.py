
"""Shared ML feature and target definitions.

These constants are used by training, inference, and retraining jobs.
Keep feature names aligned with the current Silver and Gold SQL schemas.

Causality contract
------------------
Every column in :data:`FEATURE_COLUMNS` must be computable from observations
available at ``event_time`` or earlier. The training job predicts the value at
``event_time + FORECAST_HORIZON_HOURS``, so labels are always shifted forward
and never share a timestamp with their feature row. Target, audit, and
Gold-derived columns are explicitly forbidden as inputs (see
:data:`FORBIDDEN_FEATURE_COLUMNS`).
"""

from __future__ import annotations


# Forecast the next hourly observation.
FORECAST_HORIZON_HOURS = 1

CITY_COLUMN = "city"
TIME_COLUMN = "event_time"


# Numeric features available in silver.fact_weather_features.
# All rolling sums are trailing windows (they look backwards only) and both
# lags are strictly past values, so no feature can see the forecast target.
NUMERIC_FEATURE_COLUMNS: tuple[str, ...] = (
    "precipitation",
    "relative_humidity_2m",
    "temperature_2m",
    "surface_pressure",
    "windspeed_10m",
    "cloudcover",
    "soil_moisture_0_to_7cm",
    "elevation",
    "slope_degree",
    "rain_sum_3h",
    "rain_sum_6h",
    "rain_sum_24h",
    "rain_sum_72h",
    "rain_lag_1h",
    "rain_lag_24h",
    "hour_of_day",
    "month",
)

# The city is categorical, not a numeric measurement.
CATEGORICAL_FEATURE_COLUMNS: tuple[str, ...] = (
    CITY_COLUMN,
)

FEATURE_COLUMNS: tuple[str, ...] = (
    *NUMERIC_FEATURE_COLUMNS,
    *CATEGORICAL_FEATURE_COLUMNS,
)


# The rainfall target is shifted to the next hour during training.
RAINFALL_TARGET_COLUMN = "precipitation"

# Risk targets are taken from the next hourly observation in Gold.
RISK_SCORE_TARGET_COLUMN = "risk_score"
RISK_LEVEL_TARGET_COLUMN = "risk_level"

# Valid range of the Gold rule-based risk score.
RISK_SCORE_MIN = 0.0
RISK_SCORE_MAX = 100.0


# These are the English labels currently emitted by the Spark Gold loader.
RISK_LEVELS: tuple[str, ...] = (
    "Safe",
    "Watch",
    "Danger",
    "Severe Danger",
)


# Columns that encode the prediction target (or post-load audit metadata) at
# the same timestamp. Using any of them as a model input would leak the label
# into the feature matrix, so they are forbidden by contract.
FORBIDDEN_FEATURE_COLUMNS: tuple[str, ...] = (
    RISK_SCORE_TARGET_COLUMN,
    RISK_LEVEL_TARGET_COLUMN,
    "avg_rainfall",
    "loaded_at",
    "processed_at",
)


def assert_no_label_leakage(
    feature_columns: tuple[str, ...] = FEATURE_COLUMNS,
) -> None:
    """Fail fast if a target or audit column is used as a model input.

    Note: ``precipitation`` is a legitimate *current* feature. The rainfall
    target is the same column shifted one hour forward at training time, not
    the current value, so it is not listed as forbidden.
    """
    leaked = sorted(set(feature_columns) & set(FORBIDDEN_FEATURE_COLUMNS))

    if leaked:
        raise ValueError(
            "Target/audit columns must not be model features: "
            + ", ".join(leaked)
        )


# Enforce the contract as soon as any ML module imports this file.
assert_no_label_leakage()


# SQL tables owned by the existing data pipeline.
FEATURES_TABLE = "silver.fact_weather_features"
RISK_TABLE = "gold.fact_hourly_risk"
PREDICTIONS_TABLE = "gold.predictions"
