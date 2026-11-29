# AI-Deep-Research Observatory

Pure-GCP (Vertex AI + Cloud SQL `pgvector` + GCS + Cloud Run) ASI fundamental research intelligence radar, arXiv `.tex` source-level deconstruction reader, interactive lineage DAG, and falsifiable hypothesis lab.

## Quickstart (Zero-Config Local Dev)

```bash
# 1. Install Python pipeline & FastAPI dependencies
uv sync --extra dev

# 2. Initialize SQLite DB (24 foundational ASI seed papers + 14 lineage edges), run bilingual radar, and deep-dive Titans
uv run research init
uv run research radar --max-arxiv 15
uv run research deep-dive 2501.00663

# 3. Start FastAPI backend (:8000)
uv run research serve --port 8000

# 4. Start Next.js Observatory frontend (:3000)
cd web && npm install && npm run dev
```

## Pure-GCP Production Deployment (Cloud Run)

Configure GCP ADC (`gcloud auth application-default login` locally or Service Account Workload Identity on Cloud Run) with zero static third-party keys:

```bash
export GCP_PROJECT_ID="your-gcp-project"
export GCS_BUCKET_NAME="your-research-bucket"
export DATABASE_URL="postgresql+psycopg://user:pass@/research?host=/cloudsql/project:region:instance"

bash deploy/cloud_run_deploy.sh
```
