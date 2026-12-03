import { useEffect, useMemo, useRef, useState } from "react";

// Empty by default: requests go to /analysis/... on the Vite origin and the dev
// proxy (vite.config.js) forwards them to http://127.0.0.1:8000, which avoids
// CORS. Set VITE_ANALYSIS_API_BASE=http://127.0.0.1:8000 only if the backend
// itself allows the frontend origin.
const API_BASE = import.meta.env.VITE_ANALYSIS_API_BASE ?? "";

const CACHE_TTL_MS = 60_000;
const LOCALES = { ar: "ar-u-nu-latn", en: "en" };

const labels = {
  ar: {
    eyebrow: "قسم التحليلات",
    refresh: "تحديث البيانات",
    statusTitle: "تفاصيل المدينة المحددة",
    kpiTitle: "مؤشرات الأداء",
    historyTitle: "آخر 24 ساعة",
    loading: "جاري التحميل...",
    empty: "لا توجد بيانات متاحة.",
    retryHint: "تحقق من تشغيل الـ backend على المنفذ 8000 ثم اضغط تحديث.",
    serverError: "رد الخادم برمز",
    networkError: "تعذّر الاتصال بخدمة التحليل.",
    risk: "مستوى الخطورة",
    score: "درجة الخطورة",
    rainfall: "متوسط الأمطار",
    rain24: "أمطار 24 ساعة",
    rain72: "أمطار 72 ساعة",
    updated: "آخر تحديث",
    mm: "ملم",
    yes: "نعم",
    no: "لا",
    safe: "آمن",
    watch: "مراقبة",
    danger: "خطر",
    severe: "خطر شديد",
    metricLabel: "المقياس",
    chartAria: "رسم بياني لآخر 24 ساعة",
    selectedCity: "المدينة المحددة",
    noMetric: "لا توجد قيم رقمية في بيانات السجل.",
    noData: "لا توجد بيانات حالية متاحة.",
    noHistory: "لا توجد قراءات خلال آخر 24 ساعة لهذه المنطقة.",
    tabsAria: "أقسام التحليلات",
    tabOverview: "نظرة عامة",
    tabTrends: "الاتجاهات",
    tabForecasts: "التوقعات",
    tabCities: "مقارنة المدن",
    tabEnvironment: "العوامل البيئية",
    dataAsOf: "البيانات حتى",
    dataFresh: "بيانات حديثة",
    dataStale: "بيانات قديمة",
    staleAgo: "آخر قراءة منذ",
    daysAgo: "يومًا",
    daysUnit: "يوم",
    hoursAgo: "ساعة",
    minutesAgo: "دقيقة",
    coverage: "تغطية السجل",
    records: "قراءة",
    citiesUnit: "مدينة",
    city: "المدينة",
    liveData: "تم تحديث البيانات خلال آخر 24 ساعة.",
    modelTag: "النموذج",
  },
  en: {
    eyebrow: "Analytics",
    refresh: "Refresh data",
    statusTitle: "Selected city details",
    kpiTitle: "Key indicators",
    historyTitle: "Last 24 hours",
    loading: "Loading...",
    empty: "No data available.",
    retryHint: "Check that the backend is running on port 8000, then press refresh.",
    serverError: "Server responded with status",
    networkError: "Could not reach the analysis service.",
    risk: "Risk level",
    score: "Risk score",
    rainfall: "Avg rainfall",
    rain24: "24h rainfall",
    rain72: "72h rainfall",
    updated: "Last updated",
    mm: "mm",
    yes: "Yes",
    no: "No",
    safe: "Safe",
    watch: "Watch",
    danger: "Danger",
    severe: "Severe Danger",
    metricLabel: "Metric",
    chartAria: "24-hour history chart",
    selectedCity: "Selected city",
    noMetric: "The history data has no numeric values.",
    noData: "No current data available.",
    noHistory: "No readings in the last 24 hours for this region.",
    tabsAria: "Analytics sections",
    tabOverview: "Overview",
    tabTrends: "Trends",
    tabForecasts: "Forecasts",
    tabCities: "City comparison",
    tabEnvironment: "Environmental factors",
    dataAsOf: "Data as of",
    dataFresh: "Data is fresh",
    dataStale: "Data is stale",
    staleAgo: "Last reading",
    daysAgo: "days ago",
    daysUnit: "days",
    hoursAgo: "hours ago",
    minutesAgo: "min ago",
    coverage: "Record coverage",
    records: "readings",
    citiesUnit: "cities",
    city: "City",
    liveData: "Data was refreshed within the last 24 hours.",
    modelTag: "Model",
  },
};

const riskNames = {
  safe: "safe",
  watch: "watch",
  danger: "danger",
  "severe danger": "severe",
  severe: "severe",
  "آمن": "safe",
  "مراقبة": "watch",
  "خطر": "danger",
  "خطر شديد": "severe",
};

// Known KPI keys get an Arabic label; anything else falls back to the label or
// key returned by the API (humanized), so no KPI is dropped.
const kpiLabels = {
  // Keys returned by GET /analysis/kpis/extended (kpi_calculations.py)
  total_monitored_cities: { ar: "المدن التي لها بيانات", en: "Cities with data" },
  critical_risk_count: { ar: "مدن في خطر شديد", en: "Severe-danger cities" },
  warning_risk_count: { ar: "مدن في حالة خطر", en: "Danger cities" },
  severe_danger_count: { ar: "مدن في خطر شديد", en: "Severe-danger cities" },
  danger_count: { ar: "مدن في حالة خطر", en: "Danger cities" },
  watch_count: { ar: "مدن تحت المراقبة", en: "Watch cities" },
  safe_count: { ar: "مدن آمنة", en: "Safe cities" },
  highest_risk_city: { ar: "أعلى مدينة خطورة", en: "Highest-risk city" },
  highest_risk_score: { ar: "أعلى درجة خطورة", en: "Highest risk score" },
  max_rain_72h: { ar: "أعلى أمطار خلال 72 ساعة", en: "Max 72h rainfall" },
  active_rain_cities: { ar: "مدن بها مطر الآن", en: "Cities raining now" },
  escalating_cities_count: { ar: "مدن ترتفع خطورتها", en: "Escalating cities" },
  predicted_high_risk_count: { ar: "تنبؤات عالية الخطورة", en: "High-risk forecasts" },
  max_rain_24h: { ar: "أعلى أمطار خلال 24 ساعة", en: "Max 24h rainfall" },
  total_cities: { ar: "إجمالي المدن", en: "Total cities" },
  cities_at_risk: { ar: "مدن في خطر", en: "Cities at risk" },
  avg_risk_score: { ar: "متوسط درجة الخطورة", en: "Average risk score" },
  max_risk_score: { ar: "أعلى درجة خطورة", en: "Highest risk score" },
  min_risk_score: { ar: "أدنى درجة خطورة", en: "Lowest risk score" },
  avg_rainfall: { ar: "متوسط الأمطار", en: "Average rainfall" },
  max_rainfall: { ar: "أعلى هطول أمطار", en: "Peak rainfall" },
  total_rainfall: { ar: "إجمالي الأمطار", en: "Total rainfall" },
};

// Candidate field names. Only fields that really exist in a response are shown.
const CITY_KEYS = ["city", "city_name", "name", "location"];
const SCORE_KEYS = ["risk_score", "score"];
const LEVEL_KEYS = ["risk_level", "level", "risk_category", "category"];
const RAIN24_KEYS = ["rain_sum_24h"];
const RAIN72_KEYS = ["rain_sum_72h"];
const RAIN_KEYS = [
  "avg_rainfall",
  "rainfall_mm",
  "rainfall",
  "rain_mm",
  "rain",
  "precipitation_mm",
  "precipitation",
  "precip_mm",
];
const TIME_KEYS = [
  "event_time",
  "timestamp",
  "time",
  "datetime",
  "date",
  "observed_at",
  "updated_at",
  "generated_at",
  "hour",
  "ts",
];
const LIST_KEYS = [
  "cities",
  "statuses",
  "items",
  "results",
  "history",
  "records",
  "points",
  "readings",
  "rows",
  "data",
];
const NESTED_KEYS = ["current", "latest", "metrics", "weather", "data"];

/* ---------- request layer: cache + in-flight dedupe ---------- */

const cache = new Map();
const inflight = new Map();

function getJson(path, force = false) {
  if (!force) {
    const hit = cache.get(path);
    if (hit && Date.now() - hit.time < CACHE_TTL_MS) {
      return Promise.resolve(hit.data);
    }
    if (inflight.has(path)) return inflight.get(path);
  }

  const promise = fetch(`${API_BASE}${path}`, {
    headers: { Accept: "application/json" },
  })
    .then(async (response) => {
      let body = null;
      let parsed = true;
      try {
        body = await response.json();
      } catch {
        parsed = false;
      }
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status}`);
        error.status = response.status;
        error.detail = typeof body?.detail === "string" ? body.detail : "";
        throw error;
      }
      if (!parsed) {
        const error = new Error("Invalid JSON");
        error.status = response.status;
        throw error;
      }
      cache.set(path, { time: Date.now(), data: body });
      return body;
    })
    .finally(() => {
      inflight.delete(path);
    });

  inflight.set(path, promise);
  return promise;
}

function useResource(path, reloadKey) {
  const [state, setState] = useState({
    status: path ? "loading" : "idle",
    data: null,
    error: null,
  });
  const seenReload = useRef(reloadKey);

  useEffect(() => {
    if (!path) {
      setState({ status: "idle", data: null, error: null });
      return undefined;
    }

    // Bypass the cache only when the refresh button was pressed.
    const force = seenReload.current !== reloadKey;
    seenReload.current = reloadKey;

    let cancelled = false;
    setState({ status: "loading", data: null, error: null });

    getJson(path, force)
      .then((data) => {
        if (!cancelled) setState({ status: "success", data, error: null });
      })
      .catch((error) => {
        if (!cancelled) setState({ status: "error", data: null, error });
      });

    return () => {
      cancelled = true;
    };
  }, [path, reloadKey]);

  return state;
}

/* ---------- response normalizers ---------- */

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function toNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function pick(source, keys) {
  if (!isPlainObject(source)) return undefined;
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) return source[key];
  }
  for (const nestedKey of NESTED_KEYS) {
    const nested = source[nestedKey];
    if (isPlainObject(nested)) {
      for (const key of keys) {
        if (nested[key] !== undefined && nested[key] !== null) return nested[key];
      }
    }
  }
  return undefined;
}

// Accepts an array, an object wrapping an array, or an object keyed by city.
function toList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isPlainObject(payload)) return [];

  for (const key of LIST_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  for (const key of LIST_KEYS) {
    if (isPlainObject(payload[key])) {
      const inner = toList(payload[key]);
      if (inner.length) return inner;
    }
  }

  const entries = Object.entries(payload);
  if (entries.length && entries.every(([, value]) => isPlainObject(value))) {
    return entries.map(([key, value]) => ({ city: key, ...value }));
  }
  return [];
}

function parseTime(value) {
  if (value === null || value === undefined || value === "") return null;
  let date;
  if (typeof value === "number") {
    date = new Date(value < 1e12 ? value * 1000 : value);
  } else if (typeof value === "string") {
    let raw = value.trim();
    // API times are UTC; add Z when the string carries no offset.
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw)) {
      raw = `${raw.replace(" ", "T")}Z`;
    }
    date = new Date(raw);
  } else {
    return null;
  }
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatTime(value, lang, options) {
  const date = parseTime(value);
  if (!date) return typeof value === "string" ? value : "";
  return new Intl.DateTimeFormat(LOCALES[lang] ?? lang, options).format(date);
}

// Year included so an old reading (e.g. "Jan 1, 2025") is obviously not live.
const DATE_TIME = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};
const DATE_ONLY = { year: "numeric", month: "short", day: "numeric" };
const HOUR_ONLY = { hour: "2-digit", minute: "2-digit", hour12: false };

function formatNumber(value, lang) {
  return new Intl.NumberFormat(LOCALES[lang] ?? lang, {
    maximumFractionDigits: 2,
  }).format(value);
}

// Calendar month names (1-12) without depending on the user's current date.
function formatMonth(month, lang) {
  const date = new Date(Date.UTC(2020, month - 1, 1));
  return new Intl.DateTimeFormat(LOCALES[lang] ?? lang, {
    month: "short",
    timeZone: "UTC",
  }).format(date);
}

// Date-only values (e.g. "2024-02-16") are formatted in UTC so a negative local
// offset cannot shift the event to the previous day.
function formatDate(value, lang) {
  const date = parseTime(value);
  if (!date) return String(value ?? "");
  return new Intl.DateTimeFormat(LOCALES[lang] ?? lang, {
    ...DATE_ONLY,
    timeZone: "UTC",
  }).format(date);
}

// Rainfall bucket ids come from SQL as "dry", "1-5", "5-10", ... "40+".
function bucketLabel(bucket, chartText) {
  if (bucket === "dry") return chartText.bucketDry;
  if (typeof bucket !== "string" || bucket === "") return "";
  return `${bucket.replace("-", "–")} ${chartText.rainBucketUnit}`;
}

function riskKeyOf(level) {
  if (typeof level !== "string") return null;
  return riskNames[level.trim().toLowerCase()] ?? null;
}

function humanize(key) {
  const spaced = String(key).replace(/[_-]+/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

// "St_Catherine", "St. Catherine" and "st catherine" all normalize to the same key.
function nameKey(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9؀-ۿ]/g, "");
}

function regionKeys(region) {
  return [region.id, region.en, region.ar, ...(region.aliases ?? [])].map(nameKey);
}

// Match one API record to the canonical region list by id / name. Records that
// match no canonical region are ignored: the list is fixed by the project.
function findRecord(region, rows) {
  const keys = regionKeys(region);
  return rows.find((row) => row.city && keys.includes(nameKey(row.city))) ?? null;
}

function normalizeStatus(item) {
  const level = pick(item, LEVEL_KEYS);
  return {
    city: pick(item, CITY_KEYS),
    score: toNumber(pick(item, SCORE_KEYS)),
    level: typeof level === "string" ? level : null,
    rain: toNumber(pick(item, RAIN_KEYS)),
    rain24: toNumber(pick(item, RAIN24_KEYS)),
    rain72: toNumber(pick(item, RAIN72_KEYS)),
    time: pick(item, TIME_KEYS),
  };
}

function normalizeKpis(payload) {
  const wrapperKeys = ["kpis", "cards", "metrics", "summary", "statistics", "data"];
  let source = payload;

  if (isPlainObject(payload)) {
    for (const key of wrapperKeys) {
      if (Array.isArray(payload[key]) || isPlainObject(payload[key])) {
        source = payload[key];
        break;
      }
    }
  }

  if (Array.isArray(source)) {
    return source
      .filter(isPlainObject)
      .map((item, index) => {
        const key = item.key ?? item.id ?? item.name ?? item.label ?? item.title;
        return {
          id: String(key ?? index),
          key: typeof key === "string" ? key : null,
          label: item.label ?? item.title ?? item.name ?? key,
          value: item.value ?? item.count ?? item.total ?? item.average ?? null,
          unit: typeof item.unit === "string" ? item.unit : "",
        };
      })
      .filter((item) => item.value !== null && typeof item.value !== "object");
  }

  if (!isPlainObject(source)) return [];

  const rows = [];
  for (const [key, value] of Object.entries(source)) {
    if (value === null || value === undefined) continue;
    if (typeof value !== "object") {
      rows.push({ id: key, key, label: key, value, unit: "" });
    } else if (isPlainObject(value)) {
      for (const [innerKey, innerValue] of Object.entries(value)) {
        if (innerValue !== null && typeof innerValue !== "object") {
          rows.push({
            id: `${key}.${innerKey}`,
            key: `${key}_${innerKey}`,
            label: `${humanize(key)} · ${humanize(innerKey)}`,
            value: innerValue,
            unit: "",
          });
        }
      }
    }
  }
  return rows;
}

function normalizeHistory(payload) {
  const points = toList(payload)
    .filter(isPlainObject)
    .map((item, index) => ({
      index,
      time: pick(item, TIME_KEYS),
      score: toNumber(pick(item, SCORE_KEYS)),
      rain: toNumber(pick(item, RAIN_KEYS)),
      rain24: toNumber(pick(item, RAIN24_KEYS)),
    }));

  const allDated = points.length > 0 && points.every((p) => parseTime(p.time));
  if (allDated) {
    points.sort((a, b) => parseTime(a.time) - parseTime(b.time));
  }
  return points;
}

/* ---------- small presentational pieces ---------- */

// analysis_api.py raises HTTPException(404) inside `try ... except Exception`,
// so the 404 is caught and re-sent as a 500 whose detail starts with
// "404: No history found...". Treat both shapes as "no record for this region".
function isNoRecord(error) {
  return (
    error?.status === 404 ||
    (error?.status === 500 && /no history found/i.test(error?.detail ?? ""))
  );
}

function StateMessage({ state, text, children, isEmpty, emptyText, notFoundIsEmpty }) {
  if (state.status === "loading" || state.status === "idle") {
    return (
      <p className="analysis-note" role="status">
        {text.loading}
      </p>
    );
  }
  // For per-region endpoints, a 404 means "no record for this region".
  if (state.status === "error" && notFoundIsEmpty && isNoRecord(state.error)) {
    return <p className="analysis-note">{emptyText ?? text.empty}</p>;
  }
  if (state.status === "error") {
    return (
      <div className="analysis-error" role="alert">
        <p>
          {state.error?.status
            ? `${text.serverError} ${state.error.status}.`
            : text.networkError}
        </p>
        <p className="analysis-note">{text.retryHint}</p>
      </div>
    );
  }
  if (isEmpty) return <p className="analysis-note">{emptyText ?? text.empty}</p>;
  return children;
}

function FreshnessBanner({ meta, text, lang }) {
  if (!meta) return null;

  const hours = meta.hoursSinceLatest;
  const mins = meta.minutesSinceLatest;
  const days = hours !== null ? Math.floor(hours / 24) : null;
  const ageLabel =
    hours === null
      ? ""
      : hours >= 48
        ? `${formatNumber(days, lang)} ${text.daysAgo}`
        : hours >= 1
          ? `${formatNumber(hours, lang)} ${text.hoursAgo}`
          : mins !== null
            ? `${formatNumber(Math.max(0, mins), lang)} ${text.minutesAgo}`
            : "";

  const coverage = [];
  if (meta.totalRows !== null) coverage.push(`${formatNumber(meta.totalRows, lang)} ${text.records}`);
  if (meta.cities !== null) coverage.push(`${formatNumber(meta.cities, lang)} ${text.citiesUnit}`);
  if (meta.daysWithData !== null) coverage.push(`${formatNumber(meta.daysWithData, lang)} ${text.daysUnit}`);

  return (
    <div className={`data-freshness ${meta.isStale ? "is-stale" : "is-fresh"}`} role="status">
      <span className="freshness-badge">{meta.isStale ? text.dataStale : text.dataFresh}</span>
      <span className="freshness-item">
        {text.dataAsOf}:{" "}
        <strong>{meta.dataAsOf ? formatTime(meta.dataAsOf, lang, DATE_TIME) : "—"}</strong>
      </span>
      {ageLabel && (
        <span className="freshness-item">
          {meta.isStale ? text.staleAgo : ""} <strong>{ageLabel}</strong>
        </span>
      )}
      {!meta.isStale && !ageLabel && <span className="freshness-item">{text.liveData}</span>}
      {coverage.length > 0 && (
        <span className="freshness-item">
          {text.coverage}: <strong>{coverage.join(" · ")}</strong>
        </span>
      )}
      {meta.latestModelVersion && (
        <span className="freshness-item">
          {text.modelTag}: <code dir="ltr">{meta.latestModelVersion}</code>
        </span>
      )}
    </div>
  );
}

function QualityStrip({ quality, chartText, text, lang }) {
  if (!quality) return null;

  const items = [
    { key: "pairs", label: chartText.matchedPairs, value: quality.evaluatedPairs },
    { key: "maeRisk", label: chartText.maeRisk, value: quality.maeRisk, suffix: "" },
    { key: "maeRain", label: chartText.maeRain, value: quality.maeRain, suffix: text.mm },
    { key: "agreement", label: chartText.levelAgreement, value: quality.levelAgreement, suffix: "%" },
    { key: "precision", label: chartText.highRiskPrecision, value: quality.highRiskPrecision, suffix: "%" },
    { key: "recall", label: chartText.highRiskRecall, value: quality.highRiskRecall, suffix: "%" },
  ];

  return (
    <div className="quality-block">
      <div className="kpi-grid quality-grid">
        {items.map((item) => (
          <article className="kpi-card" key={item.key}>
            <span className="kpi-label">{item.label}</span>
            <strong className="kpi-value">
              {item.value === null ? "—" : formatNumber(item.value, lang)}
              {item.value !== null && item.suffix ? <small> {item.suffix}</small> : null}
            </strong>
          </article>
        ))}
      </div>
      {quality.highRiskPairs === 0 && (quality.evaluatedPairs ?? 0) > 0 && (
        <p className="analysis-note quality-warning">{chartText.allSafeNote}</p>
      )}
      <p className="analysis-note">{chartText.qualityNote}</p>
      {quality.latestRun && (
        <p className="analysis-note">
          {chartText.latestRun}: <strong>{formatTime(quality.latestRun, lang, DATE_TIME)}</strong>
        </p>
      )}
    </div>
  );
}

function EventsTable({ rows, lang, text, chartText, cityText, selectedEvent, onSelectEvent }) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">{chartText.eventDate}</th>
            <th scope="col">{text.city}</th>
            <th scope="col">{chartText.eventPeak}</th>
            <th scope="col">{chartText.eventRain24}</th>
            <th scope="col">{chartText.eventRain72}</th>
            <th scope="col">{chartText.eventDayRain}</th>
            <th scope="col">{chartText.eventRisk}</th>
            <th scope="col">{chartText.replayAction}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const levelKey = riskKeyOf(row.level);
            const dateKey = String(row.date ?? "").slice(0, 10);
            const isSelected = selectedEvent?.city === row.city && selectedEvent?.date === dateKey;
            return (
              <tr
                key={`${row.city}-${row.date}-${index}`}
                className={isSelected ? "is-selected-row clickable-row" : "clickable-row"}
                onClick={() => onSelectEvent?.({ city: row.city, date: dateKey })}
              >
                <td>{formatDate(row.date, lang)}</td>
                <td>{cityText(row.city)}</td>
                <td dir="ltr">
                  {row.peakHour === null ? "—" : `${String(row.peakHour).padStart(2, "0")}:00`}
                </td>
                <td>{row.rain24 === null ? "—" : formatNumber(row.rain24, lang)}</td>
                <td>{row.rain72 === null ? "—" : formatNumber(row.rain72, lang)}</td>
                <td>{row.dayRain === null ? "—" : formatNumber(row.dayRain, lang)}</td>
                <td>
                  {levelKey ? (
                    <span className={`level-pill ${toneOf(row.level)}`}>
                      {text[levelKey]}
                      <small> {row.risk === null ? "" : formatNumber(row.risk, lang)}</small>
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  <button
                    type="button"
                    className={`replay-chip ${isSelected ? "active" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectEvent?.({ city: row.city, date: dateKey });
                    }}
                  >
                    {isSelected ? chartText.replaying : chartText.replayBtn}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}


function LineChart({ points, metric, lang, text }) {
  const W = 720;
  const H = 280;
  const pad = { left: 48, right: 16, top: 16, bottom: 36 };

  const usable = points.filter((p) => p[metric] !== null);
  const dataMax = Math.max(0, ...usable.map((p) => p[metric]));
  const yMax =
    metric === "score"
      ? dataMax <= 25
        ? Math.max(15, Math.ceil((dataMax * 1.5) / 5) * 5)
        : Math.max(100, dataMax)
      : dataMax > 0
      ? dataMax * 1.2
      : 1;

  const count = points.length;
  const xAt = (i) =>
    count <= 1
      ? (pad.left + W - pad.right) / 2
      : pad.left + (i / (count - 1)) * (W - pad.left - pad.right);
  const yAt = (v) => pad.top + (1 - v / yMax) * (H - pad.top - pad.bottom);

  let path = "";
  let pen = false;
  points.forEach((p, i) => {
    if (p[metric] === null) {
      pen = false;
      return;
    }
    path += `${pen ? "L" : "M"}${xAt(i).toFixed(1)} ${yAt(p[metric]).toFixed(1)} `;
    pen = true;
  });

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  const step = Math.max(1, Math.ceil(count / 6));
  const xTicks = points.filter((_, i) => i % step === 0 || i === count - 1);

  return (
    <div className="chart-wrap" dir="ltr">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={text.chartAria}
        className="line-chart"
      >
        <defs>
          <linearGradient id={`areaGrad-${metric}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent, #2dd4bf)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--accent, #2dd4bf)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {yTicks.map((tick) => (
          <g key={tick}>
            <line
              className="chart-grid"
              x1={pad.left}
              x2={W - pad.right}
              y1={yAt(tick)}
              y2={yAt(tick)}
            />
            <text className="chart-label" x={pad.left - 8} y={yAt(tick) + 4} textAnchor="end">
              {formatNumber(tick, lang)}
            </text>
          </g>
        ))}

        {xTicks.map((p) => (
          <text
            key={p.index}
            className="chart-label"
            x={xAt(p.index)}
            y={H - 12}
            textAnchor="middle"
          >
            {p.time ? formatTime(p.time, lang, HOUR_ONLY) : p.index + 1}
          </text>
        ))}

        {usable.length > 1 && (
          <path
            d={`${path.trim()} L${xAt(usable[usable.length - 1].index).toFixed(1)} ${yAt(0).toFixed(1)} L${xAt(usable[0].index).toFixed(1)} ${yAt(0).toFixed(1)} Z`}
            fill={`url(#areaGrad-${metric})`}
          />
        )}

        <path className="chart-line" d={path.trim()} />

        {points.map((p, i) =>
          p[metric] === null ? null : (
            <g key={i}>
              <circle className="chart-dot" cx={xAt(i)} cy={yAt(p[metric])} r="3.5">
                <title>
                  {`${p.time ? formatTime(p.time, lang, DATE_TIME) : i + 1}: ${formatNumber(
                    p[metric],
                    lang
                  )}`}
                </title>
              </circle>
              {count <= 12 && (
                <text
                  className="chart-label"
                  x={xAt(i)}
                  y={yAt(p[metric]) - 10}
                  textAnchor="middle"
                  style={{ fontSize: "10px", fontWeight: 600 }}
                >
                  {formatNumber(p[metric], lang)}
                </text>
              )}
            </g>
          )
        )}
      </svg>
    </div>
  );
}

/* ---------- analytics charts: the five /analysis/charts/* endpoints ---------- */

const CHART_PATHS = {
  overview: "/analysis/charts/cities-overview",
  weekly: "/analysis/charts/weekly-trend",
  hourly: "/analysis/charts/hourly-pattern",
  predictions: "/analysis/charts/predictions-comparison",
  soil: "/analysis/charts/soil-moisture-impact",
  rainResponse: "/analysis/charts/rain-response",
  seasonality: "/analysis/charts/seasonality",
  topEvents: "/analysis/charts/top-events",
  cityProfiles: "/analysis/charts/city-profiles",
  regional: "/analysis/charts/regional-summary",
  riskDrivers: "/analysis/charts/risk-drivers",
  stormReplay: "/analysis/charts/storm-replay",
  modelPerf: "/analysis/charts/model-performance",
  earlyWarning: "/analysis/charts/early-warning-effectiveness",
  weatherSignature: "/analysis/charts/weather-signature",
};

const RISK_ORDER = ["safe", "watch", "danger", "severe"];

const chartLabels = {
  ar: {
    sectionTitle: "الرسوم التحليلية",
    cityRisk: "مقارنة الخطورة بين المدن",
    cityRiskNote: "درجة الخطورة الحالية لكل مدينة (من 100).",
    distribution: "توزيع مستويات الخطورة",
    distributionNote: "عدد المدن في كل مستوى خطورة.",
    cities: "مدن",
    total: "الإجمالي",
    rainCompare: "الأمطار: 24 ساعة مقابل 72 ساعة",
    terrain: "التضاريس مقابل الخطورة",
    terrainNote: "كل نقطة مدينة؛ اللون يدل على مستوى الخطورة التاريخي أو الحالي.",
    elevation: "الارتفاع (م)",
    slope: "الانحدار (درجة)",
    weekly: "اتجاه الخطورة اليومي",
    weeklyNote: "البيانات اليومية بتوقيت القاهرة؛ اختر المدة الزمنية والمقياس.",
    hourly: "النمط على مدار اليوم",
    hourlyNote: "متوسط حسب ساعة اليوم بتوقيت القاهرة.",
    allCitiesScope: "كل المدن",
    selectedCityScope: "المدينة المحددة",
    predictions: "التوقعات مقابل الفعلي",
    predictionsNote: "للمدينة المحددة، للساعات التي لها قراءة فعلية.",
    soil: "تأثير رطوبة التربة",
    soilNote: "حجم النقطة = أمطار 24 ساعة؛ اللون = مستوى الخطورة.",
    soilMoisture: "رطوبة التربة",
    hourOfDay: "ساعة اليوم",
    avgRisk: "متوسط الخطورة",
    maxRisk: "أعلى خطورة",
    totalRain: "إجمالي الأمطار اليومية",
    avgHourlyRain: "متوسط الأمطار بالساعة",
    avgHourlyRisk: "متوسط الخطورة بالساعة",
    alertRate: "نسبة ساعات الإنذار",
    samples: "عدد العينات",
    sampleHours: "ساعة مسجلة",
    rainResponse: "استجابة الخطورة لتراكم الأمطار",
    rainResponseNote: "متوسط الخطورة ونسبة ساعات الإنذار لكل شريحة من أمطار 24 ساعة.",
    bucketDry: "بدون مطر",
    rainBucketUnit: "ملم",
    seasonality: "الموسمية على مدار السنة",
    seasonalityNote: "متوسط عدد الساعات المطيرة وساعات الإنذار لكل شهر على مدى سنوات السجل.",
    rainyHoursPerYear: "ساعات مطيرة / سنة",
    alertHoursPerYear: "ساعات إنذار / سنة",
    yearsCovered: "سنوات السجل",
    cityProfile: "سجل الخطورة طويل المدى لكل مدينة",
    cityProfileNote: "مقارنة شاملة عبر 5 سنوات من السجل (انقر على مدينة لتحديدها).",
    alertHours: "ساعات إنذار",
    rainyHours: "ساعات مطيرة",
    dangerHours: "ساعات خطر",
    topEvents: "أقوى الأحداث المطرية",
    topEventsNote: "أعلى 12 يومًا من حيث أمطار 24 ساعة — اضغط على أي صف لإعادة عرض العاصفة ساعة بساعة.",
    eventDate: "التاريخ",
    eventPeak: "ساعة الذروة",
    eventRain24: "أمطار 24 ساعة",
    eventRain72: "أمطار 72 ساعة",
    eventDayRain: "أمطار اليوم",
    eventRisk: "الخطورة",
    predictionQuality: "جودة توقعات الساعة القادمة (مباشر)",
    predictionQualityNote: "تُحتسب فقط الساعات التي لها قراءة فعلية.",
    maeRisk: "متوسط خطأ الخطورة",
    maeRain: "متوسط خطأ الأمطار",
    levelAgreement: "تطابق مستوى الخطورة",
    highRiskPrecision: "دقة التنبؤ بالخطر",
    highRiskRecall: "تغطية حالات الخطر",
    matchedPairs: "ساعات مُقيَّمة",
    latestRun: "آخر تشغيل للنموذج",
    modelVersion: "إصدار النموذج",
    allSafeNote: "كل الساعات المُقيَّمة آمنة (بدون مطر)، لذلك لا يمكن قياس دقة التنبؤ بالخطر من هذا التشغيل.",
    qualityNote: "الدقة محسوبة على الأزواج المتاحة فقط؛ الساعات المستقبلية لا تُقيَّم بعد.",
    scoreOutOf: "من 100",
    predicted: "المتوقع",
    actual: "الفعلي",
    risk: "الخطورة",
    rain: "الأمطار",
    noCityRows: "لا توجد بيانات لهذه المدينة في هذا الرسم.",
    unknownFields: "تعذّر التعرف على حقلي المتوقع والفعلي في الرد. الحقول المتاحة:",
    metric: "المقياس",
    mapTitle: "خريطة المخاطر الجغرافية لمصر",
    mapNote: "الـ 15 منطقة مراقَبة حسب الإحداثيات الفعلية؛ اضغط على أي منطقة لتحديدها.",
    commandTitle: "لوحة المراقبة الحية والتنبؤ للساعة القادمة",
    commandNote: "مقارنة الوضع الحالي، التغيّر خلال ساعة، وتنبؤ النموذج للساعة القادمة لجميع المناطق.",
    delta1h: "التغيّر (1س)",
    nextHourPred: "توقع الساعة القادمة",
    zonesTitle: "ملخص الأقاليم الهيدرولوجية في مصر",
    zonesNote: "تجميع 5 سنوات من السجل حسب الإقليم الجغرافي لتحديد بؤر السيول.",
    zoneNames: {
      Sinai_Aqaba: "سيناء وخليج العقبة",
      Red_Sea_Suez: "البحر الأحمر وخليج السويس",
      Upper_Egypt_Nile: "صعيد مصر ووادي النيل",
    },
    topCityLabel: "الأعلى خطورة",
    yearlyTitle: "السجل السنوي للعواصف والأمطار",
    yearlyNote: "تطور ساعات المطر والإنذار والأمطار الإجمالية عبر السنوات.",
    stormDays: "أيام عواصف",
    replayTitle: "إعادة عرض العاصفة ساعة بساعة (±36 ساعة)",
    replayNote: "تطور المطر التراكمي ودرجة الخطورة حول ساعة الذروة بتوقيت القاهرة.",
    replayAction: "محاكاة",
    replayBtn: "عرض",
    replaying: "معروض",
    driversTitle: "تحليل مكونات درجة الخطورة (Explainability)",
    driversNote: "تفكيك الدرجة إلى: شدة المطر (60%) + رطوبة التربة و72س (25%) + التضاريس (15%).",
    driversPeaks: "أقوى العواصف التاريخية",
    driversCurrent: "الوضع الحالي",
    driverRain: "خطر الأمطار (60%)",
    driverAntecedent: "التشبع المسبق (25%)",
    driverTerrain: "التضاريس (15%)",
    mlBenchTitle: "أداء نماذج التعلم الآلي (اختبار خارج العينة)",
    mlBenchNote: "مقارنة XGBoost مع النماذج المرجعية البسيطة وأهم العوامل المؤثرة في التنبؤ.",
    mlFeaturesTitle: "أهم العوامل المؤثرة في تنبؤ النموذج",
    mlRiskScore: "نموذج درجة الخطورة",
    mlRiskLevel: "نموذج مستوى الخطورة",
    mlRainfall: "نموذج توقع الأمطار",
    vsBaseline: "مقابل المرجع",
    testRows: "ساعات الاختبار",
    daysLabel: "المدة",
    days7: "7 أيام",
    days14: "14 يوم",
    days30: "30 يوم",
    days90: "90 يوم",
    hoursScope: "النطاق",
    hoursCount: "ساعات الإنذار والمطر",
    maxRain24: "أقصى أمطار 24س",
    alertRateAxis: "نسبة الإنذار %",
    maxRiskAxis: "أعلى خطورة تاريخية",
    currentRiskAxis: "الخطورة الحالية",
    earlyWarnTitle: "فعالية الإنذار المبكر ووقت الاستباق (Lead Time)",
    earlyWarnNote: "كم ساعة تحذير (Watch) يسبق وصول العاصفة إلى مستوى Danger أو Severe Danger.",
    earlyWarnRate: "نسبة الأحداث المسبوقة بإنذار",
    avgLeadTime: "متوسط وقت الاستباق",
    maxLeadTime: "أقصى وقت استباق",
    dangerEventsCount: "إجمالي أحداث الخطر",
    hoursUnit: "ساعة",
    leadBuckets: { "0h": "فوري (0 س)", "1-2h": "1–2 ساعة", "3-6h": "3–6 ساعات", "6h+": "+6 ساعات" },
    weatherSigTitle: "البصمة الجوية حسب مستوى الخطورة",
    weatherSigNote: "متوسط العوامل الجوية لكل مستوى خطورة عبر كامل السجل التاريخي.",
    humidity: "الرطوبة %",
    clouds: "الغيوم %",
    pressure: "الضغط (hPa)",
    wind: "الرياح (كم/س)",
    mlHeroTitle: "تقييم أداء نماذج الذكاء الاصطناعي (ML Evaluation)",
    mlHeroNote: "اختبار زمني صارم خارج العينة مع تركيز خاص على استدعاء حالات الخطر (Recall) حتى لا تفوتنا أي عاصفة.",
    macroRecall: "متوسط الاستدعاء (Macro Recall)",
    highRiskRecallLabel: "استدعاء الخطر (Danger+)",
    perClassTitle: "أداء المصنف لكل مستوى خطورة (Precision / Recall / F1)",
    confusionTitle: "مصفوفة الارتباك (Confusion Matrix)",
    actualRow: "الفعلي \\ المتوقع",
    supportCol: "العينات",
  },
  en: {
    sectionTitle: "Analytical charts",
    cityRisk: "City risk comparison",
    cityRiskNote: "Current risk score for each city (out of 100).",
    distribution: "Risk-level distribution",
    distributionNote: "Number of cities in each risk level.",
    cities: "cities",
    total: "Total",
    rainCompare: "Rainfall: 24h vs 72h",
    terrain: "Terrain vs risk",
    terrainNote: "Each point is a city; colour shows the risk level.",
    elevation: "Elevation (m)",
    slope: "Slope (degrees)",
    weekly: "Daily risk trend",
    weeklyNote: "Daily series in Cairo local time; choose lookback window and metric.",
    hourly: "Time-of-day pattern",
    hourlyNote: "Average by hour of day, Egypt local time.",
    allCitiesScope: "All cities",
    selectedCityScope: "Selected city",
    predictions: "Predicted vs actual",
    predictionsNote: "For the selected city, on hours that have an actual reading.",
    soil: "Soil moisture impact",
    soilNote: "Dot size = 24h rainfall; colour = risk level.",
    soilMoisture: "Soil moisture",
    hourOfDay: "Hour of day",
    avgRisk: "Average risk",
    maxRisk: "Max risk",
    totalRain: "Daily rainfall total",
    avgHourlyRain: "Avg hourly rainfall",
    avgHourlyRisk: "Avg hourly risk",
    alertRate: "Alert-hour share",
    samples: "Samples",
    sampleHours: "recorded hours",
    rainResponse: "Risk response to accumulated rain",
    rainResponseNote: "Average risk and alert-hour share for each 24h rainfall bucket.",
    bucketDry: "No rain",
    rainBucketUnit: "mm",
    seasonality: "Seasonality across the year",
    seasonalityNote: "Average rainy hours and alert hours per calendar month across the record.",
    rainyHoursPerYear: "Rainy hours / year",
    alertHoursPerYear: "Alert hours / year",
    yearsCovered: "Years covered",
    cityProfile: "Long-run risk profile by city",
    cityProfileNote: "5-year historical risk summary per region (click any city to inspect).",
    alertHours: "Alert hours",
    rainyHours: "Rainy hours",
    dangerHours: "Danger hours",
    topEvents: "Strongest rain events",
    topEventsNote: "Top 12 city-days by 24h rainfall — click any row to replay the storm hour-by-hour.",
    eventDate: "Date",
    eventPeak: "Peak hour",
    eventRain24: "24h rainfall",
    eventRain72: "72h rainfall",
    eventDayRain: "Day rainfall",
    eventRisk: "Risk",
    predictionQuality: "Next-hour forecast quality (live)",
    predictionQualityNote: "Only hours with an actual reading are scored.",
    maeRisk: "Mean risk error",
    maeRain: "Mean rainfall error",
    levelAgreement: "Risk-level agreement",
    highRiskPrecision: "Danger precision",
    highRiskRecall: "Danger recall",
    matchedPairs: "Scored hours",
    latestRun: "Latest model run",
    modelVersion: "Model version",
    allSafeNote: "Every scored hour is safe (no rain), so this run cannot measure how well the model detects danger.",
    qualityNote: "Accuracy is computed on available pairs only; future hours are not scored yet.",
    scoreOutOf: "out of 100",
    predicted: "Predicted",
    actual: "Actual",
    risk: "Risk",
    rain: "Rainfall",
    noCityRows: "No data for this city in this chart.",
    unknownFields: "Could not find predicted/actual fields in the response. Available fields:",
    metric: "Metric",
    mapTitle: "Egypt Flash-Flood Monitoring Map",
    mapNote: "All 15 monitored wadis/cities plotted by coordinates; click any marker to select.",
    commandTitle: "Live Monitoring & Next-Hour Forecast Matrix",
    commandNote: "Current risk score, 1h delta, rainfall, and ML next-hour forecast across all regions.",
    delta1h: "1h change",
    nextHourPred: "Next-hour ML forecast",
    zonesTitle: "Hydrological Zone Breakdown",
    zonesNote: "5-year risk aggregation across Egypt's 3 monitored geographic regions.",
    zoneNames: {
      Sinai_Aqaba: "Sinai & Gulf of Aqaba",
      Red_Sea_Suez: "Red Sea & Gulf of Suez",
      Upper_Egypt_Nile: "Upper Egypt / Nile Valley",
    },
    topCityLabel: "Highest-risk city",
    yearlyTitle: "Year-over-Year Storm Activity",
    yearlyNote: "Annual rainy hours, alert hours, and storm days across the historical record.",
    stormDays: "Storm days",
    replayTitle: "72-Hour Storm Replay (±36h around peak)",
    replayNote: "Hourly rainfall accumulation and risk progression in Egypt local time.",
    replayAction: "Replay",
    replayBtn: "Replay",
    replaying: "Active",
    driversTitle: "Risk Score Explainability (Physical Drivers)",
    driversNote: "Exact decomposition: Rainfall Hazard (60%) + Antecedent Soil/72h (25%) + Terrain (15%).",
    driversPeaks: "Peak historical storms",
    driversCurrent: "Current live readings",
    driverRain: "Rainfall hazard (60%)",
    driverAntecedent: "Antecedent (25%)",
    driverTerrain: "Terrain (15%)",
    mlBenchTitle: "ML Holdout Benchmarks (Out-of-Sample Evaluation)",
    mlBenchNote: "XGBoost performance vs naive baselines on chronological holdout test sets.",
    mlFeaturesTitle: "Top Predictive Features (XGBoost)",
    mlRiskScore: "Risk Score Model",
    mlRiskLevel: "Risk Level Classifier",
    mlRainfall: "Rainfall Model",
    vsBaseline: "vs baseline",
    testRows: "Test rows",
    daysLabel: "Window",
    days7: "7d",
    days14: "14d",
    days30: "30d",
    days90: "90d",
    hoursScope: "Scope",
    hoursCount: "Alert & rainy hours",
    maxRain24: "Max 24h rain",
    alertRateAxis: "Alert rate %",
    maxRiskAxis: "Historical max risk",
    currentRiskAxis: "Current risk score",
    earlyWarnTitle: "Early Warning Lead-Time Effectiveness",
    earlyWarnNote: "How many hours of Watch advance warning precede Danger / Severe Danger spells.",
    earlyWarnRate: "Events with advance Watch",
    avgLeadTime: "Average lead time",
    maxLeadTime: "Max lead time",
    dangerEventsCount: "Total Danger spells",
    hoursUnit: "hrs",
    leadBuckets: { "0h": "Sudden (0h)", "1-2h": "1–2 hrs", "3-6h": "3–6 hrs", "6h+": "6+ hrs" },
    weatherSigTitle: "Atmospheric Weather Signature by Risk Level",
    weatherSigNote: "Average meteorological conditions across all recorded hours for each risk level.",
    humidity: "Humidity %",
    clouds: "Cloud cover %",
    pressure: "Pressure (hPa)",
    wind: "Wind (km/h)",
    mlHeroTitle: "ML Model Evaluation & Recall Diagnostics",
    mlHeroNote: "Strict chronological out-of-sample evaluation prioritizing minority-class flood Recall.",
    macroRecall: "Macro Recall",
    highRiskRecallLabel: "High-Risk Recall (Danger+)",
    perClassTitle: "Per-Class Classification Report (Precision / Recall / F1)",
    confusionTitle: "Confusion Matrix (Actual vs Predicted)",
    actualRow: "Actual \\ Predicted",
    supportCol: "Support",
  },
};

/* ----- normalizers (only fields that exist in the response are used) ----- */

const ELEVATION_KEYS = ["elevation", "elevation_m", "altitude"];
const SLOPE_KEYS = ["slope_degree", "slope", "slope_degrees"];

function normalizeOverview(payload) {
  const source = isPlainObject(payload) ? payload : {};
  const rawCities = Array.isArray(source.cities)
    ? source.cities
    : isPlainObject(source.cities)
      ? toList(source.cities)
      : [];

  const cities = rawCities.filter(isPlainObject).map((item) => {
    const level = pick(item, LEVEL_KEYS);
    return {
      city: pick(item, CITY_KEYS),
      score: toNumber(pick(item, SCORE_KEYS)),
      level: typeof level === "string" ? level : null,
      rain24: toNumber(pick(item, RAIN24_KEYS)),
      rain72: toNumber(pick(item, RAIN72_KEYS)),
      elevation: toNumber(pick(item, ELEVATION_KEYS)),
      slope: toNumber(pick(item, SLOPE_KEYS)),
      latitude: toNumber(item.latitude),
      longitude: toNumber(item.longitude),
      delta1h: toNumber(item.risk_delta_1h),
      predScore: toNumber(item.predicted_risk_score),
      predLevel: typeof item.predicted_risk_level === "string" ? item.predicted_risk_level : null,
      predRain: toNumber(item.predicted_rainfall),
      predFor: item.predicted_for ?? null,
    };
  });

  // risk_distribution: [{risk_level, count}] or {"آمن": 3, ...}.
  const counts = { safe: 0, watch: 0, danger: 0, severe: 0 };
  let recognised = false;
  const add = (level, amount) => {
    const key = riskKeyOf(typeof level === "string" ? level : String(level ?? ""));
    const value = toNumber(amount);
    if (key && value !== null) {
      counts[key] += value;
      recognised = true;
    }
  };
  const dist = source.risk_distribution;
  if (Array.isArray(dist)) {
    dist.filter(isPlainObject).forEach((item) =>
      add(
        pick(item, LEVEL_KEYS) ?? item.name ?? item.label,
        item.count ?? item.total ?? item.value ?? item.cities ?? item.num_cities ?? item.n
      )
    );
  } else if (isPlainObject(dist)) {
    Object.entries(dist).forEach(([level, value]) =>
      add(level, isPlainObject(value) ? value.count ?? value.total ?? value.value : value)
    );
  }

  return { cities, distribution: recognised ? counts : null };
}

function dayHourMs(date, hour) {
  if (date === null || date === undefined || date === "") return null;
  let ms = null;
  const base = typeof date === "string" ? date.trim().slice(0, 10) : "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(base)) {
    ms = Date.parse(`${base}T00:00:00Z`);
  } else {
    const parsed = parseTime(date);
    ms = parsed ? parsed.getTime() : null;
  }
  if (ms === null || Number.isNaN(ms)) return null;
  return ms + (hour ?? 0) * 3_600_000;
}

function matchesRegion(value, region) {
  if (!region) return true;
  return regionKeys(region).includes(nameKey(value));
}

function normalizeWeekly(payload, region) {
  let rows = toList(payload).filter(isPlainObject);
  const hasCity = rows.some((row) => pick(row, CITY_KEYS) !== undefined);
  if (hasCity) rows = rows.filter((row) => matchesRegion(pick(row, CITY_KEYS), region));

  return rows
    .map((row) => ({
      ms: dayHourMs(row.risk_date, toNumber(row.risk_hour)),
      hasHour: toNumber(row.risk_hour) !== null,
      avg: toNumber(row.avg_risk_score),
      max: toNumber(row.max_risk_score),
      rain: toNumber(row.total_rainfall),
      rainyHours: toNumber(row.rainy_hours),
      alertHours: toNumber(row.alert_hours),
      readingHours: toNumber(row.reading_hours),
    }))
    .filter((point) => point.ms !== null)
    .sort((a, b) => a.ms - b.ms);
}

function normalizeHourly(payload) {
  return toList(payload)
    .filter(isPlainObject)
    .map((row) => ({
      hour: toNumber(row.hour_of_day),
      risk: toNumber(row.avg_hourly_risk),
      rain: toNumber(row.avg_hourly_rain),
      alertRate: toNumber(row.alert_rate_pct),
      samples: toNumber(row.sample_count),
      rainyHours: toNumber(row.rainy_hours),
      alertHours: toNumber(row.alert_hours),
    }))
    .filter((row) => row.hour !== null)
    .sort((a, b) => a.hour - b.hour);
}

function normalizeRainResponse(payload) {
  return toList(payload)
    .filter(isPlainObject)
    .map((row) => ({
      bucket: typeof row.bucket === "string" ? row.bucket : "",
      order: toNumber(row.bucket_order),
      samples: toNumber(row.sample_hours),
      avgRisk: toNumber(row.avg_risk),
      maxRisk: toNumber(row.max_risk),
      avgRain: toNumber(row.avg_hourly_rain),
      alertHours: toNumber(row.alert_hours),
      dangerHours: toNumber(row.danger_hours),
      alertRate: toNumber(row.alert_rate_pct),
    }))
    .filter((row) => row.bucket)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function normalizeSeasonality(payload) {
  return toList(payload)
    .filter(isPlainObject)
    .map((row) => ({
      month: toNumber(row.month),
      rainyPerYear: toNumber(row.rainy_hours_per_year),
      alertPerYear: toNumber(row.alert_hours_per_year),
      dangerPerYear: toNumber(row.danger_hours_per_year),
      years: toNumber(row.years_covered),
      avgRainyRisk: toNumber(row.avg_rainy_risk),
    }))
    .filter((row) => row.month !== null && row.month >= 1 && row.month <= 12)
    .sort((a, b) => a.month - b.month);
}

function normalizeTopEvents(payload) {
  return toList(payload)
    .filter(isPlainObject)
    .map((row) => ({
      city: pick(row, CITY_KEYS),
      date: row.event_date,
      peakHour: toNumber(row.peak_hour),
      rain24: toNumber(row.rain_sum_24h),
      rain72: toNumber(row.rain_sum_72h),
      risk: toNumber(row.risk_score),
      level: typeof row.risk_level === "string" ? row.risk_level : null,
      dayRain: toNumber(row.total_rainfall),
    }))
    .filter((row) => row.city);
}

function normalizeCityProfiles(payload) {
  return toList(payload)
    .filter(isPlainObject)
    .map((row) => ({
      city: pick(row, CITY_KEYS),
      hours: toNumber(row.hours),
      rainyHours: toNumber(row.rainy_hours),
      alertHours: toNumber(row.alert_hours),
      dangerHours: toNumber(row.danger_hours),
      alertRate: toNumber(row.alert_rate_pct),
      maxRain24: toNumber(row.max_rain_24h),
      maxRisk: toNumber(row.max_risk_score),
      avgRisk: toNumber(row.avg_risk_score),
      elevation: toNumber(row.elevation),
      slope: toNumber(row.slope_degree),
    }))
    .filter((row) => row.city);
}

// Freshness / coverage metadata. Accepts {"meta": {...}} or the flat object.
function normalizeMeta(payload) {
  const source = isPlainObject(payload?.meta)
    ? payload.meta
    : isPlainObject(payload)
      ? payload
      : {};
  return {
    dataAsOf: source.data_as_of ?? null,
    historyStart: source.history_start ?? null,
    totalRows: toNumber(source.total_rows),
    cities: toNumber(source.monitored_cities),
    daysWithData: toNumber(source.days_with_data),
    hoursSinceLatest: toNumber(source.hours_since_latest),
    minutesSinceLatest: toNumber(source.minutes_since_latest),
    latestPredictionFor: source.latest_prediction_for ?? null,
    latestModelVersion:
      typeof source.latest_model_version === "string" ? source.latest_model_version : null,
    isStale:
      typeof source.is_stale === "boolean"
        ? source.is_stale
        : (toNumber(source.hours_since_latest) ?? 0) > 24,
  };
}

function normalizePredictionQuality(payload) {
  const source = isPlainObject(payload) ? payload : {};
  const quality = isPlainObject(source.quality) ? source.quality : {};
  const meta = isPlainObject(source.meta) ? source.meta : {};
  return {
    predictionsTotal: toNumber(quality.predictions_total),
    evaluatedPairs: toNumber(quality.evaluated_pairs),
    maeRisk: toNumber(quality.mae_risk_score),
    maeRain: toNumber(quality.mae_rainfall_mm),
    levelAgreement: toNumber(quality.level_agreement_pct),
    highRiskPairs: toNumber(quality.high_risk_pairs),
    highRiskPrecision: toNumber(quality.high_risk_precision_pct),
    highRiskRecall: toNumber(quality.high_risk_recall_pct),
    latestRun: meta.latest_generated_at ?? null,
    latestFor: meta.latest_prediction_for ?? null,
  };
}

function normalizeSoil(payload) {
  return toList(payload)
    .filter(isPlainObject)
    .map((row) => ({
      x: toNumber(row.soil_moisture),
      y: toNumber(row.risk_score),
      rain24: toNumber(row.rain_sum_24h),
      level: typeof row.risk_level === "string" ? row.risk_level : null,
    }))
    .filter((row) => row.x !== null && row.y !== null);
}

const PRED_ROLE = /(^|_)(predicted|prediction|pred|forecast|forecasted|expected)(?=_|$)/i;
const ACTUAL_ROLE = /(^|_)(actual|observed|real|measured)(?=_|$)/i;
// Target hour first: the API returns both `predicted_for` (the hour being
// forecast) and `generated_at` (when the forecast ran). Using `generated_at`
// here would shift every x-axis label one hour earlier.
const PRED_TIME_KEYS = [
  "predicted_for",
  "target_time",
  "prediction_time",
  "forecast_time",
  ...TIME_KEYS,
];

// Pairs "predicted_<x>" with "actual_<x>" by their shared stem (e.g. risk_score,
// rain_sum_24h). Whatever pairs exist in the response become the chart metrics.
function normalizePredictions(payload, region) {
  let rows = toList(payload).filter(isPlainObject);
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const numericKeys = keys.filter((key) => rows.some((row) => toNumber(row[key]) !== null));

  const stems = new Map();
  for (const key of numericKeys) {
    const role = ACTUAL_ROLE.test(key) ? "actual" : PRED_ROLE.test(key) ? "predicted" : null;
    if (!role) continue;
    const stem = key
      .replace(ACTUAL_ROLE, "")
      .replace(PRED_ROLE, "")
      .replace(/^_+|_+$/g, "")
      .toLowerCase();
    const entry = stems.get(stem) ?? {};
    entry[role] = key;
    stems.set(stem, entry);
  }
  const metrics = [...stems.entries()]
    .filter(([, entry]) => entry.predicted && entry.actual)
    .map(([stem, entry]) => ({ stem, predicted: entry.predicted, actual: entry.actual }));

  const hasCity = rows.some((row) => pick(row, CITY_KEYS) !== undefined);
  const hasTime = rows.some((row) => pick(row, PRED_TIME_KEYS) !== undefined);
  // City filter only when rows are a per-city time series; a pure per-city
  // comparison keeps every city.
  if (hasCity && hasTime) {
    rows = rows.filter((row) => matchesRegion(pick(row, CITY_KEYS), region));
  }

  const mode = hasTime ? "time" : hasCity ? "city" : "index";
  const points = rows.map((row, index) => ({
    index,
    time: mode === "time" ? pick(row, PRED_TIME_KEYS) : null,
    city: pick(row, CITY_KEYS),
    values: Object.fromEntries(numericKeys.map((key) => [key, toNumber(row[key])])),
  }));
  if (mode === "time") {
    points.sort((a, b) => (parseTime(a.time)?.getTime() ?? 0) - (parseTime(b.time)?.getTime() ?? 0));
  }

  return { metrics, points, mode, keys };
}

/* ----- small chart building blocks ----- */

function ChartCard({ title, note, state, text, isEmpty, emptyText, controls, children }) {
  return (
    <div className="card chart-card">
      <div className="chart-heading">
        <h2>{title}</h2>
        {controls}
      </div>
      {note && <p className="analysis-note chart-note">{note}</p>}
      <StateMessage state={state} text={text} isEmpty={isEmpty} emptyText={emptyText}>
        {children}
      </StateMessage>
    </div>
  );
}

function MetricSwitch({ options, value, onChange, label }) {
  if (options.length < 2) return null;
  return (
    <div className="metric-switch" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          className={option.key === value ? "active" : ""}
          onClick={() => onChange(option.key)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function ChartLegend({ items }) {
  return (
    <ul className="chart-legend">
      {items.map((item) => (
        <li key={item.label}>
          <span className={`legend-swatch ${item.cls}`} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

function toneOf(level) {
  return `tone-${riskKeyOf(level) ?? "unknown"}`;
}

// Horizontal bars as HTML/CSS: they follow the page direction (RTL/LTR) and wrap
// well on small screens. Each row can hold one or several bars.
function HBarChart({ rows, lang, ariaLabel, suffix = "" }) {
  const max = Math.max(0, ...rows.flatMap((row) => row.bars.map((bar) => bar.value ?? 0)));
  return (
    <div className="hbar" role="img" aria-label={ariaLabel}>
      {rows.map((row) => (
        <div className="hbar-row" key={row.id}>
          <span className="hbar-label">{row.label}</span>
          <div className="hbar-tracks">
            {row.bars.map((bar, index) => (
              <div className="hbar-track" key={index} title={bar.title}>
                <span className="hbar-bar">
                  <span
                    className={`hbar-fill ${bar.cls}`}
                    style={{ width: `${max > 0 && bar.value ? (bar.value / max) * 100 : 0}%` }}
                  />
                </span>
                <span className="hbar-value">
                  {bar.value === null ? "—" : `${formatNumber(bar.value, lang)}${bar.suffix ?? suffix}`}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function StackedBar({ counts, text, chartText, lang }) {
  const total = RISK_ORDER.reduce((sum, key) => sum + counts[key], 0);
  return (
    <div className="stacked">
      <div className="stacked-bar" role="img" aria-label={chartText.distribution}>
        {RISK_ORDER.map((key) =>
          counts[key] > 0 ? (
            <span
              key={key}
              className={`stacked-segment tone-${key}`}
              style={{ width: `${(counts[key] / total) * 100}%` }}
              title={`${text[key]}: ${formatNumber(counts[key], lang)}`}
            />
          ) : null
        )}
      </div>
      <ul className="distribution-list">
        {RISK_ORDER.map((key) => (
          <li key={key}>
            <span className={`legend-swatch tone-${key}`} />
            <span>{text[key]}</span>
            <strong>{formatNumber(counts[key], lang)}</strong>
          </li>
        ))}
      </ul>
      <p className="analysis-note">
        {chartText.total}: {formatNumber(total, lang)} {chartText.cities}
      </p>
    </div>
  );
}

function axisTicks(min, max, count = 4) {
  const span = max - min || 1;
  return Array.from({ length: count + 1 }, (_, i) => min + (span * i) / count);
}

function SeriesChart({ categories, series, lang, ariaLabel, fixedMax, suffix = "" }) {
  const W = 720;
  const H = 300;
  const pad = { left: 52, right: 16, top: 16, bottom: 42 };

  const values = series.flatMap((item) => item.values).filter((value) => value !== null);
  const dataMax = Math.max(0, ...values);
  const yMin = Math.min(0, ...values);
  const yMax = fixedMax
    ? Math.max(fixedMax, dataMax)
    : dataMax > yMin
      ? dataMax + (dataMax - yMin) * 0.12
      : yMin + 1;
  const span = yMax - yMin || 1;

  const count = categories.length;
  const xAt = (i) =>
    count <= 1
      ? (pad.left + W - pad.right) / 2
      : pad.left + (i / (count - 1)) * (W - pad.left - pad.right);
  const yAt = (v) => pad.top + (1 - (v - yMin) / span) * (H - pad.top - pad.bottom);

  const step = Math.max(1, Math.ceil(count / 6));

  return (
    <div className="chart-wrap" dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} className="line-chart">
        {axisTicks(yMin, yMax).map((tick) => (
          <g key={tick}>
            <line className="chart-grid" x1={pad.left} x2={W - pad.right} y1={yAt(tick)} y2={yAt(tick)} />
            <text className="chart-label" x={pad.left - 8} y={yAt(tick) + 4} textAnchor="end">
              {formatNumber(tick, lang)}
              {suffix}
            </text>
          </g>
        ))}

        {categories.map((category, i) =>
          i % step === 0 || i === count - 1 ? (
            <text key={i} className="chart-label" x={xAt(i)} y={H - 14} textAnchor="middle">
              {category.label}
            </text>
          ) : null
        )}

        {series.map((item) => {
          let path = "";
          let pen = false;
          item.values.forEach((value, i) => {
            if (value === null) {
              pen = false;
              return;
            }
            path += `${pen ? "L" : "M"}${xAt(i).toFixed(1)} ${yAt(value).toFixed(1)} `;
            pen = true;
          });
          return (
            <g key={item.key}>
              <path
                className={`series-line ${item.cls}`}
                strokeDasharray={item.dashed ? "6 4" : undefined}
                d={path.trim()}
              />
              {item.values.map((value, i) =>
                value === null ? null : (
                  <circle key={i} className={`series-dot ${item.cls}`} cx={xAt(i)} cy={yAt(value)} r="3">
                    <title>{`${item.label} · ${categories[i].title ?? categories[i].label}: ${formatNumber(value, lang)}${suffix}`}</title>
                  </circle>
                )
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function ScatterChart({ points, xLabel, yLabel, lang, ariaLabel }) {
  const W = 720;
  const H = 320;
  const pad = { left: 52, right: 18, top: 16, bottom: 52 };

  const xs = points.map((p) => p.x);
  let xMin = Math.min(...xs);
  let xMax = Math.max(...xs);
  if (xMin === xMax) {
    xMin -= 1;
    xMax += 1;
  }
  const yMax = Math.max(100, ...points.map((p) => p.y));
  const rMax = Math.max(0, ...points.map((p) => p.size ?? 0));

  const xAt = (v) => pad.left + ((v - xMin) / (xMax - xMin)) * (W - pad.left - pad.right);
  const yAt = (v) => pad.top + (1 - v / yMax) * (H - pad.top - pad.bottom);
  const radius = (p) => (p.size === null || p.size === undefined || rMax === 0 ? 5 : 4 + (p.size / rMax) * 6);

  return (
    <div className="chart-wrap" dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} className="line-chart">
        {axisTicks(0, yMax).map((tick) => (
          <g key={`y${tick}`}>
            <line className="chart-grid" x1={pad.left} x2={W - pad.right} y1={yAt(tick)} y2={yAt(tick)} />
            <text className="chart-label" x={pad.left - 8} y={yAt(tick) + 4} textAnchor="end">
              {formatNumber(tick, lang)}
            </text>
          </g>
        ))}
        {axisTicks(xMin, xMax, 5).map((tick) => (
          <text key={`x${tick}`} className="chart-label" x={xAt(tick)} y={H - 28} textAnchor="middle">
            {formatNumber(tick, lang)}
          </text>
        ))}
        <text className="chart-axis-title" x={(pad.left + W - pad.right) / 2} y={H - 6} textAnchor="middle">
          {xLabel}
        </text>
        <text className="chart-axis-title" x={12} y={pad.top - 8} textAnchor="start">
          {yLabel}
        </text>

        {points.map((p, i) => (
          <circle key={i} className={`scatter-dot ${toneOf(p.level)}`} cx={xAt(p.x)} cy={yAt(p.y)} r={radius(p)}>
            <title>{p.title}</title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

function ToneLegend({ text }) {
  return <ChartLegend items={RISK_ORDER.map((key) => ({ cls: `tone-${key}`, label: text[key] }))} />;
}

/* ----- new interactive presentation components ----- */

// Stylized reference map of Egypt's Nile, Sinai, and Red Sea coastline
// projected onto the same [lon 29.0..35.8, lat 23.0..31.5] bounding box.
function EgyptGeoMap({ cities, activeCity, onSelectCity, cityText, text, chartText, lang }) {
  const W = 600;
  const H = 430;
  const lonMin = 29.0;
  const lonMax = 35.8;
  const latMin = 23.2;
  const latMax = 31.6;
  const pad = { left: 28, right: 24, top: 24, bottom: 28 };

  const xOf = (lon) => pad.left + ((lon - lonMin) / (lonMax - lonMin)) * (W - pad.left - pad.right);
  const yOf = (lat) => pad.top + (1 - (lat - latMin) / (latMax - latMin)) * (H - pad.top - pad.bottom);

  const toPath = (coords) =>
    coords.map(([lat, lon], idx) => `${idx === 0 ? "M" : "L"}${xOf(lon).toFixed(1)} ${yOf(lat).toFixed(1)}`).join(" ");

  // Approximate geographical coastlines / Nile River path for spatial context
  const medCoast = [[31.2, 29.0], [31.5, 31.1], [31.25, 32.3], [31.1, 33.8], [31.3, 34.2]];
  const sinaiBorder = [[31.3, 34.2], [29.5, 34.9]];
  const redSeaCoast = [
    [29.5, 34.9], [28.5, 34.5], [27.9, 34.3], [28.9, 33.2], [29.95, 32.55],
    [29.5, 32.35], [28.35, 33.1], [27.25, 33.82], [26.7, 33.95], [26.1, 34.28], [25.05, 34.9], [23.5, 35.5],
  ];
  const nilePath = [
    [23.3, 32.6], [24.09, 32.9], [25.68, 32.64], [26.15, 32.7], [26.55, 31.7],
    [27.2, 31.18], [28.1, 30.75], [30.05, 31.24], [31.45, 30.4],
  ];

  // Slight label offsets for clustered Sinai/Red Sea cities
  const labelOffsets = {
    St_Catherine: { dx: -10, dy: 2, anchor: "end" },
    Dahab: { dx: 10, dy: 4, anchor: "start" },
    Nuweiba: { dx: 10, dy: 0, anchor: "start" },
    Taba: { dx: 10, dy: -4, anchor: "start" },
    Sharm_El_Sheikh: { dx: 10, dy: 10, anchor: "start" },
    Suez: { dx: -10, dy: -6, anchor: "end" },
    Ain_Sokhna: { dx: -10, dy: 8, anchor: "end" },
    Ras_Gharib: { dx: -10, dy: 4, anchor: "end" },
    Hurghada: { dx: 10, dy: 3, anchor: "start" },
    Safaga: { dx: 10, dy: 5, anchor: "start" },
    Quseir: { dx: 10, dy: 4, anchor: "start" },
    Marsa_Alam: { dx: -10, dy: 4, anchor: "end" },
    Sohag: { dx: -10, dy: 4, anchor: "end" },
    Luxor: { dx: -10, dy: 4, anchor: "end" },
    Aswan: { dx: -10, dy: 4, anchor: "end" },
  };

  const plotted = cities.filter((c) => c.latitude !== null && c.longitude !== null);

  return (
    <div className="geo-map-wrap" dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={chartText.mapTitle} className="geo-map-svg">
        <path className="geo-water-path" d={toPath(medCoast)} />
        <path className="geo-water-path" d={toPath(redSeaCoast)} />
        <path className="geo-border-path" d={toPath(sinaiBorder)} />
        <path className="geo-nile-path" d={toPath(nilePath)} />

        {plotted.map((row) => {
          const cx = xOf(row.longitude);
          const cy = yOf(row.latitude);
          const isSelected = row.city === activeCity;
          const r = 6 + Math.min(7, (row.score ?? 0) / 14);
          const off = labelOffsets[row.city] ?? { dx: 10, dy: 4, anchor: "start" };
          const levelKey = riskKeyOf(row.level);
          const levelText = levelKey ? text[levelKey] : row.level ?? "—";
          return (
            <g
              key={row.city}
              className={`geo-city-node ${isSelected ? "is-selected" : ""}`}
              onClick={() => onSelectCity?.(row.city)}
            >
              <title>
                {`${cityText(row.city)} · ${text.score}: ${row.score ?? "—"} / 100 (${levelText}) · ${text.rain24}: ${
                  row.rain24 === null ? "—" : formatNumber(row.rain24, lang)
                } ${text.mm}`}
              </title>
              {isSelected && <circle className="geo-city-ring" cx={cx} cy={cy} r={r + 5} />}
              <circle className={`geo-city-dot ${toneOf(row.level)}`} cx={cx} cy={cy} r={r} />
              <text
                className={`geo-city-label ${isSelected ? "is-selected" : ""}`}
                x={cx + off.dx}
                y={cy + off.dy}
                textAnchor={off.anchor}
              >
                {cityText(row.city)} ({row.score ?? "—"})
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function AllCitiesCommandTable({ cities, activeCity, onSelectCity, cityText, text, chartText, lang }) {
  const sorted = [...cities].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return (
    <div className="table-wrap command-table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">{text.city}</th>
            <th scope="col">{text.score}</th>
            <th scope="col">{chartText.delta1h}</th>
            <th scope="col">{text.rain24}</th>
            <th scope="col">{text.rain72}</th>
            <th scope="col">{chartText.nextHourPred}</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => {
            const levelKey = riskKeyOf(row.level);
            const predKey = riskKeyOf(row.predLevel);
            const isSelected = row.city === activeCity;
            const delta = row.delta1h ?? 0;
            return (
              <tr
                key={row.city}
                className={isSelected ? "is-selected-row clickable-row" : "clickable-row"}
                onClick={() => onSelectCity?.(row.city)}
              >
                <td><strong>{cityText(row.city)}</strong></td>
                <td>
                  {levelKey ? (
                    <span className={`level-pill ${toneOf(row.level)}`}>
                      {text[levelKey]} <small>{row.score === null ? "" : formatNumber(row.score, lang)}</small>
                    </span>
                  ) : (
                    formatNumber(row.score ?? 0, lang)
                  )}
                </td>
                <td dir="ltr">
                  <span className={delta > 0 ? "delta-up" : delta < 0 ? "delta-down" : "delta-flat"}>
                    {delta > 0 ? `+${formatNumber(delta, lang)}` : delta < 0 ? formatNumber(delta, lang) : "0"}
                  </span>
                </td>
                <td>{row.rain24 === null ? "—" : `${formatNumber(row.rain24, lang)} ${text.mm}`}</td>
                <td>{row.rain72 === null ? "—" : `${formatNumber(row.rain72, lang)} ${text.mm}`}</td>
                <td>
                  {row.predScore !== null ? (
                    <span className={`level-pill ${toneOf(row.predLevel)}`}>
                      {predKey ? text[predKey] : row.predLevel} <small>{formatNumber(row.predScore, lang)}</small>
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ZoneCards({ zones, chartText, cityText, text, lang }) {
  return (
    <div className="zone-grid">
      {zones.map((z) => (
        <article className="zone-card" key={z.zone}>
          <div className="zone-card-head">
            <h3>{chartText.zoneNames?.[z.zone] ?? humanize(z.zone)}</h3>
            <span className="zone-badge">{formatNumber(z.cities_count, lang)} {chartText.cities}</span>
          </div>
          <div className="zone-metrics">
            <div>
              <span>{chartText.alertRate}</span>
              <strong>{formatNumber(z.alert_rate_pct, lang)}%</strong>
            </div>
            <div>
              <span>{chartText.alertHours}</span>
              <strong>{formatNumber(z.alert_hours, lang)}</strong>
            </div>
            <div>
              <span>{chartText.dangerHours}</span>
              <strong>{formatNumber(z.danger_hours, lang)}</strong>
            </div>
            <div>
              <span>{chartText.maxRain24}</span>
              <strong>{formatNumber(z.max_rain_24h, lang)} {text.mm}</strong>
            </div>
          </div>
          <p className="analysis-note zone-foot">
            {chartText.topCityLabel}: <strong>{cityText(z.top_city)}</strong> · {chartText.maxRisk}:{" "}
            <strong>{formatNumber(z.max_risk_score, lang)} / 100</strong>
          </p>
        </article>
      ))}
    </div>
  );
}

function RiskDriversList({ rows, cityText, text, chartText, lang, showDate }) {
  return (
    <div className="drivers-list">
      {rows.map((row, idx) => {
        const levelKey = riskKeyOf(row.risk_level);
        return (
          <div className="driver-row" key={`${row.city}-${idx}`}>
            <div className="driver-row-head">
              <strong>
                {cityText(row.city)}
                {showDate && row.event_date ? ` · ${formatDate(row.event_date, lang)}` : ""}
              </strong>
              <span className="driver-row-meta">
                {row.rain_sum_24h > 0 && (
                  <small>{text.rain24}: {formatNumber(row.rain_sum_24h, lang)} {text.mm}</small>
                )}
                <span className={`level-pill ${toneOf(row.risk_level)}`}>
                  {levelKey ? text[levelKey] : row.risk_level} <small>{formatNumber(row.risk_score, lang)}</small>
                </span>
              </span>
            </div>
            <div className="driver-bar" role="img" aria-label={chartText.driversTitle}>
              {row.rainfall_share_pct > 0 && (
                <span
                  className="driver-seg seg-rain"
                  style={{ width: `${row.rainfall_share_pct}%` }}
                  title={`${chartText.driverRain}: ${formatNumber(row.rainfall_pts, lang)} (${formatNumber(row.rainfall_share_pct, lang)}%)`}
                />
              )}
              {row.antecedent_share_pct > 0 && (
                <span
                  className="driver-seg seg-antecedent"
                  style={{ width: `${row.antecedent_share_pct}%` }}
                  title={`${chartText.driverAntecedent}: ${formatNumber(row.antecedent_pts, lang)} (${formatNumber(row.antecedent_share_pct, lang)}%)`}
                />
              )}
              {row.terrain_share_pct > 0 && (
                <span
                  className="driver-seg seg-terrain"
                  style={{ width: `${row.terrain_share_pct}%` }}
                  title={`${chartText.driverTerrain}: ${formatNumber(row.terrain_pts, lang)} (${formatNumber(row.terrain_share_pct, lang)}%)`}
                />
              )}
            </div>
            <div className="driver-pts">
              <span>{chartText.driverRain}: <strong>{formatNumber(row.rainfall_pts, lang)}</strong></span>
              <span>{chartText.driverAntecedent}: <strong>{formatNumber(row.antecedent_pts, lang)}</strong></span>
              <span>{chartText.driverTerrain}: <strong>{formatNumber(row.terrain_pts, lang)}</strong></span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ModelBenchmarkCards({ models, chartText, lang, text }) {
  if (!models) return null;
  const rs = models.risk_score;
  const rl = models.risk_level;
  const rf = models.rainfall;
  const cards = [];
  if (rs) {
    cards.push({
      key: "rs",
      title: chartText.mlRiskScore,
      version: rs.model_version,
      stage: rs.stage,
      rows: rs.row_counts?.test,
      primaryLabel: "MAE",
      primaryVal: rs.metrics?.mae,
      secondaryLabel: "RMSE",
      secondaryVal: rs.metrics?.rmse,
      baselineLabel: rs.baseline_metrics?.mae !== undefined ? `${chartText.vsBaseline} (${formatNumber(rs.baseline_metrics.mae, lang)})` : null,
    });
  }
  if (rl) {
    cards.push({
      key: "rl",
      title: chartText.mlRiskLevel,
      version: rl.model_version,
      stage: rl.stage,
      rows: rl.row_counts?.test,
      primaryLabel: "Macro-F1",
      primaryVal: rl.metrics?.macro_f1 !== undefined ? rl.metrics.macro_f1 * 100 : null,
      primarySuffix: "%",
      secondaryLabel: "Accuracy",
      secondaryVal: rl.metrics?.accuracy !== undefined ? rl.metrics.accuracy * 100 : null,
      secondarySuffix: "%",
      baselineLabel: rl.baseline_metrics?.macro_f1 !== undefined ? `${chartText.vsBaseline} (${formatNumber(rl.baseline_metrics.macro_f1 * 100, lang)}%)` : null,
    });
  }
  if (rf) {
    cards.push({
      key: "rf",
      title: chartText.mlRainfall,
      version: rf.model_version,
      stage: rf.stage,
      rows: rf.row_counts?.test,
      primaryLabel: "MAE",
      primaryVal: rf.metrics?.mae,
      primarySuffix: ` ${text.mm}`,
      secondaryLabel: "RMSE",
      secondaryVal: rf.metrics?.rmse,
      secondarySuffix: ` ${text.mm}`,
      baselineLabel: rf.baseline_metrics?.mae !== undefined ? `${chartText.vsBaseline} (${formatNumber(rf.baseline_metrics.mae, lang)} ${text.mm})` : null,
    });
  }

  return (
    <div className="model-bench-grid">
      {cards.map((c) => (
        <article className="kpi-card model-card" key={c.key}>
          <div className="model-card-head">
            <span className="kpi-label"><strong>{c.title}</strong></span>
            <code className="model-stage-tag" dir="ltr">{c.stage}</code>
          </div>
          <strong className="kpi-value">
            {c.primaryLabel}: {c.primaryVal === null || c.primaryVal === undefined ? "—" : formatNumber(c.primaryVal, lang)}
            {c.primarySuffix ? <small>{c.primarySuffix}</small> : null}
          </strong>
          <p className="analysis-note">
            {c.secondaryLabel}: <strong>{c.secondaryVal === null || c.secondaryVal === undefined ? "—" : formatNumber(c.secondaryVal, lang)}{c.secondarySuffix ?? ""}</strong>
            {c.baselineLabel ? ` · ${c.baselineLabel}` : ""}
          </p>
          {c.rows !== undefined && (
            <p className="analysis-note">{chartText.testRows}: <strong>{formatNumber(c.rows, lang)}</strong></p>
          )}
        </article>
      ))}
    </div>
  );
}

function PerClassAndMatrix({ riskLevelModel, text, chartText, lang }) {
  const metrics = riskLevelModel?.metrics;
  const perClass = metrics?.per_class;
  const cm = metrics?.confusion_matrix;
  const order = [
    { key: "Safe", label: text.safe, tone: "tone-safe" },
    { key: "Watch", label: text.watch, tone: "tone-watch" },
    { key: "Danger", label: text.danger, tone: "tone-danger" },
    { key: "Severe Danger", label: text.severe, tone: "tone-severe" },
  ];

  if (!perClass && !cm) return null;

  return (
    <div className="chart-grid-2">
      {perClass && (
        <div className="card card-ml">
          <h2>{chartText.perClassTitle}</h2>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{text.risk}</th>
                  <th scope="col">Recall</th>
                  <th scope="col">Precision</th>
                  <th scope="col">F1</th>
                  <th scope="col">{chartText.supportCol}</th>
                </tr>
              </thead>
              <tbody>
                {order.map((lvl) => {
                  const row = perClass[lvl.key];
                  if (!row) return null;
                  return (
                    <tr key={lvl.key}>
                      <td>
                        <span className={`level-pill ${lvl.tone}`}>{lvl.label}</span>
                      </td>
                      <td><strong>{formatNumber(row.recall * 100, lang)}%</strong></td>
                      <td>{formatNumber(row.precision * 100, lang)}%</td>
                      <td>{formatNumber(row.f1 * 100, lang)}%</td>
                      <td>{formatNumber(row.support, lang)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {Array.isArray(cm) && cm.length === 4 && (
        <div className="card card-ml">
          <h2>{chartText.confusionTitle}</h2>
          <div className="table-wrap">
            <table className="data-table cm-table">
              <thead>
                <tr>
                  <th scope="col">{chartText.actualRow}</th>
                  {order.map((lvl) => (
                    <th key={lvl.key} scope="col">{lvl.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cm.map((row, rIdx) => (
                  <tr key={order[rIdx].key}>
                    <td><strong>{order[rIdx].label}</strong></td>
                    {row.map((val, cIdx) => (
                      <td key={cIdx} className={rIdx === cIdx ? "cm-diag" : val > 0 ? "cm-off" : "cm-zero"}>
                        {formatNumber(val, lang)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function EarlyWarningStatsView({ data, chartText, lang }) {
  if (!data || !data.total_danger_events) return null;
  const buckets = Array.isArray(data.buckets) ? data.buckets : [];
  const bucketBars = buckets.map((b) => ({
    id: b.bucket,
    label: chartText.leadBuckets?.[b.bucket] ?? b.bucket,
    bars: [
      {
        value: b.count,
        cls: b.bucket === "0h" ? "series-fill-2" : "series-fill-1",
        title: `${chartText.leadBuckets?.[b.bucket] ?? b.bucket}: ${formatNumber(b.count, lang)}`,
      },
    ],
  }));

  return (
    <div className="early-warn-layout">
      <div className="kpi-grid">
        <article className="kpi-card">
          <span className="kpi-label">{chartText.earlyWarnRate}</span>
          <strong className="kpi-value">{formatNumber(data.early_warning_rate_pct, lang)}<small>%</small></strong>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">{chartText.avgLeadTime}</span>
          <strong className="kpi-value">{formatNumber(data.avg_lead_time_hours, lang)}<small> {chartText.hoursUnit}</small></strong>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">{chartText.maxLeadTime}</span>
          <strong className="kpi-value">{formatNumber(data.max_lead_time_hours, lang)}<small> {chartText.hoursUnit}</small></strong>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">{chartText.dangerEventsCount}</span>
          <strong className="kpi-value">{formatNumber(data.total_danger_events, lang)}</strong>
        </article>
      </div>
      {bucketBars.length > 0 && <HBarChart rows={bucketBars} lang={lang} ariaLabel={chartText.earlyWarnTitle} />}
    </div>
  );
}

function WeatherSignatureTable({ rows, text, chartText, lang }) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">{text.risk}</th>
            <th scope="col">{chartText.samples}</th>
            <th scope="col">{chartText.humidity}</th>
            <th scope="col">{chartText.clouds}</th>
            <th scope="col">{chartText.pressure}</th>
            <th scope="col">{chartText.wind}</th>
            <th scope="col">{chartText.soilMoisture}</th>
            <th scope="col">{text.rain24}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const levelKey = riskKeyOf(r.risk_level);
            return (
              <tr key={r.risk_level}>
                <td>
                  <span className={`level-pill ${toneOf(r.risk_level)}`}>
                    {levelKey ? text[levelKey] : r.risk_level}
                  </span>
                </td>
                <td>{formatNumber(r.sample_hours, lang)}</td>
                <td><strong>{formatNumber(r.avg_humidity_pct, lang)}%</strong></td>
                <td>{formatNumber(r.avg_cloudcover_pct, lang)}%</td>
                <td>{formatNumber(r.avg_pressure_hpa, lang)}</td>
                <td>{formatNumber(r.avg_windspeed_kmh, lang)}</td>
                <td>{formatNumber(r.avg_soil_moisture, lang)}</td>
                <td><strong>{formatNumber(r.avg_rain_24h, lang)} {text.mm}</strong></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function stemLabel(stem, text, chartText) {
  if (/rain|precip/.test(stem)) {
    if (/24/.test(stem)) return text.rain24;
    if (/72/.test(stem)) return text.rain72;
    return chartText.rain;
  }
  if (/risk|score/.test(stem)) return chartText.risk;
  return humanize(stem || "value");
}

/* ----- tabs ----- */

// Every panel stays mounted (just hidden), so switching tabs never refetches or
// resets chart state.
function TabPanel({ id, active, children }) {
  return (
    <div
      role="tabpanel"
      id={`panel-${id}`}
      aria-labelledby={`tab-${id}`}
      hidden={!active}
      className="tab-panel"
    >
      {children}
    </div>
  );
}

/* ----- the charts section ----- */

function ChartsSection({ lang, city, onSelectCity, regions, reloadKey, text, tab, overviewLead, trendsLead }) {
  const chartText = chartLabels[lang] ?? chartLabels.ar;

  const [weeklyDays, setWeeklyDays] = useState(30);
  const [hourlyScope, setHourlyScope] = useState("all");
  const [selectedEvent, setSelectedEvent] = useState(null);

  const overview = useResource(CHART_PATHS.overview, reloadKey);
  const weekly = useResource(`${CHART_PATHS.weekly}?days=${weeklyDays}`, reloadKey);
  const hourly = useResource(
    hourlyScope === "city" && city
      ? `${CHART_PATHS.hourly}?city=${encodeURIComponent(city)}`
      : CHART_PATHS.hourly,
    reloadKey
  );
  const predictions = useResource(CHART_PATHS.predictions, reloadKey);
  const soil = useResource(CHART_PATHS.soil, reloadKey);
  const rainResponse = useResource(CHART_PATHS.rainResponse, reloadKey);
  const seasonality = useResource(CHART_PATHS.seasonality, reloadKey);
  const topEvents = useResource(CHART_PATHS.topEvents, reloadKey);
  const cityProfiles = useResource(CHART_PATHS.cityProfiles, reloadKey);
  const regional = useResource(CHART_PATHS.regional, reloadKey);
  const riskDrivers = useResource(CHART_PATHS.riskDrivers, reloadKey);
  const modelPerf = useResource(CHART_PATHS.modelPerf, reloadKey);
  const stormReplayPath = selectedEvent
    ? `${CHART_PATHS.stormReplay}?city=${encodeURIComponent(selectedEvent.city)}&date=${encodeURIComponent(selectedEvent.date)}`
    : CHART_PATHS.stormReplay;
  const stormReplay = useResource(stormReplayPath, reloadKey);
  const earlyWarning = useResource(CHART_PATHS.earlyWarning, reloadKey);
  const weatherSig = useResource(CHART_PATHS.weatherSignature, reloadKey);

  const [terrainAxis, setTerrainAxis] = useState("elevation");
  const [terrainY, setTerrainY] = useState("alertRate");
  const [weeklyMetric, setWeeklyMetric] = useState("risk");
  const [hourlyMetric, setHourlyMetric] = useState("risk");
  const [yearlyMetric, setYearlyMetric] = useState("hours");
  const [profileMetric, setProfileMetric] = useState("alertRate");
  const [driversScope, setDriversScope] = useState("peaks");
  const [featureModel, setFeatureModel] = useState("risk_level");
  const [predMetric, setPredMetric] = useState(null);

  const region = regions.find((item) => item.id === city) ?? null;
  const cityText = (name) => {
    const match = regions.find((item) => regionKeys(item).includes(nameKey(name)));
    return match ? match[lang] : String(name ?? "");
  };

  const overviewData = useMemo(
    () => (overview.status === "success" ? normalizeOverview(overview.data) : null),
    [overview]
  );
  const weeklyPoints = useMemo(
    () => (weekly.status === "success" ? normalizeWeekly(weekly.data, region) : []),
    [weekly, region]
  );
  const hourlyRows = useMemo(
    () => (hourly.status === "success" ? normalizeHourly(hourly.data) : []),
    [hourly]
  );
  const predData = useMemo(
    () => (predictions.status === "success" ? normalizePredictions(predictions.data, region) : null),
    [predictions, region]
  );
  const soilPoints = useMemo(
    () => (soil.status === "success" ? normalizeSoil(soil.data) : []),
    [soil]
  );
  const rainResponseRows = useMemo(
    () => (rainResponse.status === "success" ? normalizeRainResponse(rainResponse.data) : []),
    [rainResponse]
  );
  const seasonalityRows = useMemo(
    () => (seasonality.status === "success" ? normalizeSeasonality(seasonality.data) : []),
    [seasonality]
  );
  const topEventRows = useMemo(
    () => (topEvents.status === "success" ? normalizeTopEvents(topEvents.data) : []),
    [topEvents]
  );
  const cityProfileRows = useMemo(
    () => (cityProfiles.status === "success" ? normalizeCityProfiles(cityProfiles.data) : []),
    [cityProfiles]
  );
  const predictionQuality = useMemo(
    () => (predictions.status === "success" ? normalizePredictionQuality(predictions.data) : null),
    [predictions]
  );

  const cities = overviewData?.cities ?? [];

  /* city risk comparison */
  const riskRows = cities
    .filter((row) => row.score !== null)
    .sort((a, b) => b.score - a.score)
    .map((row, index) => ({
      id: `${row.city}-${index}`,
      label: cityText(row.city),
      bars: [
        {
          value: row.score,
          cls: toneOf(row.level),
          title: `${cityText(row.city)}: ${formatNumber(row.score, lang)} / 100`,
        },
      ],
    }));

  /* 24h vs 72h rainfall */
  const rainRows = cities
    .filter((row) => row.rain24 !== null || row.rain72 !== null)
    .sort((a, b) => (b.rain72 ?? b.rain24 ?? 0) - (a.rain72 ?? a.rain24 ?? 0))
    .map((row, index) => ({
      id: `${row.city}-${index}`,
      label: cityText(row.city),
      bars: [
        { value: row.rain24, cls: "series-fill-1", title: `${text.rain24} · ${cityText(row.city)}` },
        { value: row.rain72, cls: "series-fill-2", title: `${text.rain72} · ${cityText(row.city)}` },
      ],
    }));

  /* terrain vs risk (supports historical alert rate, historical max risk, or current risk) */
  const terrainOptions = [
    { key: "elevation", label: chartText.elevation },
    { key: "slope", label: chartText.slope },
  ].filter((option) => cities.some((row) => row[option.key] !== null));
  const activeTerrain = terrainOptions.some((option) => option.key === terrainAxis)
    ? terrainAxis
    : terrainOptions[0]?.key;

  const terrainYOptions = [
    { key: "alertRate", label: chartText.alertRateAxis },
    { key: "maxRisk", label: chartText.maxRiskAxis },
    { key: "current", label: chartText.currentRiskAxis },
  ];
  const activeTerrainY = terrainYOptions.some((o) => o.key === terrainY) ? terrainY : "alertRate";

  const terrainPoints = useMemo(() => {
    const profileByCity = new Map(cityProfileRows.map((p) => [nameKey(p.city), p]));
    return cities
      .filter((row) => row[activeTerrain] !== null && row.score !== null)
      .map((row) => {
        const prof = profileByCity.get(nameKey(row.city));
        const yVal =
          activeTerrainY === "current"
            ? row.score
            : activeTerrainY === "maxRisk"
              ? (prof?.maxRisk ?? row.score)
              : (prof?.alertRate ?? 0);
        const levelHint =
          activeTerrainY === "current"
            ? row.level
            : (prof?.alertRate ?? 0) >= 1.0
              ? "Severe Danger"
              : (prof?.alertRate ?? 0) >= 0.2
                ? "Danger"
                : (prof?.alertRate ?? 0) > 0
                  ? "Watch"
                  : "Safe";
        return {
          x: row[activeTerrain],
          y: yVal,
          level: levelHint,
          title: `${cityText(row.city)} · ${chartText[activeTerrain]}: ${formatNumber(row[activeTerrain], lang)} · ${
            terrainYOptions.find((o) => o.key === activeTerrainY)?.label
          }: ${formatNumber(yVal, lang)}${activeTerrainY === "alertRate" ? "%" : ""}`,
        };
      });
  }, [cities, cityProfileRows, activeTerrain, activeTerrainY, lang]);

  /* weekly trend */
  const weeklyHasHour = weeklyPoints.some((point) => point.hasHour);
  const weeklyFormat = new Intl.DateTimeFormat(LOCALES[lang] ?? lang, {
    month: "short",
    day: "numeric",
    ...(weeklyHasHour ? { hour: "2-digit", hour12: false } : {}),
    timeZone: "UTC",
  });
  const weeklyCategories = weeklyPoints.map((point) => ({
    label: weeklyFormat.format(point.ms),
    title: `${weeklyFormat.format(point.ms)} · ${chartText.sampleHours}: ${
      point.readingHours === null ? "—" : formatNumber(point.readingHours, lang)
    }`,
  }));
  const weeklyOptions = [
    { key: "risk", label: chartText.risk, show: weeklyPoints.some((p) => p.avg !== null || p.max !== null) },
    { key: "rain", label: chartText.totalRain, show: weeklyPoints.some((p) => p.rain !== null) },
    { key: "hours", label: chartText.hoursCount, show: weeklyPoints.some((p) => p.alertHours !== null || p.rainyHours !== null) },
  ].filter((option) => option.show);
  const activeWeekly = weeklyOptions.some((option) => option.key === weeklyMetric)
    ? weeklyMetric
    : weeklyOptions[0]?.key;
  const weeklySeries =
    activeWeekly === "rain"
      ? [{ key: "rain", label: chartText.totalRain, cls: "series-1", values: weeklyPoints.map((p) => p.rain) }]
      : activeWeekly === "hours"
        ? [
            { key: "rainy", label: chartText.rainyHours, cls: "series-1", values: weeklyPoints.map((p) => p.rainyHours) },
            { key: "alert", label: chartText.alertHours, cls: "series-2", dashed: true, values: weeklyPoints.map((p) => p.alertHours) },
          ]
        : [
            { key: "avg", label: chartText.avgRisk, cls: "series-1", values: weeklyPoints.map((p) => p.avg) },
            { key: "max", label: chartText.maxRisk, cls: "series-2", dashed: true, values: weeklyPoints.map((p) => p.max) },
          ];

  /* hourly pattern */
  const hourlyCategories = hourlyRows.map((row) => ({
    label: `${String(row.hour).padStart(2, "0")}:00`,
    title: `${String(row.hour).padStart(2, "0")}:00 (${chartText.samples}: ${
      row.samples === null ? "—" : formatNumber(row.samples, lang)
    })`,
  }));
  const hourlyOptions = [
    { key: "risk", label: chartText.avgHourlyRisk, show: hourlyRows.some((r) => r.risk !== null) },
    { key: "rain", label: chartText.avgHourlyRain, show: hourlyRows.some((r) => r.rain !== null) },
    { key: "alert", label: chartText.alertRate, show: hourlyRows.some((r) => r.alertRate !== null) },
  ].filter((option) => option.show);
  const activeHourly = hourlyOptions.some((option) => option.key === hourlyMetric)
    ? hourlyMetric
    : hourlyOptions[0]?.key;

  /* predictions vs actual */
  const predMetrics = predData?.metrics ?? [];
  const activePred =
    predMetrics.find((metric) => metric.stem === predMetric) ??
    predMetrics.find((metric) => /risk|score/.test(metric.stem)) ??
    predMetrics[0];
  const predOptions = predMetrics.map((metric) => ({
    key: metric.stem,
    label: stemLabel(metric.stem, text, chartText),
  }));
  const predLabelOf = (point) =>
    predData.mode === "time"
      ? formatTime(point.time, lang, HOUR_ONLY)
      : predData.mode === "city"
        ? cityText(point.city)
        : String(point.index + 1);
  const predTitleOf = (point) =>
    predData.mode === "time" ? formatTime(point.time, lang, DATE_TIME) : undefined;

  /* soil moisture impact */
  const soilScatter = soilPoints.map((row) => ({
    x: row.x,
    y: row.y,
    size: row.rain24,
    level: row.level,
    title: `${chartText.soilMoisture}: ${formatNumber(row.x, lang)} · ${text.score}: ${formatNumber(
      row.y,
      lang
    )}${row.rain24 === null ? "" : ` · ${text.rain24}: ${formatNumber(row.rain24, lang)} ${text.mm}`}`,
  }));

  const overviewEmpty = (items) => overviewData !== null && items.length === 0;

  /* risk response to accumulated rain */
  const rainResponseRowsBars = rainResponseRows.map((row, index) => {
    const label = bucketLabel(row.bucket, chartText);
    return {
      id: `${row.bucket}-${index}`,
      label,
      bars: [
        {
          value: row.avgRisk,
          cls: "series-fill-1",
          suffix: "",
          title: `${chartText.avgRisk} · ${label}: ${row.avgRisk === null ? "—" : formatNumber(row.avgRisk, lang)}`,
        },
        {
          value: row.alertRate,
          cls: "series-fill-2",
          suffix: "%",
          title: `${chartText.alertRate} · ${label}: ${row.alertRate === null ? "—" : `${formatNumber(row.alertRate, lang)}%`} (${chartText.samples}: ${formatNumber(row.samples ?? 0, lang)})`,
        },
      ],
    };
  });

  /* seasonality */
  const seasonalityCategories = seasonalityRows.map((row) => ({
    label: formatMonth(row.month, lang),
    title: `${formatMonth(row.month, lang)} · ${chartText.samples}: ${formatNumber(row.rainyPerYear ?? 0, lang)}`,
  }));
  const seasonalitySeries = [
    {
      key: "rainy",
      label: chartText.rainyHoursPerYear,
      cls: "series-1",
      values: seasonalityRows.map((row) => row.rainyPerYear),
    },
    {
      key: "alert",
      label: chartText.alertHoursPerYear,
      cls: "series-2",
      dashed: true,
      values: seasonalityRows.map((row) => row.alertPerYear),
    },
  ];
  const seasonalityYears = seasonalityRows.find((row) => row.years !== null)?.years ?? null;

  /* long-run city profiles */
  const profileMetricOptions = [
    { key: "alertRate", label: chartText.alertRate, suffix: "%" },
    { key: "dangerHours", label: chartText.dangerHours, suffix: "" },
    { key: "maxRain24", label: chartText.maxRain24, suffix: ` ${text.mm}` },
    { key: "maxRisk", label: chartText.maxRisk, suffix: "" },
    { key: "avgRisk", label: chartText.avgRisk, suffix: "" },
  ];
  const activeProfileMeta = profileMetricOptions.find((o) => o.key === profileMetric) ?? profileMetricOptions[0];
  const cityProfileBars = [...cityProfileRows]
    .sort((a, b) => (b[activeProfileMeta.key] ?? 0) - (a[activeProfileMeta.key] ?? 0))
    .map((row, index) => ({
      id: `${row.city}-${index}`,
      label: cityText(row.city),
      bars: [
        {
          value: row[activeProfileMeta.key],
          cls: activeProfileMeta.key === "dangerHours" || activeProfileMeta.key === "maxRisk" ? "series-fill-2" : "series-fill-1",
          title: `${cityText(row.city)} · ${activeProfileMeta.label}: ${
            row[activeProfileMeta.key] === null ? "—" : `${formatNumber(row[activeProfileMeta.key], lang)}${activeProfileMeta.suffix}`
          } · ${chartText.alertHours}: ${formatNumber(row.alertHours ?? 0, lang)} · ${chartText.rainyHours}: ${formatNumber(
            row.rainyHours ?? 0,
            lang
          )}`,
        },
      ],
    }));

  /* regional & yearly analytics */
  const zoneRows = useMemo(
    () => (regional.status === "success" && Array.isArray(regional.data?.zones) ? regional.data.zones : []),
    [regional]
  );
  const yearlyRows = useMemo(
    () => (regional.status === "success" && Array.isArray(regional.data?.yearly) ? regional.data.yearly : []),
    [regional]
  );
  const yearlyCategories = yearlyRows.map((row) => ({
    label: String(row.year),
    title: `${row.year} · ${chartText.stormDays}: ${formatNumber(row.storm_days ?? 0, lang)} · ${chartText.maxRain24}: ${formatNumber(
      row.max_rain_24h ?? 0,
      lang
    )} ${text.mm}`,
  }));
  const yearlySeries =
    yearlyMetric === "rain"
      ? [{ key: "total_rainfall", label: chartText.totalRain, cls: "series-1", values: yearlyRows.map((r) => toNumber(r.total_rainfall)) }]
      : [
          { key: "alert_hours", label: chartText.alertHours, cls: "series-2", values: yearlyRows.map((r) => toNumber(r.alert_hours)) },
          { key: "danger_hours", label: chartText.dangerHours, cls: "series-1", dashed: true, values: yearlyRows.map((r) => toNumber(r.danger_hours)) },
        ];

  /* storm replay */
  const replayData = useMemo(() => {
    if (stormReplay.status !== "success") return { city: null, date: null, points: [] };
    const rows = Array.isArray(stormReplay.data?.data) ? stormReplay.data.data : [];
    return {
      city: stormReplay.data?.city ?? null,
      date: stormReplay.data?.event_date ?? null,
      points: rows.map((r) => ({
        time: r.local_time ?? r.event_time,
        risk: toNumber(r.risk_score),
        rain24: toNumber(r.rain_sum_24h),
        rain1h: toNumber(r.avg_rainfall),
        level: r.risk_level,
      })),
    };
  }, [stormReplay]);
  const activeEventKey = selectedEvent ?? (replayData.city && replayData.date ? { city: replayData.city, date: replayData.date } : null);

  /* risk drivers */
  const driversData = useMemo(() => {
    if (riskDrivers.status !== "success") return { current: [], peaks: [] };
    return {
      current: Array.isArray(riskDrivers.data?.current) ? riskDrivers.data.current : [],
      peaks: Array.isArray(riskDrivers.data?.peaks) ? riskDrivers.data.peaks : [],
    };
  }, [riskDrivers]);
  const activeDrivers = driversScope === "current" ? driversData.current : driversData.peaks;

  /* ML model benchmark */
  const mlModels = modelPerf.status === "success" ? modelPerf.data?.models ?? null : null;
  const featureImportanceRows = useMemo(() => {
    const list = mlModels?.[featureModel]?.top_features ?? [];
    return list.map((item, idx) => ({
      id: `${item.feature}-${idx}`,
      label: humanize(String(item.feature).replace(/^(numeric__|categorical__|city_)/, "")),
      bars: [
        {
          value: item.importance_pct,
          cls: featureModel === "risk_level" ? "series-fill-1" : "series-fill-2",
          title: `${item.feature}: ${formatNumber(item.importance_pct, lang)}%`,
        },
      ],
    }));
  }, [mlModels, featureModel, lang]);

  return (
    <>
      <TabPanel id="overview" active={tab === "overview"}>
        {overviewLead}

        <div className="chart-grid-2">
          <ChartCard
            title={chartText.mapTitle}
            note={chartText.mapNote}
            state={overview}
            text={text}
            isEmpty={overviewEmpty(cities)}
          >
            <EgyptGeoMap
              cities={cities}
              activeCity={city}
              onSelectCity={onSelectCity}
              cityText={cityText}
              text={text}
              chartText={chartText}
              lang={lang}
            />
            <ToneLegend text={text} />
          </ChartCard>

          <ChartCard
            title={chartText.commandTitle}
            note={chartText.commandNote}
            state={overview}
            text={text}
            isEmpty={overviewEmpty(cities)}
          >
            <AllCitiesCommandTable
              cities={cities}
              activeCity={city}
              onSelectCity={onSelectCity}
              cityText={cityText}
              text={text}
              chartText={chartText}
              lang={lang}
            />
          </ChartCard>
        </div>
      </TabPanel>

      <TabPanel id="trends" active={tab === "trends"}>
        {trendsLead}
        <ChartCard
          title={`${chartText.weekly} · ${region ? region[lang] : city}`}
          note={chartText.weeklyNote}
          state={weekly}
          text={text}
          isEmpty={weeklyPoints.length === 0 || weeklyOptions.length === 0}
          emptyText={chartText.noCityRows}
          controls={
            <div className="controls-row">
              <MetricSwitch
                options={[
                  { key: 7, label: chartText.days7 },
                  { key: 14, label: chartText.days14 },
                  { key: 30, label: chartText.days30 },
                  { key: 90, label: chartText.days90 },
                ]}
                value={weeklyDays}
                onChange={setWeeklyDays}
                label={chartText.daysLabel}
              />
              <MetricSwitch options={weeklyOptions} value={activeWeekly} onChange={setWeeklyMetric} label={chartText.metric} />
            </div>
          }
        >
          <SeriesChart
            categories={weeklyCategories}
            series={weeklySeries}
            lang={lang}
            ariaLabel={chartText.weekly}
            fixedMax={activeWeekly === "risk" ? 100 : undefined}
          />
          <ChartLegend items={weeklySeries.map((item) => ({ cls: `${item.cls}-key`, label: item.label }))} />
        </ChartCard>

        <ChartCard
          title={`${chartText.hourly} · ${hourlyScope === "city" ? cityText(city) : chartText.allCitiesScope}`}
          note={chartText.hourlyNote}
          state={hourly}
          text={text}
          isEmpty={hourlyRows.length === 0 || hourlyOptions.length === 0}
          controls={
            <div className="controls-row">
              <MetricSwitch
                options={[
                  { key: "all", label: chartText.allCitiesScope },
                  { key: "city", label: chartText.selectedCityScope },
                ]}
                value={hourlyScope}
                onChange={setHourlyScope}
                label={chartText.hoursScope}
              />
              <MetricSwitch options={hourlyOptions} value={activeHourly} onChange={setHourlyMetric} label={chartText.metric} />
            </div>
          }
        >
          <SeriesChart
            categories={hourlyCategories}
            series={[
              {
                key: activeHourly,
                label:
                  activeHourly === "rain"
                    ? chartText.avgHourlyRain
                    : activeHourly === "alert"
                      ? chartText.alertRate
                      : chartText.avgHourlyRisk,
                cls: "series-1",
                values: hourlyRows.map((row) =>
                  activeHourly === "rain" ? row.rain : activeHourly === "alert" ? row.alertRate : row.risk
                ),
              },
            ]}
            lang={lang}
            ariaLabel={chartText.hourly}
            fixedMax={activeHourly === "risk" || activeHourly === "alert" ? 100 : undefined}
            suffix={activeHourly === "alert" ? "%" : ""}
          />
        </ChartCard>

        <div className="chart-grid-2">
          <ChartCard
            title={chartText.rainResponse}
            note={chartText.rainResponseNote}
            state={rainResponse}
            text={text}
            isEmpty={rainResponseRows.length === 0}
          >
            <HBarChart
              rows={rainResponseRowsBars}
              lang={lang}
              ariaLabel={chartText.rainResponse}
            />
            <ChartLegend
              items={[
                { cls: "series-fill-1", label: chartText.avgRisk },
                { cls: "series-fill-2", label: chartText.alertRate },
              ]}
            />
          </ChartCard>

          <ChartCard
            title={chartText.seasonality}
            note={
              seasonalityYears === null
                ? chartText.seasonalityNote
                : `${chartText.seasonalityNote} ${chartText.yearsCovered}: ${formatNumber(
                    seasonalityYears,
                    lang
                  )}.`
            }
            state={seasonality}
            text={text}
            isEmpty={seasonalityRows.length === 0}
          >
            <SeriesChart
              categories={seasonalityCategories}
              series={seasonalitySeries}
              lang={lang}
              ariaLabel={chartText.seasonality}
            />
            <ChartLegend
              items={[
                { cls: "series-1-key", label: chartText.rainyHoursPerYear },
                { cls: "series-2-key", label: chartText.alertHoursPerYear },
              ]}
            />
          </ChartCard>
        </div>

        <ChartCard
          title={chartText.earlyWarnTitle}
          note={chartText.earlyWarnNote}
          state={earlyWarning}
          text={text}
          isEmpty={earlyWarning.status === "success" && !earlyWarning.data?.total_danger_events}
        >
          <EarlyWarningStatsView data={earlyWarning.data} chartText={chartText} lang={lang} />
        </ChartCard>

        <ChartCard
          title={chartText.yearlyTitle}
          note={chartText.yearlyNote}
          state={regional}
          text={text}
          isEmpty={yearlyRows.length === 0}
          controls={
            <MetricSwitch
              options={[
                { key: "hours", label: chartText.alertHours },
                { key: "rain", label: chartText.totalRain },
              ]}
              value={yearlyMetric}
              onChange={setYearlyMetric}
              label={chartText.metric}
            />
          }
        >
          <SeriesChart
            categories={yearlyCategories}
            series={yearlySeries}
            lang={lang}
            ariaLabel={chartText.yearlyTitle}
            suffix={yearlyMetric === "rain" ? ` ${text.mm}` : ""}
          />
          <ChartLegend items={yearlySeries.map((item) => ({ cls: `${item.cls}-key`, label: item.label }))} />
        </ChartCard>
      </TabPanel>

      <TabPanel id="cities" active={tab === "cities"}>
        <div className="card">
          <h2>{chartText.zonesTitle}</h2>
          <p className="analysis-note chart-note">{chartText.zonesNote}</p>
          <StateMessage state={regional} text={text} isEmpty={zoneRows.length === 0}>
            <ZoneCards zones={zoneRows} chartText={chartText} cityText={cityText} text={text} lang={lang} />
          </StateMessage>
        </div>

        <div className="chart-grid-2">
          <ChartCard
            title={chartText.cityRisk}
            note={chartText.cityRiskNote}
            state={overview}
            text={text}
            isEmpty={overviewEmpty(riskRows)}
          >
            <HBarChart rows={riskRows} lang={lang} ariaLabel={chartText.cityRisk} />
            <ToneLegend text={text} />
          </ChartCard>

          <ChartCard
            title={chartText.distribution}
            note={chartText.distributionNote}
            state={overview}
            text={text}
            isEmpty={overviewData !== null && overviewData.distribution === null}
          >
            {overviewData?.distribution && (
              <StackedBar counts={overviewData.distribution} text={text} chartText={chartText} lang={lang} />
            )}
          </ChartCard>
        </div>

        <ChartCard
          title={chartText.rainCompare}
          state={overview}
          text={text}
          isEmpty={overviewEmpty(rainRows)}
        >
          <HBarChart rows={rainRows} lang={lang} ariaLabel={chartText.rainCompare} suffix={` ${text.mm}`} />
          <ChartLegend
            items={[
              { cls: "series-fill-1", label: text.rain24 },
              { cls: "series-fill-2", label: text.rain72 },
            ]}
          />
        </ChartCard>

        <ChartCard
          title={chartText.cityProfile}
          note={chartText.cityProfileNote}
          state={cityProfiles}
          text={text}
          isEmpty={cityProfileBars.length === 0}
          controls={
            <MetricSwitch
              options={profileMetricOptions}
              value={activeProfileMeta.key}
              onChange={setProfileMetric}
              label={chartText.metric}
            />
          }
        >
          <HBarChart
            rows={cityProfileBars}
            lang={lang}
            ariaLabel={chartText.cityProfile}
            suffix={activeProfileMeta.suffix}
          />
        </ChartCard>

        <ChartCard
          title={chartText.topEvents}
          note={chartText.topEventsNote}
          state={topEvents}
          text={text}
          isEmpty={topEventRows.length === 0}
        >
          <EventsTable
            rows={topEventRows}
            lang={lang}
            text={text}
            chartText={chartText}
            cityText={cityText}
            selectedEvent={activeEventKey}
            onSelectEvent={setSelectedEvent}
          />
        </ChartCard>

        <ChartCard
          title={
            replayData.city
              ? `${chartText.replayTitle} · ${cityText(replayData.city)} (${formatDate(replayData.date, lang)})`
              : chartText.replayTitle
          }
          note={chartText.replayNote}
          state={stormReplay}
          text={text}
          isEmpty={replayData.points.length === 0}
        >
          <SeriesChart
            categories={replayData.points.map((p) => ({
              label: formatTime(p.time, lang, { month: "short", day: "numeric", hour: "2-digit", hour12: false }),
              title: `${formatTime(p.time, lang, DATE_TIME)} · ${text.score}: ${p.risk ?? "—"} · ${text.rain24}: ${
                p.rain24 === null ? "—" : `${formatNumber(p.rain24, lang)} ${text.mm}`
              }`,
            }))}
            series={[
              { key: "risk", label: text.score, cls: "series-2", values: replayData.points.map((p) => p.risk) },
              { key: "rain24", label: text.rain24, cls: "series-1", dashed: true, values: replayData.points.map((p) => p.rain24) },
            ]}
            lang={lang}
            ariaLabel={chartText.replayTitle}
          />
          <ChartLegend
            items={[
              { cls: "series-2-key", label: text.score },
              { cls: "series-1-key", label: `${text.rain24} (${text.mm})` },
            ]}
          />
        </ChartCard>
      </TabPanel>

      <TabPanel id="environment" active={tab === "environment"}>
        <ChartCard
          title={chartText.driversTitle}
          note={chartText.driversNote}
          state={riskDrivers}
          text={text}
          isEmpty={activeDrivers.length === 0}
          controls={
            <MetricSwitch
              options={[
                { key: "peaks", label: chartText.driversPeaks },
                { key: "current", label: chartText.driversCurrent },
              ]}
              value={driversScope}
              onChange={setDriversScope}
              label={chartText.metric}
            />
          }
        >
          <RiskDriversList
            rows={activeDrivers}
            cityText={cityText}
            text={text}
            chartText={chartText}
            lang={lang}
            showDate={driversScope === "peaks"}
          />
          <ChartLegend
            items={[
              { cls: "seg-rain", label: chartText.driverRain },
              { cls: "seg-antecedent", label: chartText.driverAntecedent },
              { cls: "seg-terrain", label: chartText.driverTerrain },
            ]}
          />
        </ChartCard>

        <div className="chart-grid-2">
          <ChartCard
            title={chartText.terrain}
            note={chartText.terrainNote}
            state={overview}
            text={text}
            isEmpty={overviewEmpty(terrainPoints)}
            controls={
              <div className="controls-row">
                <MetricSwitch
                  options={terrainYOptions}
                  value={activeTerrainY}
                  onChange={setTerrainY}
                  label={chartText.metric}
                />
                <MetricSwitch
                  options={terrainOptions}
                  value={activeTerrain}
                  onChange={setTerrainAxis}
                  label={chartText.metric}
                />
              </div>
            }
          >
            <ScatterChart
              points={terrainPoints}
              xLabel={chartText[activeTerrain] ?? ""}
              yLabel={terrainYOptions.find((o) => o.key === activeTerrainY)?.label ?? text.score}
              lang={lang}
              ariaLabel={chartText.terrain}
            />
            <ToneLegend text={text} />
          </ChartCard>

          <ChartCard
            title={chartText.soil}
            note={chartText.soilNote}
            state={soil}
            text={text}
            isEmpty={soilPoints.length === 0}
          >
            <ScatterChart
              points={soilScatter}
              xLabel={chartText.soilMoisture}
              yLabel={text.score}
              lang={lang}
              ariaLabel={chartText.soil}
            />
            <ToneLegend text={text} />
          </ChartCard>
        </div>

        <ChartCard
          title={chartText.weatherSigTitle}
          note={chartText.weatherSigNote}
          state={weatherSig}
          text={text}
          isEmpty={!Array.isArray(weatherSig.data?.data) || weatherSig.data.data.length === 0}
        >
          <WeatherSignatureTable
            rows={weatherSig.data?.data ?? []}
            text={text}
            chartText={chartText}
            lang={lang}
          />
        </ChartCard>
      </TabPanel>
    </>
  );
}

/* ---------- main component ---------- */

export default function AnalysisPanel({ activeSection = "overview", lang, city, onSelectCity, regions = [], hero = null }) {
  const text = labels[lang] ?? labels.ar;
  const dir = lang === "ar" ? "rtl" : "ltr";

  const [reloadKey, setReloadKey] = useState(0);
  const [metric, setMetric] = useState("score");
  const tab = activeSection;

  // Status and KPIs are city-independent: fetched once (then cached), never on
  // city change. History is keyed by the encoded city, so it only refetches
  // when the selected city actually changes.
  const status = useResource("/analysis/current-status", reloadKey);
  const kpis = useResource("/analysis/kpis/extended", reloadKey);
  const meta = useResource("/analysis/meta", reloadKey);
  const history = useResource(
    city ? `/analysis/history/${encodeURIComponent(city)}` : null,
    reloadKey
  );

  // The API row for the selected region (matched by canonical id / name from the
  // existing current-status response), or null when it has no current record.
  const selectedRecord = useMemo(() => {
    if (status.status !== "success") return null;
    const region = regions.find((item) => item.id === city);
    if (!region) return null;
    const rows = toList(status.data).filter(isPlainObject).map(normalizeStatus);
    return findRecord(region, rows);
  }, [status, regions, city]);
  const kpiRows = useMemo(
    () => (kpis.status === "success" ? normalizeKpis(kpis.data) : []),
    [kpis]
  );
  const metaInfo = useMemo(
    () => (meta.status === "success" ? normalizeMeta(meta.data) : null),
    [meta]
  );
  const points = useMemo(
    () => (history.status === "success" ? normalizeHistory(history.data) : []),
    [history]
  );

  const availableMetrics = ["score", "rain", "rain24"].filter((key) =>
    points.some((p) => p[key] !== null)
  );
  const activeMetric = availableMetrics.includes(metric)
    ? metric
    : availableMetrics[0];
  const metricName = {
    score: text.score,
    rain: `${text.rainfall} (${text.mm})`,
    rain24: `${text.rain24} (${text.mm})`,
  };

  const regionLabel = (id) =>
    regions.find((region) => region.id === id)?.[lang] ?? id ?? "";

  // The five metrics of the selected-city card. A missing value is shown as "—".
  const cityMetrics = (() => {
    const record = selectedRecord;
    const number = (value, suffix) =>
      value === null || value === undefined
        ? null
        : `${formatNumber(value, lang)}${suffix}`;
    const rows = [
      { key: "score", label: text.score, value: number(record?.score, " / 100") },
      { key: "rain", label: text.rainfall, value: number(record?.rain, ` ${text.mm}`) },
      { key: "rain24", label: text.rain24, value: number(record?.rain24, ` ${text.mm}`) },
      { key: "rain72", label: text.rain72, value: number(record?.rain72, ` ${text.mm}`) },
      {
        key: "updated",
        label: text.updated,
        value: record?.time ? formatTime(record.time, lang, DATE_TIME) || null : null,
      },
    ];
    return rows.map((row) => ({
      ...row,
      empty: row.value === null,
      value: row.value ?? "—",
    }));
  })();

  const kpiLabel = (row) => {
    const known = row.key ? kpiLabels[row.key.toLowerCase()] : null;
    if (known) return known[lang];
    return typeof row.label === "string" ? humanize(row.label) : String(row.label);
  };

  const kpiUnit = (row) => {
    const key = row.key ?? "";
    if (/_cities|_count|_hours|cities_count/.test(key)) return "";
    if (/risk_score$/.test(key)) return "/ 100";
    return /rain/i.test(key) ? text.mm : "";
  };

  const kpiValue = (row) => {
    if (typeof row.value === "boolean") return row.value ? text.yes : text.no;
    if (row.key === "highest_risk_city") return regionLabel(String(row.value));
    const numeric = typeof row.value === "number" ? row.value : null;
    return numeric !== null ? formatNumber(numeric, lang) : String(row.value);
  };

  const tabs = [
    { id: "overview", label: text.tabOverview },
    { id: "trends", label: text.tabTrends },
    { id: "forecasts", label: text.tabForecasts },
    { id: "cities", label: text.tabCities },
    { id: "environment", label: text.tabEnvironment },
  ];

  // Arrow keys move between tabs; the direction follows the page (RTL/LTR).
  const handleTabKeyDown = (event) => {
    const index = tabs.findIndex((item) => item.id === tab);
    const forward = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const backward = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    let next = null;
    if (event.key === forward) next = (index + 1) % tabs.length;
    else if (event.key === backward) next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    setTab(tabs[next].id);
    document.getElementById(`tab-${tabs[next].id}`)?.focus();
  };

  const historyCard = (
    <div className="card">
      <div className="chart-heading">
        <h2>
          {text.historyTitle} · {regionLabel(city)}
        </h2>
        {availableMetrics.length > 1 && (
          <div className="metric-switch" role="group" aria-label={text.metricLabel}>
            {availableMetrics.map((key) => (
              <button
                key={key}
                type="button"
                className={key === activeMetric ? "active" : ""}
                onClick={() => setMetric(key)}
              >
                {metricName[key]}
              </button>
            ))}
          </div>
        )}
      </div>
      <StateMessage
        state={history}
        text={text}
        isEmpty={points.length === 0}
        emptyText={text.noHistory}
        notFoundIsEmpty
      >
        {activeMetric ? (
          <LineChart points={points} metric={activeMetric} lang={lang} text={text} />
        ) : (
          <p className="analysis-note">{text.noMetric}</p>
        )}
      </StateMessage>
    </div>
  );

  const overviewLead = (
    <>
      {hero}

      <div className="card">
        <h2>{text.kpiTitle}</h2>
        <StateMessage state={kpis} text={text} isEmpty={kpiRows.length === 0}>
          <div className="kpi-grid">
            {kpiRows.map((row) => (
              <article className="kpi-card" key={row.id}>
                <span className="kpi-label">{kpiLabel(row)}</span>
                <strong className="kpi-value">
                  {kpiValue(row)}
                  {(row.unit || kpiUnit(row)) && (
                    <small> {row.unit || kpiUnit(row)}</small>
                  )}
                </strong>
              </article>
            ))}
          </div>
        </StateMessage>
      </div>

      <div className="card selected-city-card">
        <h2>
          {text.statusTitle} · {regionLabel(city)}
        </h2>
        <StateMessage state={status} text={text}>
          <dl className="city-metrics">
            {cityMetrics.map((metricRow) => (
              <div className="city-metric" key={metricRow.key}>
                <dt>{metricRow.label}</dt>
                <dd className={metricRow.empty ? "is-empty" : ""}>{metricRow.value}</dd>
              </div>
            ))}
          </dl>
          {!selectedRecord && <p className="analysis-note">{text.noData}</p>}
        </StateMessage>
      </div>
    </>
  );

  return (
    <section className="analysis-panel" dir={dir}>
      <div className="analysis-header">
        <p className="eyebrow">{text.eyebrow}</p>
        <button
          className="toolbar-button"
          type="button"
          onClick={() => setReloadKey((current) => current + 1)}
        >
          {text.refresh}
        </button>
      </div>

      <FreshnessBanner meta={metaInfo} text={text} lang={lang} />

      <ChartsSection
        lang={lang}
        city={city}
        onSelectCity={onSelectCity}
        regions={regions}
        reloadKey={reloadKey}
        text={text}
        tab={tab}
        overviewLead={overviewLead}
        trendsLead={historyCard}
      />
    </section>
  );
}