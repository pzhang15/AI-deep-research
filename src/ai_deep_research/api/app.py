from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from ai_deep_research.api.routes_agent import router as agent_router
from ai_deep_research.api.routes_artifacts import router as artifacts_router
from ai_deep_research.api.routes_hypotheses import router as hypotheses_router
from ai_deep_research.api.routes_lineage import router as lineage_router
from ai_deep_research.api.routes_ops import router as ops_router
from ai_deep_research.api.routes_papers import router as papers_router
from ai_deep_research.api.routes_radar import router as radar_router
from ai_deep_research.config import settings
from ai_deep_research.db import init_db, session_scope
from ai_deep_research.seed import seed_lineage_data


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    with session_scope() as session:
        seed_lineage_data(session)
    yield


app = FastAPI(
    title="AI Deep Research · Autonomous Researcher API",
    version="0.3.0",
    description="Editorial Research Synthesis, Paper Highlights, Temporal Lineage Atlas & Deep Reading Studio API",
    lifespan=lifespan,
)

origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(papers_router)
app.include_router(radar_router)
app.include_router(artifacts_router)
app.include_router(lineage_router)
app.include_router(hypotheses_router)
app.include_router(ops_router)
app.include_router(agent_router)


@app.get("/healthz")
def healthz():
    return {"status": "ok", "service": "ai-deep-research", "version": "0.3.0"}
