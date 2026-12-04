![Flood Shield — Egypt Flash Flood Early Warning System](docs/assets/cover.jpg)

<div align="center">

# Flood Shield

**Egypt Flash Flood Early Warning System**

An end-to-end data engineering, machine learning and alerting platform that monitors flash-flood risk hourly across 15 Egyptian regions.

![Python](https://img.shields.io/badge/Python-3.11-3776AB?logo=python&logoColor=white)
![Kafka](https://img.shields.io/badge/Apache%20Kafka-4.1-231F20?logo=apachekafka&logoColor=white)
![Spark](https://img.shields.io/badge/PySpark-3.5-E25A1C?logo=apachespark&logoColor=white)
![Airflow](https://img.shields.io/badge/Airflow-2.10-017CEE?logo=apacheairflow&logoColor=white)
![SQL Server](https://img.shields.io/badge/SQL%20Server-Medallion-CC2927)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![License](https://img.shields.io/badge/License-MIT-green)

[Overview](#overview) · [Architecture](#architecture) · [Getting Started](#getting-started) · [API](#api-reference) · [Documentation](#documentation)

</div>

> [!IMPORTANT]
> Flood Shield is a graduation project (DEPI). Its output is advisory and is **not an official warning**. For official alerts, refer to the Egyptian Meteorological Authority and Civil Protection.

---

## Overview

Flash floods in Sinai, the Red Sea coast and Upper Egypt develop quickly in desert wadis and mountainous terrain. Flood Shield turns hourly weather and terrain data into a risk score for each region, forecasts the next hour, and notifies subscribers when danger is predicted.

| Capability | Description |
| :--- | :--- |
| **Data pipeline** | 5 years of hourly history plus live readings streamed through Kafka and processed with PySpark |
| **Risk scoring** | Explainable rule-based score (0–100) with four levels |
| **Forecasting** | XGBoost models for next-hour rainfall, risk score and risk level |
| **Dashboard** | Bilingual (Arabic / English) React app with light and dark themes |
| **AI assistant** | LangChain agent with read-only SQL tools and Chroma document retrieval |
| **Alerts** | "Warn Me" subscriptions delivered by email and Telegram |
| **Observability** | Provisioned Grafana dashboards and alert rules |

## Architecture

![System architecture](docs/assets/architecture.jpg)

### Data layers (Medallion on SQL Server)

| Layer | Tables | Contents |
| :--- | :--- | :--- |
| **Bronze** | `bronze.historical_weather`, `bronze.live_weather` | Raw readings as received |
| **Silver** | `silver.fact_weather_features` | Cleaned, deduplicated, terrain-enriched data with rolling rainfall and lag features |
| **Gold** | `gold.dim_location`, `gold.fact_hourly_risk`, `gold.predictions`, `gold.alert_subscribers` | Serving tables for the APIs, models and alerts |

### Airflow DAGs

| DAG | Schedule | Flow |
| :--- | :--- | :--- |
| `historical_bootstrap` | Once | Database setup → terrain data → 5-year backfill → Spark full load |
| `hourly_ingestion` | Hourly | Kafka producer → consumer → Spark incremental load → Gold risk scoring |
| `ml_inference` | On Gold risk update (Dataset) | Next-hour prediction → Warn Me dispatch |
| `ml_retraining` | Every 14 days | Train candidates → evaluate → promote if quality gates pass |

## Risk Model

```text
risk_score = 100 × (0.60 × rainfall_hazard + 0.25 × antecedent_wetness + 0.15 × terrain)
```

| Level | Condition |
| :--- | :--- |
| **Safe** | 24h rainfall below 1 mm, or score below P80 |
| **Watch** | P80 ≤ score < P95 |
| **Danger** | P95 ≤ score < P99 |
| **Severe Danger** | score ≥ P99 |

Percentiles are computed from historical rainy hours (24h rainfall ≥ 1 mm). Full formulas are in [`docs/risk_scoring.md`](docs/risk_scoring.md).

**Machine learning safeguards:** chronological purged train/test split, leakage audit on model artifacts, and comparison against naive baselines before promotion.

## Monitored Regions

| Area | Regions |
| :--- | :--- |
| **Sinai** | St. Catherine, Dahab, Nuweiba, Taba, Sharm El-Sheikh |
| **Red Sea coast** | Ras Gharib, Hurghada, Safaga, Quseir, Marsa Alam |
| **Gulf of Suez** | Ain Sokhna, Suez |
| **Upper Egypt** | Aswan, Luxor, Sohag |

## Tech Stack

| Area | Technology |
| :--- | :--- |
| Data sources | Open-Meteo (Archive and Forecast APIs), Open-Elevation |
| Streaming | Apache Kafka 4.1 |
| Processing | PySpark 3.5 |
| Storage | Microsoft SQL Server |
| Orchestration | Apache Airflow 2.10 |
| Machine learning | XGBoost, scikit-learn |
| Generative AI | LangChain, Chroma, Groq |
| Backend | FastAPI |
| Frontend | React 19, Vite |
| Observability | Grafana 11.4 |
| Tooling | Docker Compose, uv, pytest |

## Getting Started

### Prerequisites

- Docker and Docker Compose
- Microsoft SQL Server on the host, with SQL authentication and TCP/IP (port `1433`) enabled
- [ODBC Driver 18 for SQL Server](https://learn.microsoft.com/sql/connect/odbc/download-odbc-driver-for-sql-server)
- [uv](https://docs.astral.sh/uv/) (manages Python 3.11)
- Node.js 20.19+ or 22.12+
- Optional: a Groq API key (assistant), SMTP credentials and a Telegram bot token (alerts)

### 1. Clone and configure

```powershell
git clone https://github.com/mohamed-12-tarek/egypt-flash-flood-early-warning.git
cd egypt-flash-flood-early-warning
Copy-Item .env.example .env
```

Edit `.env` with your own values:

| Variable | Purpose |
| :--- | :--- |
| `SQLSERVER_HOST`, `SQLSERVER_PORT`, `SQLSERVER_DATABASE` | SQL Server connection (keep the database name `FloodProjectDB`) |
| `SQLSERVER_USER`, `SQLSERVER_PASSWORD`, `SQLSERVER_DRIVER` | SQL authentication and ODBC driver |
| `KAFKA_BOOTSTRAP_SERVERS`, `KAFKA_TOPIC` | Kafka settings. Use `localhost:19092` for scripts run on the host; Airflow overrides this internally |
| `GROQ_API_KEY`, `GROQ_MODEL_NAME` | AI assistant (default model: `llama-3.3-70b-versatile`) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Email alerts |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` | Telegram alerts |
| `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD` | Grafana login (default `admin` / `admin`) |

### 2. Start the infrastructure

```powershell
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d --build

# Install the Python environment used by the Airflow tasks
docker compose exec airflow bash -c "cd /opt/airflow/project && UV_PROJECT_ENVIRONMENT=/opt/uv-venv/env uv sync"

# Create the Grafana metadata database (first run only)
docker compose exec airflow-db psql -U airflow -c "CREATE DATABASE grafana;"
docker compose -f docker-compose.yml -f docker-compose.observability.yml restart grafana
```

> [!NOTE]
> Run the `uv sync` command again if the Airflow container is recreated.

### 3. Load data and train the models

Airflow generates the `admin` password on first start:

```powershell
docker compose exec airflow cat /opt/airflow/standalone_admin_password.txt
```

In the Airflow UI (`http://localhost:8080`):

1. Run `historical_bootstrap` and wait for it to succeed. If it started before the environment was installed, clear the run or trigger it again.
2. Run `ml_retraining` once to produce the first production models.
3. `hourly_ingestion` and `ml_inference` then run automatically.

### 4. Start the APIs and dashboard

```powershell
uv sync
uv run python -m genai.vector_store_setup   # index the assistant's documents

# Terminal 1: Analysis and Warn Me API
uv run uvicorn analysis.analysis_api:app --host 127.0.0.1 --port 8000

# Terminal 2: Flood Assistant API
uv run uvicorn genai.chatbot_api:app --host 127.0.0.1 --port 8001

# Terminal 3: Dashboard
cd frontend
npm install
npm run dev
```

### Service URLs

| Service | URL |
| :--- | :--- |
| Dashboard | `http://localhost:5173` |
| Analysis API docs | `http://localhost:8000/docs` |
| Assistant API docs | `http://localhost:8001/docs` |
| Airflow | `http://localhost:8080` |
| Grafana | `http://localhost:3000/d/flood-observability` |

## API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/analysis/current-status` | Latest risk for every region |
| `GET` | `/analysis/history/{city}` | Recent history for a region |
| `GET` | `/analysis/kpis` | Summary indicators |
| `GET` | `/analysis/charts/*` | Trends, storm replay, risk drivers, model performance and more |
| `POST` | `/analysis/warn-me/subscribe` | Subscribe to alerts |
| `POST` | `/chatbot/ask` | Ask the assistant (Arabic or English) |
| `GET` | `/chatbot/alert/{city}?lang=ar\|en` | Ready-to-display alert text |
| `GET` | `/chatbot/health` | Health check |

## AI Assistant Guardrails

- The model never writes SQL; it calls fixed, read-only query tools.
- Numbers in each answer are checked against tool results (a heuristic check).
- Data timestamp, sources and the advisory disclaimer are appended by code.
- LLM-written alerts are validated, with a fixed template as fallback.

Details: [`docs/genai_agent.md`](docs/genai_agent.md).

## Testing

```powershell
uv run pytest -q                              # unit and API tests
uv run python -m genai.smoke_check            # health check against a live warehouse
uv run python -m genai.eval_questions         # 20-question evaluation (needs a Groq key)
```

## Project Structure

```text
├── analysis/        # Analytics API, SQL queries and KPI logic
├── docs/            # Architecture, data contract, risk scoring, GenAI
├── frontend/        # React + Vite dashboard
├── genai/           # LangChain agent, RAG knowledge base, chatbot API
├── ingestion/       # Historical, static and live (Kafka) ingestion
├── ml/              # Training, promotion and inference jobs
├── notifications/   # Warn Me email and Telegram service
├── observability/   # Grafana dashboards, data sources and alerts
├── orchestration/   # Airflow DAGs
├── spark/           # Bronze → Silver → Gold jobs
├── warehouse/       # SQL Server schema and connection helpers
├── config.py        # Regions and shared settings
└── docker-compose*.yml
```

## Limitations

- Risk levels are relative to historical percentiles and are not yet calibrated against documented flood events.
- Thresholds are shared across all regions.
- Percentile thresholds use the full historical window, so the ML labels include some look-ahead.
- The assistant's wadi descriptions and past flood reports still need sourced content.
- The setup targets local development; APIs and default credentials need hardening before any public deployment.

## Documentation

| Document | Topic |
| :--- | :--- |
| [Architecture](docs/architecture.md) | System design and pipelines (Arabic) |
| [Data Contract](docs/data_contract.md) | Tables, columns and message formats (Arabic) |
| [Risk Scoring](docs/risk_scoring.md) | Formulas and thresholds (Arabic) |
| [GenAI Agent](docs/genai_agent.md) | Assistant design and evaluation (Arabic) |
| [Observability](observability/README.md) | Grafana setup |

## Team

Developed by **Team MindMatrics** as a DEPI Graduation Project.

## License

Released under the [MIT License](LICENSE).
