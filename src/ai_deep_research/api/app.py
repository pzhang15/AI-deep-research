from __future__ import annotations

import hmac
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from ai_deep_research.api.routes_agent import router as agent_router
from ai_deep_research.api.routes_artifacts import router as artifacts_router
from ai_deep_research.api.routes_hypotheses import router as hypotheses_router
from ai_deep_research.api.routes_lineage import router as lineage_router
from ai_deep_research.api.routes_monitor import router as monitor_router
from ai_deep_research.api.routes_notes import router as notes_router
from ai_deep_research.api.routes_ontology import router as ontology_router
from ai_deep_research.api.routes_ops import router as ops_router
from ai_deep_research.api.routes_papers import router as papers_router
from ai_deep_research.api.routes_pipeline import router as pipeline_router
from ai_deep_research.api.routes_pulse import router as pulse_router
from ai_deep_research.api.routes_radar import router as radar_router
from ai_deep_research.api.routes_settings import router as settings_router
from ai_deep_research.api.routes_system import resolve_active_api_token, router as system_router
from ai_deep_research.config import settings
from ai_deep_research.db import init_db, session_scope
from ai_deep_research.pipeline_config import ensure_background_scheduler
from ai_deep_research.seed import seed_lineage_data

PUBLIC_EXEMPT_PATHS = {"/healthz", "/api/system/ping", "/api/system/busy", "/docs", "/openapi.json", "/llms.txt"}


class BearerTokenAuthMiddleware(BaseHTTPMiddleware):
    """
    Zero-Trust Bearer Token authentication for remote Mac mini over Tailscale.
    Transparently disabled when `PRINCIPIA_API_TOKEN` is unset (e.g. local dev / pytest).
    """

    async def dispatch(self, request: Request, call_next):
        if request.method == "OPTIONS" or request.url.path in PUBLIC_EXEMPT_PATHS:
            return await call_next(request)

        expected = resolve_active_api_token()
        if not expected:
            return await call_next(request)

        auth_header = request.headers.get("authorization", "")
        candidate = ""
        if auth_header.lower().startswith("bearer "):
            candidate = auth_header[7:].strip()
        elif request.headers.get("x-principia-token"):
            candidate = request.headers["x-principia-token"].strip()
        elif request.query_params.get("api_token"):
            candidate = request.query_params["api_token"].strip()

        if not candidate or not hmac.compare_digest(candidate, expected):
            return JSONResponse(
                status_code=401,
                content={
                    "detail": "UNAUTHORIZED_NODE_TOKEN",
                    "message": "Valid PRINCIPIA_API_TOKEN Bearer token required to access Mac mini backend.",
                },
            )
        return await call_next(request)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    from ai_deep_research.data_engine.lakehouse import query_lakehouse_telemetry, refresh_silver_parquet
    from ai_deep_research.data_engine.vector_store import sync_corpus_vectors
    from ai_deep_research.entity_resolution import repair_corrupted_arxiv_and_dates
    from ai_deep_research.graph_evolution import ensure_dynamic_ontology_seeded
    from ai_deep_research.pipeline_config import ensure_production_pipeline_defaults

    init_db()
    with session_scope() as session:
        seed_lineage_data(session)
        repair_stats = repair_corrupted_arxiv_and_dates(session)
        ensure_dynamic_ontology_seeded(session)
        ensure_production_pipeline_defaults(session)
        sync_corpus_vectors(session, allow_cloud_embed=False)
        session.flush()
        if (
            not query_lakehouse_telemetry().get("silver_ready")
            or repair_stats.get("repaired_arxiv_ids", 0) > 0
            or repair_stats.get("repaired_dates", 0) > 0
        ):
            refresh_silver_parquet(session)
    ensure_background_scheduler()
    yield


app = FastAPI(
    title="Principia · AI Research Workbench & Parallel Agent Surface API",
    version="0.9.0",
    description="Always-On Mac mini Research Daemon with Parallel MCP/Markdown Agent Surface, 10-Invariant QA Auditor, and 5-Track Eval Suite",
    lifespan=lifespan,
)

origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
app.add_middleware(BearerTokenAuthMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=r"^(tauri://localhost|https?://tauri\.localhost|https?://localhost(:\d+)?|https?://127\.0\.0\.1(:\d+)?|https?://[A-Za-z0-9._-]+(:\d+)?)$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(system_router)
app.include_router(monitor_router)
app.include_router(pulse_router)
app.include_router(pipeline_router)
app.include_router(settings_router)
app.include_router(papers_router)
app.include_router(ontology_router)
app.include_router(notes_router)
app.include_router(radar_router)
app.include_router(artifacts_router)
app.include_router(lineage_router)
app.include_router(hypotheses_router)
app.include_router(ops_router)
app.include_router(agent_router)


@app.get("/healthz")
def healthz():
    return {"status": "ok", "service": "ai-deep-research-workbench", "version": "0.6.0"}
