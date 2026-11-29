from __future__ import annotations

import json
import re
from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.models import TechArtifact

# High-precision cross-lingual entity map for linking Chinese deep-dive blogs (e.g. kexue.fm)
# to canonical English arXiv papers even when the blog post omits an explicit arXiv URL.
CROSS_LINGUAL_ENTITY_RULES: list[tuple[str, list[str]]] = [
    ("arxiv:2407.04620", ["ttt", "test-time training", "测试时训练"]),
    ("arxiv:2501.00663", ["titans", "神经长期记忆"]),
    ("arxiv:2412.06464", ["deltanet", "gated deltanet", "delta rule"]),
    ("arxiv:2312.00752", ["mamba", "选择性状态空间"]),
    ("arxiv:2502.16982", ["muon", "newton-schulz", "矩阵正交"]),
    ("arxiv:2409.11321", ["soap", "shampoo"]),
    ("arxiv:2203.03466", ["mup", "μp", "最大更新参数化"]),
    ("arxiv:2501.12948", ["deepseek-r1", "grpo", "r1-zero"]),
    ("arxiv:2503.14476", ["dapo"]),
    ("arxiv:2502.11089", ["nsa", "native sparse attention", "原生稀疏注意力"]),
    ("arxiv:2412.06769", ["coconut", "隐空间推理"]),
    ("arxiv:2301.04104", ["dreamerv3", "dreamer"]),
    ("arxiv:2301.08243", ["i-jepa", "jepa"]),
    ("arxiv:2306.13812", ["continual backprop", "可塑性丧失", "loss of plasticity"]),
    ("arxiv:2505.22954", ["darwin gödel", "darwin godel", "达尔文哥德尔"]),
]


def _word_match(pattern: str, text_lower: str) -> bool:
    if any("\u4e00" <= ch <= "\u9fff" for ch in pattern):
        return pattern in text_lower
    return bool(re.search(rf"(?<![a-z0-9]){re.escape(pattern)}(?![a-z0-9])", text_lower))


def align_bilingual_mentions(session: Session) -> dict[str, int]:
    """
    Align Chinese research blogs/articles (e.g., kexue.fm) to canonical English arXiv papers
    to surface true EN x ZH bilingual resonance signals.
    """
    zh_blogs = session.scalars(
        select(TechArtifact).where(
            TechArtifact.artifact_type == "blog",
            TechArtifact.is_filtered_out.is_(False),
        )
    ).all()

    papers_by_key = {
        a.canonical_key: a
        for a in session.scalars(
            select(TechArtifact).where(TechArtifact.artifact_type == "paper")
        ).all()
    }

    links_added = 0
    papers_updated: set[str] = set()

    for blog in zh_blogs:
        zh_mentions = json.loads(blog.zh_mentions_json or "[]")
        mention_entry = zh_mentions[0] if zh_mentions else {
            "source": "中文深度推导",
            "url": blog.primary_url,
            "label": blog.title[:32],
        }
        hay = f"{blog.title} {blog.tldr_zh} {blog.summary_text[:400]}".lower()

        for target_key, patterns in CROSS_LINGUAL_ENTITY_RULES:
            paper = papers_by_key.get(target_key)
            if paper is None:
                continue
            if not any(_word_match(p, hay) for p in patterns):
                continue

            existing_zh = json.loads(paper.zh_mentions_json or "[]")
            urls = {m.get("url") for m in existing_zh}
            if mention_entry.get("url") in urls:
                continue

            existing_zh.append(mention_entry)
            paper.zh_mentions_json = json.dumps(existing_zh, ensure_ascii=False)
            # Boost resonance score when EN x ZH bilingual resonance is achieved
            paper.resonance_score = min(99.0, round(max(paper.resonance_score, 88.0) + 4.0, 1))
            paper.total_score = round(
                paper.paradigm_score * 0.45 + paper.rigor_score * 0.35 + paper.resonance_score * 0.20, 1
            )
            links_added += 1
            papers_updated.add(target_key)

    session.flush()
    return {"blogs_scanned": len(zh_blogs), "links_added": links_added, "papers_resonated": len(papers_updated)}
