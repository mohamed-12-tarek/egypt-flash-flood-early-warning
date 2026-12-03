# Flood Shield — Data Observability & Quality (Grafana)

## 1. Starting Grafana
Run Grafana alongside the main project stack using the override file:

```powershell
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d grafana
```

## 2. Accessing the Dashboard
- **URL:** `http://localhost:3000`
- **Dashboard:** **Flood Shield** → **Flood Shield - Data Observability & Quality**
- **Credentials:** Configured via `.env` (`GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD`, defaulting to `admin` / `admin` if unset).

## 3. Provisioned Components
- **Datasources:**
  - `FloodProjectDB` (`mssql` via `host.docker.internal`)
  - `AirflowMetadataDB` (`postgres` via `airflow-db:5432`)
- **Alert Rules:**
  - `Stale Live Data (> 2 hours)`
  - `High Null Rate in Weather Features (> 5%)`
