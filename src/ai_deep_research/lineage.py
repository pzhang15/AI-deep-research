from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.briefing import infer_moniker, infer_published_at, resolve_subtopic_entry
from ai_deep_research.models import LineageEdge, TechArtifact


def recall_and_link_lineage(
    session: Session,
    artifact: TechArtifact,
    *,
    tex_text: str = "",
    citations: list[str] | None = None,
) -> list[LineageEdge]:
    """Recall foundational seed & prior papers referenced or conceptually bridged by this artifact."""
    corpus = f"{artifact.title}\n{artifact.summary_text}\n{tex_text[:40000]}\n{' '.join(citations or [])}".lower()
    candidates = session.scalars(
        select(TechArtifact).where(TechArtifact.canonical_key != artifact.canonical_key)
    ).all()

    art_dt = artifact.published_at or infer_published_at(artifact.arxiv_id)
    art_moniker = artifact.short_moniker or infer_moniker(artifact.title)
    sub_entry = resolve_subtopic_entry(artifact.title, artifact.summary_text, artifact.primary_pillar, artifact.subtopic)

    created: list[LineageEdge] = []
    aliases: dict[str, list[str]] = {
        "arxiv:2407.04620": ["test-time training", "ttt-linear", "ttt-mlp", "2407.04620"],
        "arxiv:2501.00663": ["titans", "2501.00663", "neural long-term memory"],
        "arxiv:2412.06464": ["gated deltanet", "deltanet", "2412.06464"],
        "arxiv:2312.00752": ["mamba", "selective state space", "2312.00752"],
        "arxiv:2412.06769": ["coconut", "continuous latent space", "2412.06769"],
        "arxiv:2502.05171": ["recurrent depth", "2502.05171"],
        "arxiv:2412.09871": ["byte latent transformer", "2412.09871"],
        "arxiv:2502.11089": ["native sparse attention", "2502.11089"],
        "arxiv:2502.16982": ["muon", "newton-schulz", "2502.16982"],
        "arxiv:2409.11321": ["soap", "shampoo", "2409.11321"],
        "arxiv:2203.03466": ["maximal update", "tensor programs v", "2203.03466"],
        "arxiv:2501.12948": ["deepseek-r1", "grpo", "2501.12948"],
        "arxiv:2301.04104": ["dreamerv3", "2301.04104"],
        "arxiv:2301.08243": ["i-jepa", "jepa", "2301.08243"],
        "arxiv:2306.13812": ["loss of plasticity", "continual backprop", "2306.13812"],
        "arxiv:2210.14215": ["algorithm distillation", "2210.14215"],
        "arxiv:2505.22954": ["darwin gödel machine", "darwin godel machine", "2505.22954"],
        "arxiv:2312.02096": ["funsearch", "2312.02096"],
        "arxiv:1911.01547": ["arc-agi", "measure of intelligence", "1911.01547"],
    }

    for cand in candidates:
        keys = aliases.get(cand.canonical_key, [])
        if cand.arxiv_id:
            keys = [*keys, cand.arxiv_id.lower()]
        if not any(k in corpus for k in keys):
            continue

        cand_dt = cand.published_at or infer_published_at(cand.arxiv_id)
        if art_dt and cand_dt and cand_dt > art_dt:
            continue

        cand_moniker = cand.short_moniker or infer_moniker(cand.title)
        rel = "extends" if cand.primary_pillar == artifact.primary_pillar else "transfers_to"
        exists = session.scalar(
            select(LineageEdge).where(
                LineageEdge.from_key == cand.canonical_key,
                LineageEdge.to_key == artifact.canonical_key,
                LineageEdge.relation_type == rel,
            )
        )
        if exists is not None:
            continue

        edge = LineageEdge(
            from_key=cand.canonical_key,
            to_key=artifact.canonical_key,
            relation_type=rel,
            mechanism_delta_short=f"承接 {cand_moniker} 拓展{sub_entry['zh']}"[:32],
            mechanism_delta_short_en=f"Extends {cand_moniker} in {sub_entry['en']}"[:40],
            delta_summary=f"{art_moniker} 承接 {cand_moniker} 的问题设定，在「{sub_entry['zh']}」方向进一步深化机制设计与实验验证。",
            delta_summary_en=f"{art_moniker} builds upon {cand_moniker} with new mechanism and empirical advances in {sub_entry['en']}.",
        )
        session.add(edge)
        created.append(edge)
        if len(created) >= 6:
            break

    session.flush()
    if len(created) < 3:
        from ai_deep_research.graph_evolution import discover_semantic_lineage_edges

        sem_edges = discover_semantic_lineage_edges(
            session,
            focus_keys={artifact.canonical_key},
            max_new_edges=max(1, 3 - len(created)),
        )
        created.extend(sem_edges)
    return created

