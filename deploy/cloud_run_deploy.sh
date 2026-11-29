#!/usr/bin/env bash
set -euo pipefail

# Pure-GCP One-Click Deployment Script (Cloud Run Service + Cloud Run Job)
# Prerequisites: gcloud auth login && gcloud config set project <GCP_PROJECT_ID>

GCP_PROJECT_ID="${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
GCP_REGION="${GCP_REGION:-us-central1}"
SERVICE_NAME="${SERVICE_NAME:-ai-deep-research-observatory}"
JOB_NAME="${JOB_NAME:-ai-deep-research-daily-radar}"
GCS_BUCKET_NAME="${GCS_BUCKET_NAME:-}"
DATABASE_URL="${DATABASE_URL:-}"
SERVICE_ACCOUNT="${SERVICE_ACCOUNT:-}"

IMAGE="gcr.io/${GCP_PROJECT_ID}/${SERVICE_NAME}:latest"

echo "==> 1/3 Building container image with Cloud Build: ${IMAGE}"
gcloud builds submit --tag "${IMAGE}" --project "${GCP_PROJECT_ID}"

ENV_VARS="GCP_PROJECT_ID=${GCP_PROJECT_ID},GCP_LOCATION=${GCP_REGION}"
[[ -n "${GCS_BUCKET_NAME}" ]] && ENV_VARS="${ENV_VARS},GCS_BUCKET_NAME=${GCS_BUCKET_NAME}"
[[ -n "${DATABASE_URL}" ]] && ENV_VARS="${ENV_VARS},DATABASE_URL=${DATABASE_URL}"

SA_FLAG=()
[[ -n "${SERVICE_ACCOUNT}" ]] && SA_FLAG=(--service-account "${SERVICE_ACCOUNT}")

echo "==> 2/3 Deploying Cloud Run Observatory Web Service: ${SERVICE_NAME}"
gcloud run deploy "${SERVICE_NAME}" \
  --image "${IMAGE}" \
  --region "${GCP_REGION}" \
  --project "${GCP_PROJECT_ID}" \
  --platform managed \
  --memory 2Gi \
  --cpu 2 \
  --min-instances 0 \
  --max-instances 5 \
  --set-env-vars "${ENV_VARS}" \
  "${SA_FLAG[@]}"

echo "==> 3/3 Deploying Cloud Run Job for Daily Radar: ${JOB_NAME}"
gcloud run jobs deploy "${JOB_NAME}" \
  --image "${IMAGE}" \
  --region "${GCP_REGION}" \
  --project "${GCP_PROJECT_ID}" \
  --args "research,radar,--max-arxiv,30" \
  --memory 2Gi \
  --cpu 2 \
  --set-env-vars "${ENV_VARS}" \
  "${SA_FLAG[@]}"

echo "Done! Tip: Protect the Cloud Run service with GCP Identity-Aware Proxy (IAP) for zero-trust access."
