from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


def _repo_root() -> Path:
    here = Path(__file__).resolve()
    for parent in here.parents:
        if (parent / "pyproject.toml").exists():
            return parent
    return Path.cwd()


class Settings(BaseSettings):
    """Runtime settings for Pure-GCP or zero-config local execution."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    repo_root: Path = _repo_root()

    # Database: SQLite by default locally; Cloud SQL PostgreSQL (pgvector) in GCP
    database_url: str = ""

    # Pure GCP / Vertex AI (ADC / Workload Identity) OR Gemini Developer API Key
    gcp_project_id: str = ""
    gcp_location: str = "us-central1"
    gcs_bucket_name: str = ""
    gemini_api_key: str = ""

    # Vertex AI / Gemini multi-family routing
    vertex_triage_model: str = "gemini-3.6-flash"
    vertex_pass1_model: str = "gemini-3.6-flash"
    vertex_pass2_model: str = "gemini-3.6-flash"
    vertex_pass3_model: str = "gemini-3.6-flash"
    vertex_embedding_model: str = "gemini-embedding-001"
    vertex_enable_context_cache: bool = True

    # API / Server & Mac mini Always-On Node Settings
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000,tauri://localhost,http://tauri.localhost"
    principia_api_token: str = ""
    principia_node_name: str = ""
    principia_git_branch: str = "main"
    principia_auto_ota: bool = False

    # Scholarly Upstream Polite-Pool / API Credentials & Async AI Worker Budgets
    openalex_mailto: str = ""
    semantic_scholar_api_key: str = ""
    github_token: str = ""
    daily_llm_distill_budget: int = 60
    auto_deep_read_top_k: int = 0
    principia_backup_sync_dir: str = ""

    @property
    def data_dir(self) -> Path:
        return self.repo_root / "data"

    @property
    def lake_dir(self) -> Path:
        if self.database_url.startswith("sqlite:///") and ":memory:" not in self.database_url:
            db_path = Path(self.database_url.removeprefix("sqlite:///")).resolve()
            return db_path.parent / "lake"
        return self.data_dir / "lake"

    @property
    def cache_dir(self) -> Path:
        return self.repo_root / "cache"

    @property
    def eprints_dir(self) -> Path:
        return self.cache_dir / "eprints"

    @property
    def vault_dir(self) -> Path:
        if self.database_url.startswith("sqlite:///") and ":memory:" not in self.database_url:
            db_path = Path(self.database_url.removeprefix("sqlite:///")).resolve()
            if db_path.parent != self.data_dir.resolve():
                return db_path.parent / "vault"
        return self.repo_root / "vault"

    @property
    def config_dir(self) -> Path:
        return self.repo_root / "config"

    @property
    def resolved_database_url(self) -> str:
        if self.database_url:
            return self.database_url
        self.data_dir.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{self.data_dir / 'research.db'}"

    @property
    def vertex_enabled(self) -> bool:
        return bool(self.gcp_project_id.strip() or self.gemini_api_key.strip())


settings = Settings()
