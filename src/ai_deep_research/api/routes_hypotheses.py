from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import desc, select

from ai_deep_research.api.schemas import (
    HypothesisCreateRequest,
    HypothesisUpdateRequest,
    serialize_hypothesis,
)
from ai_deep_research.db import session_scope
from ai_deep_research.models import ResearchHypothesis

router = APIRouter(prefix="/api/hypotheses", tags=["hypotheses"])

VALID_STATUSES = {"proposed", "queued", "validated", "falsified"}


@router.get("")
def list_hypotheses(
    pillar_a: str | None = Query(default=None),
    pillar_b: str | None = Query(default=None),
    status: str | None = Query(default=None),
):
    with session_scope() as session:
        stmt = select(ResearchHypothesis).order_by(desc(ResearchHypothesis.created_at))
        if status and status != "all":
            stmt = stmt.where(ResearchHypothesis.status == status)
        rows = session.scalars(stmt).all()

        items = []
        for h in rows:
            item = serialize_hypothesis(h)
            pillars = set(item["bridged_pillars"])
            if pillar_a and pillar_a != "all" and pillar_a not in pillars:
                continue
            if pillar_b and pillar_b != "all" and pillar_b not in pillars:
                continue
            items.append(item)
        return {"items": items, "total": len(items)}


@router.post("", status_code=201)
def create_hypothesis(body: HypothesisCreateRequest):
    if body.status not in VALID_STATUSES:
        raise HTTPException(status_code=400, detail=f"Invalid status: {body.status}")
    with session_scope() as session:
        h = ResearchHypothesis(
            source_canonical_key=body.source_canonical_key,
            title=body.title,
            bridged_pillars_json=json.dumps(body.bridged_pillars, ensure_ascii=False),
            core_claim=body.core_claim,
            toy_experiment_design=body.toy_experiment_design,
            falsification_criterion=body.falsification_criterion,
            status=body.status,
            researcher_notes=body.researcher_notes,
        )
        session.add(h)
        session.flush()
        return serialize_hypothesis(h)


@router.patch("/{hypothesis_id}")
def update_hypothesis(hypothesis_id: int, body: HypothesisUpdateRequest):
    with session_scope() as session:
        h = session.get(ResearchHypothesis, hypothesis_id)
        if h is None:
            raise HTTPException(status_code=404, detail="Hypothesis not found")
        if body.status is not None:
            if body.status not in VALID_STATUSES:
                raise HTTPException(status_code=400, detail=f"Invalid status: {body.status}")
            h.status = body.status
        if body.researcher_notes is not None:
            h.researcher_notes = body.researcher_notes
        session.flush()
        return serialize_hypothesis(h)
