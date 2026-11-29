#!/usr/bin/env bash
set -euo pipefail

GCS_BUCKET_NAME="${GCS_BUCKET_NAME:?Set GCS_BUCKET_NAME}"
LOCAL_OBSIDIAN_VAULT="${1:-./vault}"

mkdir -p "${LOCAL_OBSIDIAN_VAULT}"
echo "==> Syncing gs://${GCS_BUCKET_NAME}/vault/ -> ${LOCAL_OBSIDIAN_VAULT}"
gcloud storage rsync --recursive "gs://${GCS_BUCKET_NAME}/vault/" "${LOCAL_OBSIDIAN_VAULT}"
