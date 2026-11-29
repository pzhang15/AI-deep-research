from __future__ import annotations

import json
from pathlib import Path

import yaml
from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.config import settings
from ai_deep_research.models import LineageEdge, TechArtifact


def seed_lineage_data(session: Session, seed_path: Path | None = None) -> tuple[int, int]:
    """Idempotently load foundational ASI seed papers and initial lineage edges."""
    target = seed_path or (settings.config_dir / "seed_lineage.yaml")
    with target.open("r", encoding="utf-8") as fh:
        payload = yaml.safe_load(fh)

    created_artifacts = 0
    for item in payload.get("seeds", []):
        key = item["canonical_key"]
        existing = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == key))
        p_score = float(item.get("paradigm_score", 92.0))
        r_score = float(item.get("rigor_score", 90.0))
        res_score = float(item.get("resonance_score", 92.0))
        total = round(p_score * 0.45 + r_score * 0.35 + res_score * 0.20, 1)

        if existing is None:
            en_mentions = [{"source": "arXiv", "url": item["primary_url"], "label": f"arXiv:{item.get('arxiv_id', '')}"}]
            if item.get("github_repo"):
                en_mentions.append(
                    {
                        "source": "GitHub",
                        "url": f"https://github.com/{item['github_repo']}",
                        "label": item["github_repo"],
                    }
                )
            artifact = TechArtifact(
                canonical_key=key,
                artifact_type="paper",
                title=item["title"],
                authors=item.get("authors", ""),
                primary_url=item["primary_url"],
                arxiv_id=item.get("arxiv_id"),
                github_repo=item.get("github_repo") or None,
                is_seed_lineage=True,
                primary_pillar=item["primary_pillar"],
                secondary_pillars_json=json.dumps(item.get("secondary_pillars", []), ensure_ascii=False),
                shackles_json=json.dumps(item.get("shackles", []), ensure_ascii=False),
                paradigm_score=p_score,
                rigor_score=r_score,
                resonance_score=res_score,
                total_score=total,
                tier="seed",
                is_filtered_out=False,
                summary_text=item.get("summary_text", ""),
                tldr_zh=item.get("tldr_zh", ""),
                en_mentions_json=json.dumps(en_mentions, ensure_ascii=False),
                zh_mentions_json=json.dumps([], ensure_ascii=False),
            )
            session.add(artifact)
            created_artifacts += 1
        else:
            existing.is_seed_lineage = True
            if not existing.tldr_zh and item.get("tldr_zh"):
                existing.tldr_zh = item["tldr_zh"]

    created_edges = 0
    for edge in payload.get("edges", []):
        exists = session.scalar(
            select(LineageEdge).where(
                LineageEdge.from_key == edge["from_key"],
                LineageEdge.to_key == edge["to_key"],
                LineageEdge.relation_type == edge["relation_type"],
            )
        )
        if exists is None:
            session.add(
                LineageEdge(
                    from_key=edge["from_key"],
                    to_key=edge["to_key"],
                    relation_type=edge["relation_type"],
                    delta_summary=edge.get("delta_summary", ""),
                )
            )
            created_edges += 1

    session.flush()
    return created_artifacts, created_edges
