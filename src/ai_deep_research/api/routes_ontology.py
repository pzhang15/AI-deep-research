from __future__ import annotations

from fastapi import APIRouter

from ai_deep_research.db import session_scope
from ai_deep_research.graph_evolution import (
    get_dynamic_ontology_payload,
    run_weekly_graph_evolution,
)

router = APIRouter(prefix="/api/ontology", tags=["ontology"])


@router.get("")
def get_knowledge_ontology():
    """Return the dynamically persisted & AI-evolved Methodology Ontology hydrated with corpus papers."""
    with session_scope() as session:
        return get_dynamic_ontology_payload(session)


@router.post("/evolve")
def evolve_knowledge_ontology():
    """Trigger an on-demand AI-reviewed Graph & Ontology Evolution pass over recent reviews and weekly shifts."""
    with session_scope() as session:
        log = run_weekly_graph_evolution(session, trigger_source="manual")
        payload = get_dynamic_ontology_payload(session)
        return {"log": log, "ontology": payload}
