![Flood Shield — Egypt Flash Flood Early Warning System](docs/assets/cover.jpg)

# Flood Shield — Egypt Flash Flood Early Warning System

**Flood Shield** is an end-to-end, real-time data engineering, machine learning, and early-warning platform built to monitor flash-flood risk across **15 high-risk Egyptian regions** (Sinai, Red Sea coast, and Upper Egypt).

It combines **Apache Kafka**, **PySpark 3.5** (Medallion Architecture on **SQL Server**), **Apache Airflow 2.10**, **XGBoost** next-hour forecasting, a **LangChain + Chroma** AI Flood Assistant, **Grafana** data observability, and **Warn Me** personalized Email/Telegram alerts behind a bilingual (**Arabic / English**) **React + Vite** dashboard.

---

## System Architecture

![Flood Shield System Architecture](docs/assets/architecture.jpg)

---

## Key Capabilities

- **Medallion Data Warehouse (SQL Server):**
  - **Bronze (`bronze.historical_weather`, `bronze.live_weather`):** 5+ years of hourly Open-Meteo reanalysis + live hourly Kafka-ingested readings.
  - **Silver (`silver.fact_weather_features`):** Cleaned, deduplicated, terrain-enriched records with rolling rainfall (`1h`, `3h`, `6h`, `24h`, `72h`), lag features, and soil moisture.
  - **Gold (`gold.fact_hourly_risk`, `gold.dim_location`, `gold.predictions`, `gold.alert_subscribers`):** Hourly risk scores (`0–100`), risk levels (`Safe`, `Watch`, `Danger`, `Severe Danger`), next-hour ML forecasts, and alert subscriptions.
- **Orchestration (Apache Airflow 2.10):**
  - `historical_bootstrap` (one-time setup & 5-year backfill)
  - `hourly_ingestion` (`@hourly`: Kafka producer → consumer → Spark incremental → Gold risk scoring)
  - `ml_inference` (Dataset-triggered by `gold.fact_hourly_risk` → next-hour XGBoost inference → `Warn Me` dispatcher)
  - `ml_retraining` (every 14 days: chronological purged split, baseline & production gate)
- **Machine Learning (XGBoost):**
  - Next-hour **Rainfall** regressor, **Risk Score** regressor, and **Risk Level** classifier.
- **Interactive Dashboard & AI Copilot (React + FastAPI):**
  - Bilingual (**العربية / English**) & Light/Dark themes with **Overview & Live Map**, **Trends & Lead Time**, **Regions & Storm Replay**, **Terrain & Weather**, **Warn Me** (Email + 1-click Telegram), and **Flood Assistant** (LangChain + Chroma RAG).
- **Data Observability & Quality (Grafana 11.4):**
  - Provisioned dashboards & alert rules monitoring Bronze/Silver/Gold row counts, 15-city freshness, null/anomaly/duplicate rates, DAG runs, and prediction accuracy.

---

## Monitored Regions (15)

`St. Catherine` · `Dahab` · `Nuweiba` · `Taba` · `Sharm El-Sheikh` · `Ras Gharib` · `Hurghada` · `Safaga` · `Quseir` · `Marsa Alam` · `Ain Sokhna` · `Suez` · `Aswan` · `Luxor` · `Sohag`

---

## Quick Start

### 1. Configure Environment
Copy `.env.example` to `.env` and fill in your SQL Server, Groq API, SMTP, and Telegram Bot credentials.

### 2. Start Infrastructure (Kafka, Airflow, Grafana)
```powershell
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d
```

### 3. Start Backend APIs & Frontend
```powershell
# Terminal 1 — Analysis & Warn Me API (port 8000)
uv run uvicorn analysis.analysis_api:app --host 127.0.0.1 --port 8000

# Terminal 2 — Flood Assistant API (port 8001)
uv run uvicorn genai.chatbot_api:app --host 127.0.0.1 --port 8001

# Terminal 3 — React Frontend (port 5173)
cd frontend; npm run dev
```

### 4. Access Services
| Service | URL |
| :--- | :--- |
| **Flood Shield Dashboard** | `http://localhost:5173` |
| **Airflow Web UI** | `http://localhost:8080` |
| **Grafana Observability** | `http://localhost:3000/d/flood-observability` |

---

## Testing
```powershell
uv run pytest -q
```

---

## License
Distributed under the **MIT License**. See [LICENSE](LICENSE) for details.
