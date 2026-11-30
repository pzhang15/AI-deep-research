from __future__ import annotations

import json
import re
from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.models import TechArtifact

STATIC_CROSS_LINGUAL_RULES: dict[str, list[str]] = {
    "arxiv:2407.04620": ["ttt", "test-time training", "测试时训练", "测试期训练"],
    "arxiv:2501.00663": ["titans", "神经长期记忆"],
    "arxiv:2412.06464": ["deltanet", "gated deltanet", "delta rule"],
    "arxiv:2312.00752": ["mamba", "选择性状态空间"],
    "arxiv:2502.16982": ["muon", "newton-schulz", "矩阵正交"],
    "arxiv:2409.11321": ["soap", "shampoo"],
    "arxiv:2203.03466": ["mup", "μp", "最大更新参数化"],
    "arxiv:2501.12948": ["deepseek-r1", "grpo", "r1-zero"],
    "arxiv:2503.14476": ["dapo"],
    "arxiv:2502.11089": ["nsa", "native sparse attention", "原生稀疏注意力"],
    "arxiv:2412.06769": ["coconut", "隐空间推理", "潜空间推理"],
    "arxiv:2301.04104": ["dreamerv3", "dreamer"],
    "arxiv:2301.08243": ["i-jepa", "jepa"],
    "arxiv:2306.13812": ["continual backprop", "可塑性丧失", "loss of plasticity"],
    "arxiv:2505.22954": ["darwin gödel", "darwin godel", "达尔文哥德尔"],
}


def _word_match(pattern: str, text_lower: str) -> bool:
    if any("\u4e00" <= ch <= "\u9fff" for ch in pattern):
        return pattern in text_lower
    return bool(re.search(rf"(?<![a-z0-9]){re.escape(pattern)}(?![a-z0-9])", text_lower))


def align_bilingual_mentions(session: Session) -> dict[str, int]:
    """
    Dynamically align Chinese research articles/blogs to ANY canonical paper in the DB
    via arXiv IDs, short monikers, and curated cross-lingual entity terms.
    """
    zh_blogs = session.scalars(
        select(TechArtifact).where(
            TechArtifact.artifact_type == "blog",
            TechArtifact.is_filtered_out.is_(False),
        )
    ).all()

    papers = session.scalars(
        select(TechArtifact).where(TechArtifact.artifact_type == "paper")
    ).all()

    dynamic_rules: list[tuple[TechArtifact, list[str]]] = []
    for p in papers:
        pats = list(STATIC_CROSS_LINGUAL_RULES.get(p.canonical_key, []))
        if p.arxiv_id:
            pats.append(p.arxiv_id.lower())
        moniker = (p.short_moniker or "").strip().lower()
        if len(moniker) >= 4 and "…" not in moniker and moniker not in {"on the", "learning to"}:
            pats.append(moniker)
        if pats:
            dynamic_rules.append((p, pats))

    links_added = 0
    papers_updated: set[str] = set()

    for blog in zh_blogs:
        zh_mentions = json.loads(blog.zh_mentions_json or "[]")
        if not zh_mentions:
            continue
        mention_entry = zh_mentions[0]
        hay = f"{blog.title} {blog.tldr_zh} {blog.summary_text[:500]}".lower()

        for paper, patterns in dynamic_rules:
            if not any(_word_match(pat, hay) for pat in patterns):
                continue

            existing_zh = json.loads(paper.zh_mentions_json or "[]")
            urls = {m.get("url") for m in existing_zh}
            if mention_entry.get("url") in urls:
                continue

            existing_zh.append(mention_entry)
            paper.zh_mentions_json = json.dumps(existing_zh, ensure_ascii=False)
            paper.resonance_score = min(99.0, round(max(paper.resonance_score, 88.0) + 4.0, 1))
            paper.total_score = round(
                paper.paradigm_score * 0.45 + paper.rigor_score * 0.35 + paper.resonance_score * 0.20, 1
            )
            links_added += 1
            papers_updated.add(paper.canonical_key)

    session.flush()
    return {"blogs_scanned": len(zh_blogs), "links_added": links_added, "papers_resonated": len(papers_updated)}
