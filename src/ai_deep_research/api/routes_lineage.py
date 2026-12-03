from __future__ import annotations

from collections import Counter, deque
from typing import Any

from fastapi import APIRouter, Query
from sqlalchemy import select

from ai_deep_research.api.schemas import serialize_artifact, serialize_edge
from ai_deep_research.briefing import build_dynamic_era_catalog
from ai_deep_research.db import session_scope
from ai_deep_research.graph_evolution import (
    discover_semantic_lineage_edges,
    get_graph_evolution_status,
    run_weekly_graph_evolution,
)
from ai_deep_research.models import DeepReview, LineageEdge, TechArtifact

router = APIRouter(prefix="/api/lineage", tags=["lineage"])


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


def _compute_featured_spines(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Dynamically compute featured causal spines from live graph centrality & AI reviews (zero hardcoded UI list)."""
    if not nodes:
        return []
    node_map = {n["canonical_key"]: n for n in nodes}
    rev_adj: dict[str, list[str]] = {}
    deg: Counter[str] = Counter()
    for e in edges:
        fk, tk = e["from_key"], e["to_key"]
        if fk in node_map and tk in node_map:
            rev_adj.setdefault(tk, []).append(fk)
            deg[fk] += 1
            deg[tk] += 2

    ranked = sorted(
        nodes,
        key=lambda n: (
            1 if n.get("has_review") else 0,
            len(rev_adj.get(n["canonical_key"], [])),
            deg[n["canonical_key"]],
            n.get("published_at") or "",
        ),
        reverse=True,
    )

    seen_pillars: set[str] = set()
    featured: list[dict[str, Any]] = []
    for cand in ranked:
        ck = cand["canonical_key"]
        parents = rev_adj.get(ck, [])
        if not parents and deg[ck] == 0:
            continue
        p_id = cand["primary_pillar"]
        if p_id in seen_pillars and len(featured) < 4:
            continue
        seen_pillars.add(p_id)

        chain_monikers: list[str] = []
        p_nodes = [node_map[pk] for pk in parents[:2] if pk in node_map]
        if p_nodes:
            roots = []
            for pn in p_nodes[:1]:
                gp = rev_adj.get(pn["canonical_key"], [])
                if gp and gp[0] in node_map:
                    roots.append(node_map[gp[0]]["short_moniker"])
            if roots:
                chain_monikers.append(" / ".join(roots))
            chain_monikers.append(" / ".join(pn["short_moniker"] for pn in p_nodes))
        chain_monikers.append(cand["short_moniker"])

        featured.append(
            {
                "key": ck,
                "zh": f"{cand['subtopic']}主线 · {cand['short_moniker']}",
                "en": f"{cand['subtopic_en']} · {cand['short_moniker']}",
                "chain": " → ".join(chain_monikers),
                "pillar": p_id,
            }
        )
        if len(featured) >= 6:
            break

    return featured


@router.get("")
def get_lineage_graph(
    pillar: str | None = Query(default=None),
    cross_pillar_only: bool = Query(default=False),
    relation_filter: str | None = Query(default=None),
    focus_key: str | None = Query(default=None),
):
    with session_scope() as session:
        from ai_deep_research.reviewer import AI_REVIEW_MODES

        # Ensure any newly reviewed/high-SNR papers without edges are dynamically linked
        discover_semantic_lineage_edges(session, max_new_edges=12)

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
            if a.is_seed_lineage or a.id in reviewed_ids or a.canonical_key in edge_keys or a.is_bookmarked:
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

        era_columns = build_dynamic_era_catalog({int(n.get("era_index", 0)) for n in node_map.values()})
        ego = _compute_ego_subgraph(focus_key, visible_map, filtered_edges) if focus_key else None
        featured_spines = _compute_featured_spines(nodes, filtered_edges)

        return {
            "eras": era_columns,
            "nodes": nodes,
            "edges": filtered_edges,
            "ego": ego,
            "featured_spines": featured_spines,
            "evolution": get_graph_evolution_status(session),
        }


@router.post("/evolve")
def evolve_lineage_graph():
    """Trigger AI-reviewed Lineage & Ontology Evolution pass directly from Lineage view."""
    with session_scope() as session:
        log = run_weekly_graph_evolution(session, trigger_source="manual")
    return {"log": log, **get_lineage_graph(pillar=None, cross_pillar_only=False, relation_filter=None, focus_key=None)}
