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
    max_nodes: int = Query(default=140, ge=25, le=1200),
):
    from collections import Counter, deque
    from sqlalchemy import func

    with session_scope() as session:
        from ai_deep_research.reviewer import AI_REVIEW_MODES

        edge_total = int(session.scalar(select(func.count()).select_from(LineageEdge)) or 0)
        if edge_total < 18:
            discover_semantic_lineage_edges(session, max_new_edges=12)

        reviewed_ids = set(
            session.scalars(
                select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
            ).all()
        )
        edges = session.scalars(select(LineageEdge)).all()
        edge_keys = {e.from_key for e in edges} | {e.to_key for e in edges}

        deg: Counter[str] = Counter()
        fwd_adj: dict[str, list[str]] = {}
        rev_adj: dict[str, list[str]] = {}
        for e in edges:
            deg[e.from_key] += 1
            deg[e.to_key] += 1
            fwd_adj.setdefault(e.from_key, []).append(e.to_key)
            rev_adj.setdefault(e.to_key, []).append(e.from_key)

        cand_stmt = select(TechArtifact).where(
            TechArtifact.is_filtered_out.is_(False),
            (
                TechArtifact.is_seed_lineage.is_(True)
                | TechArtifact.is_bookmarked.is_(True)
                | (TechArtifact.id.in_(reviewed_ids) if reviewed_ids else False)
                | (TechArtifact.canonical_key.in_(edge_keys) if edge_keys else False)
                | ((TechArtifact.canonical_key == focus_key) if focus_key else False)
            ),
        )
        cand_rows = list(session.scalars(cand_stmt).all())
        total_connected_nodes = len(cand_rows)

        # Preserve full causal cone around focus_key whenever specified
        protected_keys: set[str] = set()
        if focus_key:
            protected_keys.add(focus_key)
            q_up = deque([focus_key])
            while q_up:
                cur = q_up.popleft()
                for pk in rev_adj.get(cur, []):
                    if pk not in protected_keys:
                        protected_keys.add(pk)
                        q_up.append(pk)
            q_dn = deque([focus_key])
            while q_dn:
                cur = q_dn.popleft()
                for ck in fwd_adj.get(cur, []):
                    if ck not in protected_keys:
                        protected_keys.add(ck)
                        q_dn.append(ck)

        # If pillar/cross/relation filter is active, evaluate over matching candidates first;
        # otherwise rank backbone candidates up to `max_nodes` before expensive serialization!
        has_edge_scope_filter = bool(
            cross_pillar_only
            or (relation_filter and relation_filter != "all")
            or (pillar and pillar != "all")
        )
        if not has_edge_scope_filter and len(cand_rows) > max_nodes:
            cand_rows.sort(
                key=lambda a: (
                    1 if a.canonical_key in protected_keys else 0,
                    1 if (a.is_seed_lineage or a.id in reviewed_ids or a.is_bookmarked) else 0,
                    1 if deg[a.canonical_key] >= 2 else 0,
                    deg[a.canonical_key],
                    float(a.total_score or 0.0),
                    a.published_at.isoformat() if a.published_at else "",
                ),
                reverse=True,
            )
            cand_rows = cand_rows[:max_nodes]

        raw_by_key = {a.canonical_key: a for a in cand_rows}

        filtered_edges: list[dict[str, Any]] = []
        for e in edges:
            src = raw_by_key.get(e.from_key)
            dst = raw_by_key.get(e.to_key)
            if not src or not dst:
                continue
            is_cross = src.primary_pillar != dst.primary_pillar or e.relation_type == "transfers_to"
            if cross_pillar_only and not is_cross:
                continue
            if relation_filter and relation_filter != "all" and e.relation_type != relation_filter:
                continue
            if pillar and pillar != "all":
                if src.primary_pillar != pillar and dst.primary_pillar != pillar:
                    continue
            filtered_edges.append({**serialize_edge(e), "is_cross_pillar": is_cross})

        if cross_pillar_only or (relation_filter and relation_filter != "all"):
            active_keys = {e["from_key"] for e in filtered_edges} | {e["to_key"] for e in filtered_edges}
            chosen_rows = [a for k, a in raw_by_key.items() if k in active_keys]
        elif pillar and pillar != "all":
            active_keys = {e["from_key"] for e in filtered_edges} | {e["to_key"] for e in filtered_edges}
            chosen_rows = [a for k, a in raw_by_key.items() if a.primary_pillar == pillar or k in active_keys]
        else:
            chosen_rows = list(raw_by_key.values())

        if len(chosen_rows) > max_nodes:
            chosen_rows.sort(
                key=lambda a: (
                    1 if a.canonical_key in protected_keys else 0,
                    1 if (a.is_seed_lineage or a.id in reviewed_ids or a.is_bookmarked) else 0,
                    deg[a.canonical_key],
                    float(a.total_score or 0.0),
                ),
                reverse=True,
            )
            chosen_rows = chosen_rows[:max_nodes]
            chosen_key_set = {a.canonical_key for a in chosen_rows}
            filtered_edges = [
                e for e in filtered_edges if e["from_key"] in chosen_key_set and e["to_key"] in chosen_key_set
            ]

        nodes = [serialize_artifact(a, has_review=(a.id in reviewed_ids)) for a in chosen_rows]
        nodes.sort(key=lambda n: (n.get("published_at") or "", n["canonical_key"]))
        visible_map = {n["canonical_key"]: n for n in nodes}

        era_columns = build_dynamic_era_catalog({int(n.get("era_index", 0)) for n in nodes})
        ego = _compute_ego_subgraph(focus_key, visible_map, filtered_edges) if focus_key else None
        featured_spines = _compute_featured_spines(nodes, filtered_edges)

        return {
            "eras": era_columns,
            "nodes": nodes,
            "edges": filtered_edges,
            "total_connected_nodes": total_connected_nodes,
            "max_nodes": max_nodes,
            "ego": ego,
            "featured_spines": featured_spines,
            "evolution": get_graph_evolution_status(session),
        }


@router.post("/evolve")
def evolve_lineage_graph(max_nodes: int = Query(default=140, ge=25, le=1200)):
    """Trigger AI-reviewed Lineage & Ontology Evolution pass directly from Lineage view."""
    with session_scope() as session:
        log = run_weekly_graph_evolution(session, trigger_source="manual")
    return {
        "log": log,
        **get_lineage_graph(
            pillar=None,
            cross_pillar_only=False,
            relation_filter=None,
            focus_key=None,
            max_nodes=max_nodes,
        ),
    }
