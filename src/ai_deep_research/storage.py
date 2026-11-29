from __future__ import annotations

import logging
from pathlib import Path

from ai_deep_research.config import settings

logger = logging.getLogger(__name__)


class ArtifactStorage:
    """Unified local filesystem + optional Google Cloud Storage (GCS) archive."""

    def __init__(self, bucket_name: str | None = None) -> None:
        self.bucket_name = (bucket_name if bucket_name is not None else settings.gcs_bucket_name).strip()
        self._gcs_client = None

    def _get_bucket(self):
        if not self.bucket_name:
            return None
        if self._gcs_client is None:
            try:
                from google.cloud import storage  # type: ignore

                self._gcs_client = storage.Client(project=settings.gcp_project_id or None)
            except Exception as exc:  # pragma: no cover - optional GCP dependency
                logger.warning("GCS client unavailable, falling back to local storage: %s", exc)
                return None
        return self._gcs_client.bucket(self.bucket_name)

    def eprint_local_path(self, arxiv_id: str) -> Path:
        safe_id = arxiv_id.replace("/", "_")
        settings.eprints_dir.mkdir(parents=True, exist_ok=True)
        return settings.eprints_dir / f"{safe_id}.bin"

    def save_eprint(self, arxiv_id: str, payload: bytes) -> Path:
        local_path = self.eprint_local_path(arxiv_id)
        local_path.write_bytes(payload)
        bucket = self._get_bucket()
        if bucket is not None:
            try:
                blob = bucket.blob(f"eprints/{local_path.name}")
                blob.upload_from_string(payload)
            except Exception as exc:  # pragma: no cover
                logger.warning("Failed to mirror eprint %s to GCS: %s", arxiv_id, exc)
        return local_path

    def load_eprint(self, arxiv_id: str) -> bytes | None:
        local_path = self.eprint_local_path(arxiv_id)
        if local_path.exists():
            return local_path.read_bytes()
        bucket = self._get_bucket()
        if bucket is not None:
            try:
                blob = bucket.blob(f"eprints/{local_path.name}")
                if blob.exists():
                    data = blob.download_as_bytes()
                    local_path.write_bytes(data)
                    return data
            except Exception as exc:  # pragma: no cover
                logger.warning("Failed to fetch eprint %s from GCS: %s", arxiv_id, exc)
        return None

    def save_vault_note(self, relative_name: str, content: str) -> Path:
        settings.vault_dir.mkdir(parents=True, exist_ok=True)
        note_path = settings.vault_dir / relative_name
        note_path.parent.mkdir(parents=True, exist_ok=True)
        note_path.write_text(content, encoding="utf-8")
        bucket = self._get_bucket()
        if bucket is not None:
            try:
                blob = bucket.blob(f"vault/{relative_name}")
                blob.upload_from_string(content.encode("utf-8"), content_type="text/markdown; charset=utf-8")
            except Exception as exc:  # pragma: no cover
                logger.warning("Failed to mirror vault note %s to GCS: %s", relative_name, exc)
        return note_path


storage = ArtifactStorage()
