from __future__ import annotations

from fastapi import APIRouter, Query
from sqlalchemy import select

from ai_deep_research.api.schemas import serialize_artifact, serialize_edge
from ai_deep_research.db import session_scope
from ai_deep_research.models import DeepReview, LineageEdge, TechArtifact

router = APIRouter(prefix="/api/lineage", tags=["lineage"])


@router.get("")
def get_lineage_graph(
    pillar: str | None = Query(default=None),
    cross_pillar_only: bool = Query(default=False),
):
    with session_scope() as session:
        reviewed_ids = set(session.scalars(select(DeepReview.artifact_id)).all())
        artifacts = session.scalars(
            select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))
        ).all()
        edges = session.scalars(select(LineageEdge)).all()

        # Include all seed lineage nodes, reviewed nodes, and any node connected by an edge
        edge_keys = {e.from_key for e in edges} | {e.to_key for e in edges}
        node_map: dict[str, dict] = {}
        for a in artifacts:
            if a.is_seed_lineage or a.id in reviewed_ids or a.canonical_key in edge_keys:
                node_map[a.canonical_key] = serialize_artifact(a, has_review=(a.id in reviewed_ids))

        filtered_edges = []
        for e in edges:
            src = node_map.get(e.from_key)
            dst = node_map.get(e.to_key)
            if not src or not dst:
                continue
            is_cross = src["primary_pillar"] != dst["primary_pillar"] or e.relation_type == "transfers_to"
            if cross_pillar_only and not is_cross:
                continue
            if pillar and pillar != "all":
                if src["primary_pillar"] != pillar and dst["primary_pillar"] != pillar:
                    continue
            filtered_edges.append({**serialize_edge(e), "is_cross_pillar": is_cross})

        if cross_pillar_only:
            active_keys = {e["from_key"] for e in filtered_edges} | {e["to_key"] for e in filtered_edges}
            nodes = [n for k, n in node_map.items() if k in active_keys]
        elif pillar and pillar != "all":
            active_keys = {e["from_key"] for e in filtered_edges} | {e["to_key"] for e in filtered_edges}
            nodes = [n for k, n in node_map.items() if n["primary_pillar"] == pillar or k in active_keys]
        else:
            nodes = list(node_map.values())

        return {"nodes": nodes, "edges": filtered_edges}
