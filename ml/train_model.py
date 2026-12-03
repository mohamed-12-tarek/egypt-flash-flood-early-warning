
"""Train candidate XGBoost models for hourly flash-flood risk forecasting.

Three models are trained from the same feature matrix:

* ``rainfall``   - :class:`xgboost.XGBRegressor` forecasting precipitation
  one hour ahead, compared against a persistence baseline.
* ``risk_score`` - :class:`xgboost.XGBRegressor` forecasting the rule-based
  Gold risk score one hour ahead.
* ``risk_level`` - :class:`xgboost.XGBClassifier` forecasting the Gold risk
  level one hour ahead.

Leakage controls
----------------
1. Targets are joined from the observation at ``t + FORECAST_HORIZON_HOURS``
   and the label timestamp is shifted back so it aligns with the features at
   ``t``. A hard assertion rejects any row where the label time is not
   strictly after the feature time.
2. The split is chronological and purged: every training row whose label is
   observed at or after the first test feature timestamp is dropped. Without
   this purge the last training label would be derived from the first test
   feature vector.
3. Imputation, one-hot encoding, and the label encoder are fitted on the
   training period only (validation is carved out of the training period; the
   test period is touched exactly once, for final reporting).
4. Hyperparameters are selected on an inner chronological validation fold,
   never on the test period.
5. Target and audit columns are forbidden as features via
   ``feature_columns.assert_no_label_leakage``.

Known limitation
----------------
``gold.fact_hourly_risk.risk_level`` is produced by the Spark loader using
P80/P95/P99 thresholds derived from the *entire* historical window, so the
label definition itself contains look-ahead. This module cannot remove that;
making the Spark thresholds causal (expanding/rolling percentiles) is the
follow-up needed to close the last label-definition leak.
"""

from __future__ import annotations

import logging
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import sklearn
import xgboost

from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.metrics import (
    accuracy_score,
    balanced_accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    mean_squared_error,
    r2_score,
    recall_score,
)
from sklearn.preprocessing import LabelEncoder, OneHotEncoder
from sklearn.pipeline import Pipeline

from xgboost import XGBClassifier, XGBRegressor


# Make the project root importable when this script runs from ml/.
PROJECT_ROOT = Path(__file__).resolve().parents[1]
ML_DIR = Path(__file__).resolve().parent
MODEL_DIR = ML_DIR / "models"

if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from feature_columns import (  # noqa: E402
    CATEGORICAL_FEATURE_COLUMNS,
    FEATURES_TABLE,
    FEATURE_COLUMNS,
    FORECAST_HORIZON_HOURS,
    NUMERIC_FEATURE_COLUMNS,
    RAINFALL_TARGET_COLUMN,
    RISK_LEVELS,
    RISK_LEVEL_TARGET_COLUMN,
    RISK_SCORE_MAX,
    RISK_SCORE_MIN,
    RISK_SCORE_TARGET_COLUMN,
    RISK_TABLE,
    assert_no_label_leakage,
)
from warehouse.db_connection import get_engine  # noqa: E402


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("train_model")

TARGET_RAINFALL = "_target_rainfall"
TARGET_RISK_SCORE = "_target_risk_score"
TARGET_RISK_LEVEL = "_target_risk_level"

# Timestamp at which the label was observed (feature time + horizon).
LABEL_TIME_COLUMN = "_label_time"

# Internal target names must never collide with a feature name.
INTERNAL_TARGET_COLUMNS = (
    TARGET_RAINFALL,
    TARGET_RISK_SCORE,
    TARGET_RISK_LEVEL,
)

TRAIN_FRACTION = 0.80
VALIDATION_FRACTION = 0.15
RANDOM_STATE = 42
MIN_DISTINCT_TIMESTAMPS = 10

# Shared XGBoost settings. Tuning overrides only the regularisation/shape
# parameters so every candidate stays comparable.
COMMON_XGB_PARAMS: dict[str, Any] = {
    "n_estimators": 300,
    "max_depth": 6,
    "learning_rate": 0.05,
    "subsample": 0.8,
    "colsample_bytree": 0.8,
    "min_child_weight": 1.0,
    "reg_lambda": 1.0,
    "tree_method": "hist",
    "random_state": RANDOM_STATE,
    "n_jobs": -1,
}

# Small, explicit search space evaluated on the inner validation fold.
TUNING_OVERRIDES: tuple[dict[str, Any], ...] = (
    {
        "max_depth": 4,
        "learning_rate": 0.05,
        "n_estimators": 300,
        "min_child_weight": 3.0,
        "reg_lambda": 2.0,
    },
    {
        "max_depth": 6,
        "learning_rate": 0.05,
        "n_estimators": 300,
        "min_child_weight": 1.0,
        "reg_lambda": 1.0,
    },
    {
        "max_depth": 8,
        "learning_rate": 0.03,
        "n_estimators": 400,
        "min_child_weight": 5.0,
        "reg_lambda": 3.0,
    },
)


def load_training_data() -> pd.DataFrame:
    """Read historical Silver features and align next-hour Gold labels.

    The returned frame contains one row per (city, event_time) where every
    target was observed at ``event_time + FORECAST_HORIZON_HOURS``.
    """

    numeric_sql_columns = ", ".join(
        f"[{column}]" for column in NUMERIC_FEATURE_COLUMNS
    )

    features_sql = f"""
        SELECT city, event_time, source, {numeric_sql_columns}
        FROM {FEATURES_TABLE}
        WHERE LOWER(LTRIM(RTRIM(source))) IN ('historical', 'live')
        ORDER BY event_time, city
    """

    risk_sql = f"""
        SELECT city, event_time,
               [{RISK_SCORE_TARGET_COLUMN}],
               [{RISK_LEVEL_TARGET_COLUMN}]
        FROM {RISK_TABLE}
    """

    logger.info("Reading historical features from %s", FEATURES_TABLE)

    engine = get_engine()

    try:
        with engine.connect() as connection:
            weather = pd.read_sql_query(
                features_sql,
                connection,
                parse_dates=["event_time"],
            )
            risk = pd.read_sql_query(
                risk_sql,
                connection,
                parse_dates=["event_time"],
            )
    finally:
        engine.dispose()

    if weather.empty:
        raise ValueError(
            f"No historical rows found in {FEATURES_TABLE}. "
            "Check the historical ingestion pipeline."
        )

    if risk.empty:
        raise ValueError(
            f"No risk labels found in {RISK_TABLE}. "
            "Run the Silver-to-Gold load first."
        )

    for frame in (weather, risk):
        frame["city"] = frame["city"].astype("string").str.strip()
        frame["event_time"] = pd.to_datetime(
            frame["event_time"], errors="coerce"
        )

    keys = ["city", "event_time"]

    # Ambiguous city-hour records must not enter the training set.
    if weather.duplicated(keys).any():
        raise ValueError(
            "Duplicate city/event_time keys found in historical Silver."
        )

    if risk.duplicated(keys).any():
        raise ValueError(
            "Duplicate city/event_time keys found in the Gold risk table."
        )

    # Build labels from the actual historical weather record at t + 1 hour.
    # Shifting the label timestamp back aligns it with features at time t.
    # Merging onto the historical weather keys also guarantees that a label
    # can never come from a live Silver row.
    next_hour_labels = weather[
        ["city", "event_time", RAINFALL_TARGET_COLUMN]
    ].merge(
        risk[
            [
                "city",
                "event_time",
                RISK_SCORE_TARGET_COLUMN,
                RISK_LEVEL_TARGET_COLUMN,
            ]
        ],
        on=keys,
        how="inner",
        validate="one_to_one",
    )

    next_hour_labels["event_time"] -= pd.Timedelta(
        hours=FORECAST_HORIZON_HOURS
    )

    next_hour_labels = next_hour_labels.rename(
        columns={
            RAINFALL_TARGET_COLUMN: TARGET_RAINFALL,
            RISK_SCORE_TARGET_COLUMN: TARGET_RISK_SCORE,
            RISK_LEVEL_TARGET_COLUMN: TARGET_RISK_LEVEL,
        }
    )

    data = weather.merge(
        next_hour_labels,
        on=keys,
        how="inner",
        validate="one_to_one",
    )

    if data.empty:
        raise ValueError(
            "No training rows have matching next-hour targets. "
            "Check the historical timestamps in Silver and Gold."
        )

    # The label was observed one horizon after the feature timestamp.
    data[LABEL_TIME_COLUMN] = data["event_time"] + pd.to_timedelta(
        FORECAST_HORIZON_HOURS, unit="h"
    )

    # Convert measurement and target columns to numeric values.
    numeric_columns = [
        *NUMERIC_FEATURE_COLUMNS,
        TARGET_RAINFALL,
        TARGET_RISK_SCORE,
    ]

    for column in numeric_columns:
        data[column] = pd.to_numeric(data[column], errors="coerce")

    # Only keys and targets must be complete. Feature gaps are imputed inside
    # the fitted pipeline, so they do not silently remove training rows.
    required_columns = [
        "city",
        "event_time",
        LABEL_TIME_COLUMN,
        RAINFALL_TARGET_COLUMN,
        TARGET_RAINFALL,
        TARGET_RISK_SCORE,
        TARGET_RISK_LEVEL,
    ]

    data = data.replace([np.inf, -np.inf], np.nan)
    data = data.dropna(subset=required_columns).copy()

    data[TARGET_RISK_LEVEL] = (
        data[TARGET_RISK_LEVEL].astype(str).str.strip()
    )

    unknown_levels = sorted(
        set(data[TARGET_RISK_LEVEL]) - set(RISK_LEVELS)
    )

    if unknown_levels:
        raise ValueError(
            f"Unexpected risk-level labels in Gold: {unknown_levels}. "
            f"Expected one of: {list(RISK_LEVELS)}"
        )

    data = data.sort_values(
        ["event_time", "city"]
    ).reset_index(drop=True)

    if data.empty:
        raise ValueError(
            "No valid training rows remain after data validation."
        )

    # Hard leakage guards on the assembled frame.
    assert_no_label_leakage()

    if set(INTERNAL_TARGET_COLUMNS) & set(FEATURE_COLUMNS):
        raise ValueError(
            "Internal target columns collide with feature columns."
        )

    if (data[LABEL_TIME_COLUMN] <= data["event_time"]).any():
        raise ValueError(
            "Label timestamps must be strictly after feature timestamps."
        )

    logger.info(
        "Prepared %s rows with complete next-hour targets.",
        f"{len(data):,}",
    )

    return data


def _assert_disjoint_keys(
    left: pd.DataFrame,
    right: pd.DataFrame,
    left_name: str,
    right_name: str,
) -> None:
    """Reject any shared (city, event_time) key between two splits."""

    overlap = left[["city", "event_time"]].merge(
        right[["city", "event_time"]],
        on=["city", "event_time"],
        how="inner",
    )

    if not overlap.empty:
        raise ValueError(
            f"{left_name} and {right_name} splits share "
            f"{len(overlap):,} city-hour keys."
        )


def split_chronologically(
    data: pd.DataFrame,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, dict[str, Any]]:
    """Create purged, chronological train/validation/test splits.

    Returns ``(train, validation, test, metadata)``. Training rows whose
    label is observed at or after ``test_start`` are purged, and the
    validation fold is the most recent part of the remaining training
    period.
    """

    unique_times = np.sort(pd.unique(data["event_time"]))

    if len(unique_times) < MIN_DISTINCT_TIMESTAMPS:
        raise ValueError(
            "Insufficient distinct timestamps for a chronological "
            "train/validation/test split."
        )

    test_index = int(len(unique_times) * TRAIN_FRACTION)
    test_index = min(max(test_index, 1), len(unique_times) - 1)
    test_start = pd.Timestamp(unique_times[test_index])

    # Purge: a row is usable for training only if its label was observed
    # strictly before the first test feature timestamp.
    train_pool = data.loc[data[LABEL_TIME_COLUMN] < test_start].copy()
    test = data.loc[data["event_time"] >= test_start].copy()

    if train_pool.empty or test.empty:
        raise ValueError(
            "Chronological split produced an empty training or test set."
        )

    train_times = np.sort(pd.unique(train_pool["event_time"]))

    if len(train_times) < 2:
        raise ValueError(
            "The purged training period has too few timestamps for an "
            "inner validation fold."
        )

    validation_index = int(len(train_times) * (1.0 - VALIDATION_FRACTION))
    validation_index = min(
        max(validation_index, 1),
        len(train_times) - 1,
    )
    validation_start = pd.Timestamp(train_times[validation_index])

    train = train_pool.loc[
        train_pool["event_time"] < validation_start
    ].copy()
    validation = train_pool.loc[
        train_pool["event_time"] >= validation_start
    ].copy()

    if train.empty or validation.empty:
        raise ValueError(
            "Chronological split produced an empty training or "
            "validation set."
        )

    # Hard leakage guards: labels must stay in the past relative to test.
    if train[LABEL_TIME_COLUMN].max() >= test_start:
        raise ValueError("Training labels overlap the test period.")

    if validation[LABEL_TIME_COLUMN].max() >= test_start:
        raise ValueError("Validation labels overlap the test period.")

    if train["event_time"].max() >= validation_start:
        raise ValueError("Training features overlap the validation period.")

    _assert_disjoint_keys(train, validation, "train", "validation")
    _assert_disjoint_keys(train, test, "train", "test")
    _assert_disjoint_keys(validation, test, "validation", "test")

    metadata: dict[str, Any] = {
        "train_fraction": TRAIN_FRACTION,
        "validation_fraction": VALIDATION_FRACTION,
        "purge_hours": FORECAST_HORIZON_HOURS,
        "test_start": test_start.isoformat(),
        "validation_start": validation_start.isoformat(),
        "train_feature_max": pd.Timestamp(
            train["event_time"].max()
        ).isoformat(),
        "train_label_max": pd.Timestamp(
            train[LABEL_TIME_COLUMN].max()
        ).isoformat(),
        "validation_label_max": pd.Timestamp(
            validation[LABEL_TIME_COLUMN].max()
        ).isoformat(),
        # Latest observation actually used to fit the final models
        # (train + validation).
        "fit_feature_max": pd.Timestamp(
            train_pool["event_time"].max()
        ).isoformat(),
        "fit_label_max": pd.Timestamp(
            train_pool[LABEL_TIME_COLUMN].max()
        ).isoformat(),
        "purged_rows": int(len(data) - len(train_pool) - len(test)),
    }

    return train, validation, test, metadata


def make_model_pipeline(model) -> Pipeline:
    """Apply numeric imputation and categorical city encoding.

    The imputer keeps an explicit missing-value indicator so the model can
    learn from sensor gaps (common for live rows) instead of only seeing the
    median. Everything is fitted on the training fold, never on test data.
    """

    preprocessing = ColumnTransformer(
        transformers=[
            (
                "numeric",
                SimpleImputer(
                    strategy="median",
                    add_indicator=True,
                    keep_empty_features=True,
                ),
                list(NUMERIC_FEATURE_COLUMNS),
            ),
            (
                "categorical",
                OneHotEncoder(handle_unknown="ignore"),
                list(CATEGORICAL_FEATURE_COLUMNS),
            ),
        ],
        remainder="drop",
        verbose_feature_names_out=False,
    )

    return Pipeline(
        steps=[
            ("preprocessing", preprocessing),
            ("model", model),
        ]
    )


def regression_metrics(actual, predicted) -> dict[str, float]:
    """Calculate holdout metrics for a regression model."""

    return {
        "mae": float(mean_absolute_error(actual, predicted)),
        "rmse": float(
            np.sqrt(mean_squared_error(actual, predicted))
        ),
        "r2": float(r2_score(actual, predicted)),
    }


def classification_metrics(
    actual,
    predicted,
    labels: list[str],
) -> dict[str, Any]:
    """Calculate holdout metrics including per-class recall and confusion matrix."""

    report = classification_report(
        actual,
        predicted,
        labels=labels,
        output_dict=True,
        zero_division=0,
    )
    per_class = {
        lbl: {
            "precision": float(report[lbl]["precision"]),
            "recall": float(report[lbl]["recall"]),
            "f1": float(report[lbl]["f1-score"]),
            "support": int(report[lbl]["support"]),
        }
        for lbl in labels
        if lbl in report
    }
    high_risk = {"Danger", "Severe Danger"}
    act_high = np.isin(actual, list(high_risk))
    pred_high = np.isin(predicted, list(high_risk))
    tp_high = int(np.sum(act_high & pred_high))
    high_risk_recall = float(tp_high / np.sum(act_high)) if np.sum(act_high) > 0 else 0.0
    high_risk_precision = float(tp_high / np.sum(pred_high)) if np.sum(pred_high) > 0 else 0.0

    return {
        "accuracy": float(accuracy_score(actual, predicted)),
        "balanced_accuracy": float(
            balanced_accuracy_score(actual, predicted)
        ),
        "macro_recall": float(
            recall_score(
                actual,
                predicted,
                labels=labels,
                average="macro",
                zero_division=0,
            )
        ),
        "macro_f1": float(
            f1_score(
                actual,
                predicted,
                labels=labels,
                average="macro",
                zero_division=0,
            )
        ),
        "weighted_f1": float(
            f1_score(
                actual,
                predicted,
                labels=labels,
                average="weighted",
                zero_division=0,
            )
        ),
        "high_risk_recall": high_risk_recall,
        "high_risk_precision": high_risk_precision,
        "per_class": per_class,
        "confusion_matrix": confusion_matrix(
            actual,
            predicted,
            labels=labels,
        ).tolist(),
    }


def _balanced_sample_weight(
    encoded_labels: np.ndarray,
    n_classes: int,
    minority_boost: float = 1.0,
) -> np.ndarray:
    """Give each risk-level class an equal total weight, optionally boosting rare classes."""

    counts = np.bincount(
        encoded_labels,
        minlength=n_classes,
    ).astype(float)
    counts[counts == 0] = 1.0

    class_weights = len(encoded_labels) / (n_classes * counts)
    if minority_boost > 1.0:
        majority_idx = int(np.argmax(counts))
        for idx in range(n_classes):
            if idx != majority_idx:
                class_weights[idx] *= minority_boost
    return class_weights[encoded_labels]


def _candidate_parameter_sets(objectives: tuple[str, ...] = ()) -> list[dict[str, Any]]:
    """Return the hyperparameter combinations evaluated on validation."""

    if not objectives:
        return [
            {**COMMON_XGB_PARAMS, **override}
            for override in TUNING_OVERRIDES
        ]
    return [
        {**COMMON_XGB_PARAMS, **override, "objective": obj}
        for obj in objectives
        for override in TUNING_OVERRIDES
    ]


def _select_regressor(
    name: str,
    X_train: pd.DataFrame,
    y_train: pd.Series,
    X_validation: pd.DataFrame,
    y_validation: pd.Series,
    clip_min: float,
    clip_max: float | None,
    objectives: tuple[str, ...] = ("reg:squarederror",),
) -> tuple[dict[str, float], dict[str, Any]]:
    """Pick the regression configuration with the lowest validation MAE."""

    best_metrics: dict[str, float] | None = None
    best_params: dict[str, Any] | None = None

    candidates = _candidate_parameter_sets(objectives)
    for position, params in enumerate(candidates, start=1):
        pipeline = make_model_pipeline(
            XGBRegressor(**params)
        )
        pipeline.fit(X_train, y_train)

        predictions = np.clip(
            pipeline.predict(X_validation),
            clip_min,
            clip_max,
        )
        metrics = regression_metrics(y_validation, predictions)

        logger.info(
            "%s config %s/%s validation metrics: %s",
            name,
            position,
            len(candidates),
            metrics,
        )

        if best_metrics is None or metrics["mae"] < best_metrics["mae"]:
            best_metrics = metrics
            best_params = params

    if best_metrics is None or best_params is None:
        raise RuntimeError(f"No {name} configuration could be evaluated.")

    return best_metrics, best_params


def _select_classifier(
    X_train: pd.DataFrame,
    y_train: np.ndarray,
    X_validation: pd.DataFrame,
    y_validation: np.ndarray,
    label_encoder: LabelEncoder,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Pick the classifier config + minority boost maximizing recall & F1."""

    n_classes = len(label_encoder.classes_)
    best_metrics: dict[str, Any] | None = None
    best_params: dict[str, Any] | None = None
    best_score = -1.0

    candidates = [
        {**params, "max_delta_step": 1.0, "_minority_boost": boost}
        for boost in (1.0, 2.5, 5.0)
        for params in _candidate_parameter_sets()
    ]

    for position, raw_params in enumerate(candidates, start=1):
        params = dict(raw_params)
        boost = float(params.pop("_minority_boost"))
        model = (
            XGBClassifier(
                objective="binary:logistic",
                eval_metric="logloss",
                **params,
            )
            if n_classes == 2
            else XGBClassifier(
                objective="multi:softprob",
                eval_metric="mlogloss",
                **params,
            )
        )

        pipeline = make_model_pipeline(model)
        weights = _balanced_sample_weight(y_train, n_classes, minority_boost=boost)
        pipeline.fit(
            X_train,
            y_train,
            model__sample_weight=weights,
        )

        predicted_codes = pipeline.predict(X_validation).astype(int)
        predicted_levels = label_encoder.inverse_transform(predicted_codes)
        actual_levels = label_encoder.inverse_transform(y_validation)

        metrics = classification_metrics(
            actual_levels,
            predicted_levels,
            list(RISK_LEVELS),
        )
        # Prioritize minority-class & high-risk recall while preserving F1
        selection_score = (
            0.50 * metrics["macro_recall"]
            + 0.30 * metrics["high_risk_recall"]
            + 0.20 * metrics["macro_f1"]
        )

        logger.info(
            "risk_level config %s/%s (boost=%.1f) val: recall=%.3f high_recall=%.3f f1=%.3f",
            position,
            len(candidates),
            boost,
            metrics["macro_recall"],
            metrics["high_risk_recall"],
            metrics["macro_f1"],
        )

        if best_metrics is None or selection_score > best_score:
            best_score = selection_score
            best_metrics = metrics
            best_params = raw_params

    if best_metrics is None or best_params is None:
        raise RuntimeError("No risk-level configuration could be evaluated.")

    return best_metrics, best_params


def build_artifact(
    *,
    model,
    model_version: str,
    target_column: str,
    metrics: dict[str, float],
    validation_metrics: dict[str, float],
    baseline_metrics: dict[str, float],
    hyperparameters: dict[str, Any],
    split_metadata: dict[str, Any],
    row_counts: dict[str, int],
    label_encoder: LabelEncoder | None = None,
) -> dict[str, Any]:
    """Build a self-describing candidate artifact for promotion."""

    return {
        "model": model,
        "label_encoder": label_encoder,
        "model_version": model_version,
        "target_column": target_column,
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
        "forecast_horizon_hours": FORECAST_HORIZON_HOURS,
        "feature_columns": list(FEATURE_COLUMNS),
        "metrics": metrics,
        "validation_metrics": validation_metrics,
        "baseline_metrics": baseline_metrics,
        "hyperparameters": hyperparameters,
        "split": split_metadata,
        "row_counts": row_counts,
        "training_cutoff": split_metadata["fit_feature_max"],
        "test_start": split_metadata["test_start"],
        "library_versions": {
            "scikit_learn": sklearn.__version__,
            "xgboost": xgboost.__version__,
            "pandas": pd.__version__,
            "numpy": np.__version__,
        },
    }


def save_candidate(filename: str, artifact: dict[str, Any]) -> None:
    """Save a candidate artifact for the evaluation/promotion stage."""

    MODEL_DIR.mkdir(parents=True, exist_ok=True)

    destination = MODEL_DIR / filename
    joblib.dump(artifact, destination, compress=3)

    logger.info("Saved candidate artifact: %s", destination)


def main() -> None:
    assert_no_label_leakage()

    data = load_training_data()

    train, validation, test, split_metadata = split_chronologically(data)

    train_pool = (
        pd.concat([train, validation], axis=0)
        .sort_values(["event_time", "city"])
        .reset_index(drop=True)
    )

    logger.info(
        "Chronological split: train=%s, validation=%s, test=%s, "
        "purged=%s, test_start=%s",
        f"{len(train):,}",
        f"{len(validation):,}",
        f"{len(test):,}",
        f"{split_metadata['purged_rows']:,}",
        split_metadata["test_start"],
    )
    logger.info(
        "Leakage audit: last train label=%s < test start=%s",
        split_metadata["train_label_max"],
        split_metadata["test_start"],
    )

    X_train = train[list(FEATURE_COLUMNS)]
    X_validation = validation[list(FEATURE_COLUMNS)]
    X_train_pool = train_pool[list(FEATURE_COLUMNS)]
    X_test = test[list(FEATURE_COLUMNS)]

    # Model 1: forecast rainfall in the next hour (evaluate L1 and L2 loss).
    rainfall_validation_metrics, rainfall_params = _select_regressor(
        "rainfall",
        X_train,
        train[TARGET_RAINFALL],
        X_validation,
        validation[TARGET_RAINFALL],
        clip_min=0.0,
        clip_max=None,
        objectives=("reg:absoluteerror", "reg:squarederror"),
    )

    rainfall_model = make_model_pipeline(
        XGBRegressor(**rainfall_params)
    )
    rainfall_model.fit(X_train_pool, train_pool[TARGET_RAINFALL])

    rainfall_prediction = np.clip(
        rainfall_model.predict(X_test),
        0.0,
        None,
    )

    rainfall_metrics = regression_metrics(
        test[TARGET_RAINFALL],
        rainfall_prediction,
    )

    # Persistence baseline: next-hour rainfall equals current rainfall.
    rainfall_baseline = np.clip(
        X_test[RAINFALL_TARGET_COLUMN].to_numpy(dtype=float),
        0.0,
        None,
    )
    rainfall_baseline_metrics = regression_metrics(
        test[TARGET_RAINFALL],
        rainfall_baseline,
    )

    rainfall_metrics["persistence_baseline_mae"] = (
        rainfall_baseline_metrics["mae"]
    )
    rainfall_metrics["persistence_baseline_rmse"] = (
        rainfall_baseline_metrics["rmse"]
    )
    rainfall_metrics["mae_improvement_vs_baseline"] = (
        rainfall_baseline_metrics["mae"] - rainfall_metrics["mae"]
    )

    logger.info("Rainfall holdout metrics: %s", rainfall_metrics)

    # Model 2: forecast the next-hour rule-based risk score.
    risk_score_validation_metrics, risk_score_params = _select_regressor(
        "risk_score",
        X_train,
        train[TARGET_RISK_SCORE],
        X_validation,
        validation[TARGET_RISK_SCORE],
        clip_min=RISK_SCORE_MIN,
        clip_max=RISK_SCORE_MAX,
    )

    risk_score_model = make_model_pipeline(
        XGBRegressor(**risk_score_params)
    )
    risk_score_model.fit(X_train_pool, train_pool[TARGET_RISK_SCORE])

    risk_score_prediction = np.clip(
        risk_score_model.predict(X_test),
        RISK_SCORE_MIN,
        RISK_SCORE_MAX,
    )

    risk_score_metrics = regression_metrics(
        test[TARGET_RISK_SCORE],
        risk_score_prediction,
    )

    # Naive baseline: always predict the training-period mean risk score.
    # The candidate must beat it, otherwise the model learned nothing useful.
    mean_baseline = np.full(
        len(test),
        float(train_pool[TARGET_RISK_SCORE].mean()),
    )
    risk_score_baseline_metrics = regression_metrics(
        test[TARGET_RISK_SCORE],
        mean_baseline,
    )

    risk_score_metrics["mean_baseline_mae"] = (
        risk_score_baseline_metrics["mae"]
    )
    risk_score_metrics["mean_baseline_rmse"] = (
        risk_score_baseline_metrics["rmse"]
    )
    risk_score_metrics["mae_improvement_vs_baseline"] = (
        risk_score_baseline_metrics["mae"] - risk_score_metrics["mae"]
    )

    logger.info("Risk-score holdout metrics: %s", risk_score_metrics)

    # Model 3: classify the next-hour Gold risk level.
    # The encoder only maps class names to ids and is fitted on the training
    # period (train + validation); the test period is never seen here.
    label_encoder = LabelEncoder()
    label_encoder.fit(train_pool[TARGET_RISK_LEVEL])

    if len(label_encoder.classes_) < 2:
        raise ValueError(
            "Training data contains only one risk-level class. "
            "More historical class variation is required."
        )

    n_classes = len(label_encoder.classes_)

    y_train_codes = label_encoder.transform(train[TARGET_RISK_LEVEL])
    y_validation_codes = label_encoder.transform(
        validation[TARGET_RISK_LEVEL]
    )
    y_train_pool_codes = label_encoder.transform(
        train_pool[TARGET_RISK_LEVEL]
    )

    risk_level_validation_metrics, risk_level_params = _select_classifier(
        X_train,
        y_train_codes,
        X_validation,
        y_validation_codes,
        label_encoder,
    )

    risk_level_fit_params = dict(risk_level_params)
    risk_level_boost = float(risk_level_fit_params.pop("_minority_boost", 1.0))

    risk_level_model = make_model_pipeline(
        XGBClassifier(
            objective="binary:logistic"
            if n_classes == 2
            else "multi:softprob",
            eval_metric="logloss" if n_classes == 2 else "mlogloss",
            **risk_level_fit_params,
        )
    )

    risk_level_model.fit(
        X_train_pool,
        y_train_pool_codes,
        model__sample_weight=_balanced_sample_weight(
            y_train_pool_codes,
            n_classes,
            minority_boost=risk_level_boost,
        ),
    )

    predicted_level_ids = risk_level_model.predict(X_test).astype(int)

    if not np.isin(predicted_level_ids, np.arange(n_classes)).all():
        raise ValueError(
            "Risk-level model produced class ids outside the encoded range."
        )

    predicted_levels = label_encoder.inverse_transform(predicted_level_ids)
    actual_levels = test[TARGET_RISK_LEVEL].to_numpy()

    risk_level_metrics = classification_metrics(
        actual_levels,
        predicted_levels,
        list(RISK_LEVELS),
    )

    # Majority-class baseline: a classifier that always predicts the most
    # common training label. Macro-F1 is the metric that must be beaten.
    majority_class = (
        train_pool[TARGET_RISK_LEVEL].value_counts().index[0]
    )
    majority_prediction = np.full(len(test), majority_class)
    risk_level_baseline_metrics = classification_metrics(
        actual_levels,
        majority_prediction,
        list(RISK_LEVELS),
    )

    risk_level_metrics["majority_baseline_accuracy"] = (
        risk_level_baseline_metrics["accuracy"]
    )
    risk_level_metrics["majority_baseline_macro_f1"] = (
        risk_level_baseline_metrics["macro_f1"]
    )
    risk_level_metrics["macro_f1_improvement_vs_baseline"] = (
        risk_level_metrics["macro_f1"]
        - risk_level_baseline_metrics["macro_f1"]
    )

    logger.info("Risk-level holdout metrics: %s", risk_level_metrics)

    # These are candidates, not automatically promoted production models.
    model_version = (
        "xgb-" + datetime.now(timezone.utc).strftime("%y%m%d%H%M%S")
    )

    row_counts = {
        "total": int(len(data)),
        "train": int(len(train)),
        "validation": int(len(validation)),
        "train_pool": int(len(train_pool)),
        "test": int(len(test)),
        "purged": int(split_metadata["purged_rows"]),
    }

    save_candidate(
        "rainfall_candidate.joblib",
        build_artifact(
            model=rainfall_model,
            model_version=model_version,
            target_column=RAINFALL_TARGET_COLUMN,
            metrics=rainfall_metrics,
            validation_metrics=rainfall_validation_metrics,
            baseline_metrics=rainfall_baseline_metrics,
            hyperparameters=rainfall_params,
            split_metadata=split_metadata,
            row_counts=row_counts,
        ),
    )

    save_candidate(
        "risk_score_candidate.joblib",
        build_artifact(
            model=risk_score_model,
            model_version=model_version,
            target_column=RISK_SCORE_TARGET_COLUMN,
            metrics=risk_score_metrics,
            validation_metrics=risk_score_validation_metrics,
            baseline_metrics=risk_score_baseline_metrics,
            hyperparameters=risk_score_params,
            split_metadata=split_metadata,
            row_counts=row_counts,
        ),
    )

    save_candidate(
        "risk_level_candidate.joblib",
        build_artifact(
            model=risk_level_model,
            model_version=model_version,
            target_column=RISK_LEVEL_TARGET_COLUMN,
            metrics=risk_level_metrics,
            validation_metrics=risk_level_validation_metrics,
            baseline_metrics=risk_level_baseline_metrics,
            hyperparameters=risk_level_params,
            split_metadata=split_metadata,
            row_counts=row_counts,
            label_encoder=label_encoder,
        ),
    )

    logger.info(
        "Candidate training completed. Models still require evaluation "
        "and promotion before inference can use them."
    )


if __name__ == "__main__":
    main()
