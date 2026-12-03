"""SQL used by the analysis API.

Conventions
-----------
* ``gold.fact_hourly_risk.event_time`` is stored in **UTC**.
* Anything the dashboard presents as a calendar day or an hour of the day is
  converted to Egypt local time with ``AT TIME ZONE`` so the charts match what
  people in Egypt actually experience.
* ``risk_level`` values written by ``spark/silver_to_gold_load.py`` are English:
  ``Safe / Watch / Danger / Severe Danger``.  Keep that vocabulary in SQL.
"""

RISK_ALERT_LEVELS = "'Watch', 'Danger', 'Severe Danger'"
RISK_DANGER_LEVELS = "'Danger', 'Severe Danger'"

# Egypt's Windows time-zone id.  Using the OS time zone (instead of a fixed
# +2/+3 offset) keeps the conversion correct across the DST changes Egypt
# reintroduced in 2023.
CAIRO_TZ = "Egypt Standard Time"


def local_time(column: str = "event_time") -> str:
    """SQL expression that converts a naive UTC column to Egypt local time."""
    return (
        f"{column} AT TIME ZONE 'UTC' AT TIME ZONE '{CAIRO_TZ}'"
    )


# ---------------------------------------------------------------------------
# Current state
# ---------------------------------------------------------------------------

GET_CURRENT_STATUS_QUERY = f"""
SELECT
    f.city,
    f.event_time,
    f.avg_rainfall,
    f.rain_sum_24h,
    f.rain_sum_72h,
    f.risk_score,
    f.risk_level,
    d.latitude,
    d.longitude,
    d.elevation,
    d.slope_degree
FROM gold.fact_hourly_risk f
INNER JOIN gold.dim_location d ON f.city = d.city
WHERE f.event_time = (
    SELECT MAX(event_time)
    FROM gold.fact_hourly_risk
    WHERE city = f.city
);
"""

GET_CITY_HISTORY_QUERY = """
WITH latest_city_time AS (
    SELECT MAX(event_time) AS max_time
    FROM gold.fact_hourly_risk
    WHERE city = ?
)
SELECT
    f.city,
    f.event_time,
    f.avg_rainfall,
    f.rain_sum_24h,
    f.rain_sum_72h,
    f.risk_score,
    f.risk_level
FROM gold.fact_hourly_risk f
CROSS JOIN latest_city_time l
WHERE f.city = ?
  AND l.max_time IS NOT NULL
  AND f.event_time >= DATEADD(hour, -24, l.max_time)
ORDER BY f.event_time ASC;
"""

# Latest observation per city plus the score exactly one hour earlier.
# The previous version applied LAG() over the whole 650k-row table before
# filtering, which forced a full sort and also measured "previous available
# hour" rather than "previous hour".  This version seeks the latest row and the
# row at event_time - 1 hour through UQ_gold_city_time.
GET_CITIES_COMPARISON_QUERY = f"""
WITH latest AS (
    SELECT city, MAX(event_time) AS event_time
    FROM gold.fact_hourly_risk
    GROUP BY city
),
previous AS (
    SELECT f.city, f.risk_score AS prev_risk_score
    FROM gold.fact_hourly_risk f
    INNER JOIN latest l
        ON l.city = f.city
       AND l.event_time = DATEADD(hour, 1, f.event_time)
),
latest_pred AS (
    SELECT
        city,
        predicted_for,
        predicted_rainfall,
        predicted_risk_score,
        predicted_risk_level,
        ROW_NUMBER() OVER (
            PARTITION BY city
            ORDER BY predicted_for DESC, generated_at DESC
        ) AS rn
    FROM gold.predictions
)
SELECT
    f.city,
    f.event_time,
    f.avg_rainfall,
    f.rain_sum_24h,
    f.rain_sum_72h,
    f.risk_score,
    f.risk_level,
    COALESCE(f.risk_score - p.prev_risk_score, 0) AS risk_delta_1h,
    d.latitude,
    d.longitude,
    d.elevation,
    d.slope_degree,
    lp.predicted_for,
    ROUND(lp.predicted_rainfall, 2) AS predicted_rainfall,
    lp.predicted_risk_score,
    lp.predicted_risk_level
FROM latest l
INNER JOIN gold.fact_hourly_risk f
    ON f.city = l.city
   AND f.event_time = l.event_time
LEFT JOIN previous p ON p.city = l.city
LEFT JOIN latest_pred lp ON lp.city = l.city AND lp.rn = 1
INNER JOIN gold.dim_location d ON d.city = f.city
ORDER BY f.risk_score DESC, f.rain_sum_24h DESC;
"""

GET_LATEST_PREDICTIONS_QUERY = """
WITH ranked AS (
    SELECT
        p.city,
        p.predicted_for,
        p.predicted_rainfall,
        p.predicted_risk_score,
        p.predicted_risk_level,
        p.model_version,
        p.generated_at,
        ROW_NUMBER() OVER (
            PARTITION BY p.city
            ORDER BY p.predicted_for DESC, p.generated_at DESC
        ) AS rn
    FROM gold.predictions p
)
SELECT
    city,
    predicted_for,
    predicted_rainfall,
    predicted_risk_score,
    predicted_risk_level,
    model_version,
    generated_at
FROM ranked
WHERE rn = 1
ORDER BY predicted_risk_score DESC, city ASC;
"""

# ---------------------------------------------------------------------------
# Charts
# ---------------------------------------------------------------------------

# One row per city and calendar day (Egypt local date).  The old query grouped
# by city + date + hour, so every group held a single reading and avg == max;
# the two trend lines were identical and "total_rainfall" was one hour of rain.
GET_WEEKLY_TREND_QUERY = f"""
DECLARE @anchor DATETIME2 = (SELECT MAX(event_time) FROM gold.fact_hourly_risk);

SELECT
    city,
    CAST({local_time()} AS DATE) AS risk_date,
    ROUND(AVG(CAST(risk_score AS FLOAT)), 2) AS avg_risk_score,
    MAX(risk_score) AS max_risk_score,
    ROUND(SUM(avg_rainfall), 2) AS total_rainfall,
    SUM(CASE WHEN rain_sum_24h >= 1 THEN 1 ELSE 0 END) AS rainy_hours,
    SUM(CASE WHEN risk_level IN ({RISK_ALERT_LEVELS}) THEN 1 ELSE 0 END) AS alert_hours,
    COUNT(*) AS reading_hours
FROM gold.fact_hourly_risk
WHERE event_time >= DATEADD(day, ?, @anchor)
GROUP BY city, CAST({local_time()} AS DATE)
ORDER BY risk_date ASC, city ASC;
"""

# Hour-of-day profile in Egypt local time (the old query used UTC hours, which
# shifted every "peak hour" insight by two to three hours).
GET_HOURLY_PATTERN_QUERY = f"""
WITH readings AS (
    SELECT
        DATEPART(HOUR, {local_time()}) AS hour_of_day,
        avg_rainfall,
        rain_sum_24h,
        risk_score,
        risk_level
    FROM gold.fact_hourly_risk
)
SELECT
    hour_of_day,
    ROUND(AVG(avg_rainfall), 3) AS avg_hourly_rain,
    ROUND(AVG(CAST(risk_score AS FLOAT)), 2) AS avg_hourly_risk,
    COUNT(*) AS sample_count,
    SUM(CASE WHEN rain_sum_24h >= 1 THEN 1 ELSE 0 END) AS rainy_hours,
    SUM(CASE WHEN risk_level IN ({RISK_ALERT_LEVELS}) THEN 1 ELSE 0 END) AS alert_hours,
    ROUND(
        100.0 * SUM(CASE WHEN risk_level IN ({RISK_ALERT_LEVELS}) THEN 1 ELSE 0 END)
        / NULLIF(COUNT(*), 0),
        2
    ) AS alert_rate_pct
FROM readings
GROUP BY hour_of_day
ORDER BY hour_of_day ASC;
"""

GET_HOURLY_PATTERN_BY_CITY_QUERY = f"""
WITH readings AS (
    SELECT
        DATEPART(HOUR, {local_time()}) AS hour_of_day,
        avg_rainfall,
        rain_sum_24h,
        risk_score,
        risk_level
    FROM gold.fact_hourly_risk
    WHERE city = ?
)
SELECT
    hour_of_day,
    ROUND(AVG(avg_rainfall), 3) AS avg_hourly_rain,
    ROUND(AVG(CAST(risk_score AS FLOAT)), 2) AS avg_hourly_risk,
    COUNT(*) AS sample_count,
    SUM(CASE WHEN rain_sum_24h >= 1 THEN 1 ELSE 0 END) AS rainy_hours,
    SUM(CASE WHEN risk_level IN ({RISK_ALERT_LEVELS}) THEN 1 ELSE 0 END) AS alert_hours,
    ROUND(
        100.0 * SUM(CASE WHEN risk_level IN ({RISK_ALERT_LEVELS}) THEN 1 ELSE 0 END)
        / NULLIF(COUNT(*), 0),
        2
    ) AS alert_rate_pct
FROM readings
GROUP BY hour_of_day
ORDER BY hour_of_day ASC;
"""

# Deduplicate predictions per (city, predicted_for) keeping the newest
# generated_at so multiple model versions never double-count quality metrics.
GET_PREDICTIONS_VS_ACTUAL_QUERY = """
DECLARE @max_pred DATETIME2 = (SELECT MAX(predicted_for) FROM gold.predictions);

WITH dedup_pred AS (
    SELECT
        city,
        predicted_for,
        predicted_rainfall,
        predicted_risk_score,
        predicted_risk_level,
        model_version,
        generated_at,
        ROW_NUMBER() OVER (
            PARTITION BY city, predicted_for
            ORDER BY generated_at DESC
        ) AS rn
    FROM gold.predictions
    WHERE @max_pred IS NOT NULL
      AND predicted_for >= DATEADD(day, -7, @max_pred)
)
SELECT
    p.city,
    p.predicted_for,
    p.predicted_rainfall,
    p.predicted_risk_score,
    p.predicted_risk_level,
    p.model_version,
    p.generated_at,
    f.avg_rainfall AS actual_rainfall,
    f.risk_score AS actual_risk_score,
    f.risk_level AS actual_risk_level
FROM dedup_pred p
LEFT JOIN gold.fact_hourly_risk f
    ON p.city = f.city AND p.predicted_for = f.event_time
WHERE p.rn = 1
ORDER BY p.city ASC, p.predicted_for ASC;
"""

# Evenly spread rainy hours across the full history.  The old query returned
# only the 500 most recent rainy rows, which meant one storm dominated the
# chart and the rest of the record was invisible.
GET_SOIL_VS_RISK_QUERY = """
WITH rainy AS (
    SELECT
        s.city,
        s.event_time,
        ROUND(s.soil_moisture_0_to_7cm, 3) AS soil_moisture,
        ROUND(s.rain_sum_24h, 2) AS rain_sum_24h,
        g.risk_score,
        g.risk_level,
        ROW_NUMBER() OVER (ORDER BY s.event_time, s.city) AS rn,
        COUNT(*) OVER () AS total_rows
    FROM silver.fact_weather_features s
    INNER JOIN gold.fact_hourly_risk g
        ON s.city = g.city AND s.event_time = g.event_time
    WHERE s.rain_sum_24h >= 1
)
SELECT
    city,
    event_time,
    soil_moisture,
    rain_sum_24h,
    risk_score,
    risk_level
FROM rainy
WHERE rn % CASE WHEN total_rows > 600 THEN total_rows / 600 ELSE 1 END = 0
ORDER BY event_time DESC;
"""

# How risk responds to 24h accumulated rainfall.  This is the clearest single
# proof that the risk model reacts to the hazard rather than only to terrain.
GET_RAIN_RESPONSE_QUERY = f"""
WITH bucketed AS (
    SELECT
        CASE
            WHEN rain_sum_24h < 1 THEN 'dry'
            WHEN rain_sum_24h < 5 THEN '1-5'
            WHEN rain_sum_24h < 10 THEN '5-10'
            WHEN rain_sum_24h < 20 THEN '10-20'
            WHEN rain_sum_24h < 40 THEN '20-40'
            ELSE '40+'
        END AS bucket,
        CASE
            WHEN rain_sum_24h < 1 THEN 0
            WHEN rain_sum_24h < 5 THEN 1
            WHEN rain_sum_24h < 10 THEN 2
            WHEN rain_sum_24h < 20 THEN 3
            WHEN rain_sum_24h < 40 THEN 4
            ELSE 5
        END AS bucket_order,
        avg_rainfall,
        risk_score,
        risk_level
    FROM gold.fact_hourly_risk
)
SELECT
    bucket,
    bucket_order,
    COUNT(*) AS sample_hours,
    ROUND(AVG(CAST(risk_score AS FLOAT)), 2) AS avg_risk,
    MAX(risk_score) AS max_risk,
    ROUND(AVG(avg_rainfall), 2) AS avg_hourly_rain,
    SUM(CASE WHEN risk_level IN ({RISK_ALERT_LEVELS}) THEN 1 ELSE 0 END) AS alert_hours,
    SUM(CASE WHEN risk_level IN ({RISK_DANGER_LEVELS}) THEN 1 ELSE 0 END) AS danger_hours,
    ROUND(
        100.0 * SUM(CASE WHEN risk_level IN ({RISK_ALERT_LEVELS}) THEN 1 ELSE 0 END)
        / NULLIF(COUNT(*), 0),
        1
    ) AS alert_rate_pct
FROM bucketed
GROUP BY bucket, bucket_order
ORDER BY bucket_order ASC;
"""

# Seasonality in Egypt local time.  The record covers about five years, so the
# chart can compare "an average year" instead of raw totals dominated by however
# many years each calendar month happened to include.
GET_SEASONALITY_QUERY = f"""
DECLARE @years FLOAT = (
    SELECT DATEDIFF(day, MIN(event_time), MAX(event_time)) / 365.25
    FROM gold.fact_hourly_risk
);

WITH monthly AS (
    SELECT
        MONTH({local_time()}) AS month,
        COUNT(*) AS sample_hours,
        SUM(CASE WHEN rain_sum_24h >= 1 THEN 1 ELSE 0 END) AS rainy_hours,
        SUM(CASE WHEN risk_level IN ({RISK_ALERT_LEVELS}) THEN 1 ELSE 0 END) AS alert_hours,
        SUM(CASE WHEN risk_level IN ({RISK_DANGER_LEVELS}) THEN 1 ELSE 0 END) AS danger_hours,
        ROUND(SUM(avg_rainfall), 1) AS total_rainfall,
        ROUND(AVG(CASE WHEN rain_sum_24h >= 1 THEN CAST(risk_score AS FLOAT) END), 2) AS avg_rainy_risk
    FROM gold.fact_hourly_risk
    GROUP BY MONTH({local_time()})
)
SELECT
    month,
    sample_hours,
    rainy_hours,
    alert_hours,
    danger_hours,
    total_rainfall,
    avg_rainy_risk,
    ROUND(@years, 1) AS years_covered,
    ROUND(rainy_hours / NULLIF(@years, 0), 1) AS rainy_hours_per_year,
    ROUND(alert_hours / NULLIF(@years, 0), 1) AS alert_hours_per_year,
    ROUND(danger_hours / NULLIF(@years, 0), 1) AS danger_hours_per_year
FROM monthly
ORDER BY month ASC;
"""

# Strongest rainy city-days in the record.  One row per city and local date,
# showing the risk at the wettest hour plus the day's total rainfall.
GET_TOP_EVENTS_QUERY = f"""
WITH local AS (
    SELECT
        city,
        event_time,
        {local_time()} AS local_time,
        risk_score,
        risk_level,
        rain_sum_24h,
        rain_sum_72h,
        avg_rainfall
    FROM gold.fact_hourly_risk
),
daily AS (
    SELECT
        city,
        CAST(local_time AS DATE) AS event_date,
        SUM(avg_rainfall) AS total_rainfall
    FROM local
    GROUP BY city, CAST(local_time AS DATE)
),
rainy AS (
    SELECT
        city,
        event_time,
        local_time,
        risk_score,
        risk_level,
        rain_sum_24h,
        rain_sum_72h
    FROM local
    WHERE rain_sum_24h >= 1
),
ranked AS (
    SELECT
        city,
        local_time,
        risk_score,
        risk_level,
        rain_sum_24h,
        rain_sum_72h,
        ROW_NUMBER() OVER (
            PARTITION BY city, CAST(local_time AS DATE)
            ORDER BY rain_sum_24h DESC, risk_score DESC, event_time ASC
        ) AS rn
    FROM rainy
),
top_days AS (
    SELECT TOP 12
        city,
        CAST(local_time AS DATE) AS event_date,
        local_time,
        risk_score,
        risk_level,
        rain_sum_24h,
        rain_sum_72h
    FROM ranked
    WHERE rn = 1
    ORDER BY rain_sum_24h DESC, risk_score DESC
)
SELECT
    t.city,
    t.event_date,
    DATEPART(HOUR, t.local_time) AS peak_hour,
    ROUND(t.rain_sum_24h, 2) AS rain_sum_24h,
    ROUND(t.rain_sum_72h, 2) AS rain_sum_72h,
    t.risk_score,
    t.risk_level,
    ROUND(d.total_rainfall, 1) AS total_rainfall
FROM top_days t
INNER JOIN daily d
    ON d.city = t.city
   AND d.event_date = t.event_date
ORDER BY t.rain_sum_24h DESC, t.risk_score DESC;
"""

# Long-run profile per city: how often it rains, how often it alerts, and how
# bad it gets.  Unlike the "current status" snapshot this is not weather-noise
# dependent, so it is a fair city-to-city comparison for the presentation.
GET_CITY_PROFILES_QUERY = f"""
SELECT
    f.city,
    COUNT(*) AS hours,
    SUM(CASE WHEN f.rain_sum_24h >= 1 THEN 1 ELSE 0 END) AS rainy_hours,
    SUM(CASE WHEN f.risk_level IN ({RISK_ALERT_LEVELS}) THEN 1 ELSE 0 END) AS alert_hours,
    SUM(CASE WHEN f.risk_level IN ({RISK_DANGER_LEVELS}) THEN 1 ELSE 0 END) AS danger_hours,
    ROUND(MAX(f.rain_sum_24h), 2) AS max_rain_24h,
    MAX(f.risk_score) AS max_risk_score,
    ROUND(AVG(CAST(f.risk_score AS FLOAT)), 1) AS avg_risk_score,
    ROUND(
        100.0 * SUM(CASE WHEN f.risk_level IN ({RISK_ALERT_LEVELS}) THEN 1 ELSE 0 END)
        / NULLIF(COUNT(*), 0),
        2
    ) AS alert_rate_pct,
    d.elevation,
    d.slope_degree
FROM gold.fact_hourly_risk f
INNER JOIN gold.dim_location d ON d.city = f.city
GROUP BY f.city, d.elevation, d.slope_degree
ORDER BY alert_rate_pct DESC, max_risk_score DESC;
"""

# Freshness / coverage metadata.  The dashboard is honest about how old the
# warehouse is instead of presenting a month-old reading as "now".
GET_META_QUERY = """
DECLARE @data_as_of DATETIME2 = (SELECT MAX(event_time) FROM gold.fact_hourly_risk);

SELECT
    @data_as_of AS data_as_of,
    (SELECT MIN(event_time) FROM gold.fact_hourly_risk) AS history_start,
    (SELECT COUNT_BIG(*) FROM gold.fact_hourly_risk) AS total_rows,
    (SELECT COUNT(DISTINCT city) FROM gold.fact_hourly_risk) AS monitored_cities,
    (SELECT COUNT(DISTINCT CAST(event_time AS DATE)) FROM gold.fact_hourly_risk) AS days_with_data,
    (SELECT MAX(predicted_for) FROM gold.predictions) AS latest_prediction_for,
    (SELECT TOP 1 model_version
     FROM gold.predictions
     ORDER BY generated_at DESC) AS latest_model_version,
    (SELECT MAX(generated_at) FROM gold.predictions) AS latest_prediction_generated_at,
    DATEDIFF(minute, @data_as_of, SYSUTCDATETIME()) AS minutes_since_latest,
    DATEDIFF(hour, @data_as_of, SYSUTCDATETIME()) AS hours_since_latest;
"""

# ---------------------------------------------------------------------------
# Extended presentation analytics (yearly trend, storm replay, risk drivers)
# ---------------------------------------------------------------------------

GET_YEARLY_TREND_QUERY = f"""
WITH local_rows AS (
    SELECT
        city,
        {local_time()} AS local_time,
        avg_rainfall,
        rain_sum_24h,
        risk_score,
        risk_level
    FROM gold.fact_hourly_risk
)
SELECT
    YEAR(local_time) AS year,
    COUNT(*) AS sample_hours,
    SUM(CASE WHEN rain_sum_24h >= 1 THEN 1 ELSE 0 END) AS rainy_hours,
    SUM(CASE WHEN risk_level = 'Watch' THEN 1 ELSE 0 END) AS watch_hours,
    SUM(CASE WHEN risk_level = 'Danger' THEN 1 ELSE 0 END) AS danger_hours,
    SUM(CASE WHEN risk_level = 'Severe Danger' THEN 1 ELSE 0 END) AS severe_hours,
    SUM(CASE WHEN risk_level IN ({RISK_ALERT_LEVELS}) THEN 1 ELSE 0 END) AS alert_hours,
    ROUND(SUM(avg_rainfall), 1) AS total_rainfall,
    ROUND(MAX(rain_sum_24h), 2) AS max_rain_24h,
    MAX(risk_score) AS max_risk_score,
    COUNT(DISTINCT CASE WHEN risk_level IN ({RISK_ALERT_LEVELS}) THEN CAST(local_time AS DATE) END) AS storm_days
FROM local_rows
GROUP BY YEAR(local_time)
ORDER BY year ASC;
"""

# Hourly [-36h, +36h] replay window around the peak hour of a given (city, date).
GET_STORM_REPLAY_QUERY = f"""
DECLARE @target_city NVARCHAR(50) = ?;
DECLARE @target_date DATE = CAST(? AS DATE);
DECLARE @peak_utc DATETIME2 = (
    SELECT TOP 1 event_time
    FROM gold.fact_hourly_risk
    WHERE city = @target_city
      AND CAST({local_time()} AS DATE) = @target_date
    ORDER BY rain_sum_24h DESC, risk_score DESC, event_time ASC
);

SELECT
    g.city,
    g.event_time,
    CAST({local_time('g.event_time')} AS DATETIME2) AS local_time,
    ROUND(g.avg_rainfall, 2) AS avg_rainfall,
    ROUND(g.rain_sum_24h, 2) AS rain_sum_24h,
    ROUND(g.rain_sum_72h, 2) AS rain_sum_72h,
    ROUND(s.soil_moisture_0_to_7cm, 3) AS soil_moisture,
    g.risk_score,
    g.risk_level,
    @peak_utc AS peak_event_time
FROM gold.fact_hourly_risk g
LEFT JOIN silver.fact_weather_features s
    ON s.city = g.city AND s.event_time = g.event_time
WHERE @peak_utc IS NOT NULL
  AND g.city = @target_city
  AND g.event_time BETWEEN DATEADD(hour, -36, @peak_utc) AND DATEADD(hour, 36, @peak_utc)
ORDER BY g.event_time ASC;
"""

GET_RISK_DRIVERS_CURRENT_QUERY = """
WITH latest AS (
    SELECT city, MAX(event_time) AS event_time
    FROM gold.fact_hourly_risk
    GROUP BY city
)
SELECT
    g.city,
    g.event_time,
    g.risk_score,
    g.risk_level,
    s.rain_sum_1h,
    s.rain_sum_3h,
    s.rain_sum_6h,
    s.rain_sum_24h,
    s.rain_sum_72h,
    s.soil_moisture_0_to_7cm,
    s.elevation,
    s.slope_degree
FROM latest l
INNER JOIN gold.fact_hourly_risk g
    ON g.city = l.city AND g.event_time = l.event_time
INNER JOIN silver.fact_weather_features s
    ON s.city = g.city AND s.event_time = g.event_time
ORDER BY g.risk_score DESC, g.city ASC;
"""

GET_RISK_DRIVERS_PEAK_QUERY = f"""
WITH rainy AS (
    SELECT
        city,
        event_time,
        CAST({local_time()} AS DATE) AS event_date,
        risk_score,
        risk_level,
        rain_sum_24h
    FROM gold.fact_hourly_risk
    WHERE rain_sum_24h >= 1
),
ranked AS (
    SELECT
        city,
        event_time,
        event_date,
        risk_score,
        risk_level,
        rain_sum_24h,
        ROW_NUMBER() OVER (
            PARTITION BY city, event_date
            ORDER BY risk_score DESC, rain_sum_24h DESC, event_time ASC
        ) AS rn
    FROM rainy
),
top_peaks AS (
    SELECT TOP 8
        city,
        event_time,
        event_date,
        risk_score,
        risk_level
    FROM ranked
    WHERE rn = 1
    ORDER BY risk_score DESC, rain_sum_24h DESC
)
SELECT
    p.city,
    p.event_time,
    p.event_date,
    p.risk_score,
    p.risk_level,
    s.rain_sum_1h,
    s.rain_sum_3h,
    s.rain_sum_6h,
    s.rain_sum_24h,
    s.rain_sum_72h,
    s.soil_moisture_0_to_7cm,
    s.elevation,
    s.slope_degree
FROM top_peaks p
INNER JOIN silver.fact_weather_features s
    ON s.city = p.city AND s.event_time = p.event_time
ORDER BY p.risk_score DESC, s.rain_sum_24h DESC;
"""

GET_EARLY_WARNING_HOURS_QUERY = f"""
SELECT
    city,
    event_time,
    risk_score,
    risk_level
FROM gold.fact_hourly_risk
WHERE risk_level IN ({RISK_ALERT_LEVELS})
ORDER BY city ASC, event_time ASC;
"""

GET_WEATHER_SIGNATURE_QUERY = """
SELECT
    g.risk_level,
    COUNT_BIG(*) AS sample_hours,
    ROUND(AVG(s.relative_humidity_2m), 1) AS avg_humidity_pct,
    ROUND(AVG(s.cloudcover), 1) AS avg_cloudcover_pct,
    ROUND(AVG(s.surface_pressure), 1) AS avg_pressure_hpa,
    ROUND(AVG(s.windspeed_10m), 1) AS avg_windspeed_kmh,
    ROUND(AVG(s.soil_moisture_0_to_7cm), 3) AS avg_soil_moisture,
    ROUND(AVG(s.precipitation), 3) AS avg_rain_1h,
    ROUND(AVG(s.rain_sum_24h), 2) AS avg_rain_24h
FROM gold.fact_hourly_risk g
INNER JOIN silver.fact_weather_features s
    ON s.city = g.city AND s.event_time = g.event_time
GROUP BY g.risk_level;
"""
