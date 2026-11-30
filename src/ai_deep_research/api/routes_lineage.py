from __future__ import annotations

from collections import deque
from typing import Any

from fastapi import APIRouter, Query
from sqlalchemy import select

from ai_deep_research.api.schemas import serialize_artifact, serialize_edge
from ai_deep_research.db import session_scope
from ai_deep_research.models import DeepReview, LineageEdge, TechArtifact

router = APIRouter(prefix="/api/lineage", tags=["lineage"])

ERA_COLUMNS = [
    {"index": 0, "short": "≤2022", "label": "2019–2022 · 理论奠基", "label_en": "2019–2022 · Foundations"},
    {"index": 1, "short": "2023", "label": "2023 · 状态空间与世界模型", "label_en": "2023 · State Spaces & Worlds"},
    {"index": 2, "short": "2024 H1", "label": "2024 H1 · 交互环境演进", "label_en": "2024 H1 · Interactive Worlds"},
    {"index": 3, "short": "2024 H2", "label": "2024 H2 · 测试期记忆与潜空间", "label_en": "2024 H2 · Test-Time & Latent"},
    {"index": 4, "short": "2025 Q1", "label": "2025 Q1 · 神经记忆与可验证 RL", "label_en": "2025 Q1 · Neural Memory & RL"},
    {"index": 5, "short": "2025 Q2+", "label": "2025 Q2+ · 开放式自演化", "label_en": "2025 Q2+ · Self-Evolution"},
]


def _compute_ego_subgraph(
    focus_key: str,
    node_map: dict[str, dict[str, Any]],
    edges: list[dict[str, Any]],
) -> dict[str, Any]:
    if focus_key not in node_map:
        return {"ancestor_keys": [], "descendant_keys": [], "active_edge_ids": [], "spine": []}

    rev_adj: dict[str, list[dict[str, Any]]] = {}
    fwd_adj: dict[str, list[dict[str, Any]]] = {}
    for e in edges:
        fwd_adj.setdefault(e["from_key"], []).append(e)
        rev_adj.setdefault(e["to_key"], []).append(e)

    ancestors: set[str] = set()
    descendants: set[str] = set()
    active_edge_ids: set[int] = set()

    q_up: deque[str] = deque([focus_key])
    while q_up:
        curr = q_up.popleft()
        for e in rev_adj.get(curr, []):
            active_edge_ids.add(e["id"])
            src = e["from_key"]
            if src not in ancestors and src != focus_key:
                ancestors.add(src)
                q_up.append(src)

    q_dn: deque[str] = deque([focus_key])
    while q_dn:
        curr = q_dn.popleft()
        for e in fwd_adj.get(curr, []):
            active_edge_ids.add(e["id"])
            dst = e["to_key"]
            if dst not in descendants and dst != focus_key:
                descendants.add(dst)
                q_dn.append(dst)

    relevant_keys = ancestors | {focus_key} | descendants
    ordered_nodes = sorted(
        (node_map[k] for k in relevant_keys if k in node_map),
        key=lambda n: (n.get("published_at") or "", n["canonical_key"]),
    )

    spine: list[dict[str, Any]] = []
    for n in ordered_nodes:
        k = n["canonical_key"]
        role = "focus" if k == focus_key else ("ancestor" if k in ancestors else "descendant")
        incoming = [
            e for e in rev_adj.get(k, []) if e["id"] in active_edge_ids and e["from_key"] in relevant_keys
        ]
        spine.append(
            {
                "role": role,
                "node": n,
                "incoming_deltas": incoming,
            }
        )

    return {
        "focus_key": focus_key,
        "ancestor_keys": list(ancestors),
        "descendant_keys": list(descendants),
        "active_edge_ids": list(active_edge_ids),
        "spine": spine,
    }


@router.get("")
def get_lineage_graph(
    pillar: str | None = Query(default=None),
    cross_pillar_only: bool = Query(default=False),
    relation_filter: str | None = Query(default=None),
    focus_key: str | None = Query(default=None),
):
    with session_scope() as session:
        from ai_deep_research.reviewer import AI_REVIEW_MODES

        reviewed_ids = set(
            session.scalars(
                select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
            ).all()
        )
        artifacts = session.scalars(
            select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))
        ).all()
        edges = session.scalars(select(LineageEdge)).all()

        edge_keys = {e.from_key for e in edges} | {e.to_key for e in edges}
        node_map: dict[str, dict[str, Any]] = {}
        for a in artifacts:
            if a.is_seed_lineage or a.id in reviewed_ids or a.canonical_key in edge_keys:
                node_map[a.canonical_key] = serialize_artifact(a, has_review=(a.id in reviewed_ids))

        filtered_edges: list[dict[str, Any]] = []
        for e in edges:
            src = node_map.get(e.from_key)
            dst = node_map.get(e.to_key)
            if not src or not dst:
                continue
            is_cross = src["primary_pillar"] != dst["primary_pillar"] or e.relation_type == "transfers_to"
            if cross_pillar_only and not is_cross:
                continue
            if relation_filter and relation_filter != "all" and e.relation_type != relation_filter:
                continue
            if pillar and pillar != "all":
                if src["primary_pillar"] != pillar and dst["primary_pillar"] != pillar:
                    continue
            filtered_edges.append({**serialize_edge(e), "is_cross_pillar": is_cross})

        if cross_pillar_only or (relation_filter and relation_filter != "all"):
            active_keys = {e["from_key"] for e in filtered_edges} | {e["to_key"] for e in filtered_edges}
            nodes = [n for k, n in node_map.items() if k in active_keys]
        elif pillar and pillar != "all":
            active_keys = {e["from_key"] for e in filtered_edges} | {e["to_key"] for e in filtered_edges}
            nodes = [n for k, n in node_map.items() if n["primary_pillar"] == pillar or k in active_keys]
        else:
            nodes = list(node_map.values())

        nodes.sort(key=lambda n: (n.get("published_at") or "", n["canonical_key"]))
        visible_map = {n["canonical_key"]: n for n in nodes}

        ego = _compute_ego_subgraph(focus_key, visible_map, filtered_edges) if focus_key else None

        return {
            "eras": ERA_COLUMNS,
            "nodes": nodes,
            "edges": filtered_edges,
            "ego": ego,
        }
