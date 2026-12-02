from __future__ import annotations

import json
import re
from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.entity_resolution import (
    AMBIGUOUS_SHORT_MONIKERS,
    canonicalize_arxiv_id,
    normalize_github_repo,
)
from ai_deep_research.models import TechArtifact

STATIC_CROSS_LINGUAL_RULES: dict[str, list[str]] = {
    "arxiv:2407.04620": ["ttt", "test-time training", "测试时训练", "测试期训练"],
    "arxiv:2501.00663": ["titans", "神经长期记忆", "learning to memorize at test time"],
    "arxiv:2412.06464": ["deltanet", "gated deltanet", "delta rule"],
    "arxiv:2312.00752": ["mamba", "selective state space", "选择性状态空间"],
    "arxiv:2502.16982": ["muon", "newton-schulz", "矩阵正交"],
    "arxiv:2409.11321": ["soap", "shampoo"],
    "arxiv:2203.03466": ["mup", "μp", "maximal update", "最大更新参数化"],
    "arxiv:2501.12948": ["deepseek-r1", "grpo", "r1-zero"],
    "arxiv:2503.14476": ["dapo", "clip-higher"],
    "arxiv:2502.11089": ["native sparse attention", "原生稀疏注意力"],
    "arxiv:2412.06769": ["coconut", "continuous thought", "隐空间推理", "潜空间推理"],
    "arxiv:2301.04104": ["dreamerv3"],
    "arxiv:2301.08243": ["i-jepa", "jepa"],
    "arxiv:2306.13812": ["continual backprop", "可塑性丧失", "loss of plasticity"],
    "arxiv:2505.22954": ["darwin gödel", "darwin godel", "达尔文哥德尔"],
}

WORD_TOKEN_RE = re.compile(r"[a-z0-9μ][a-z0-9μ_-]{2,}")
ARXIV_ANY_RE = re.compile(r"\b(\d{4}\.\d{4,5})(?:v\d+)?\b")


POLYSEMOUS_MONIKERS_REQUIRING_CONTEXT = {
    "spectra", "spectrum", "lethe", "titans", "titan", "genie", "prism",
    "atlas", "spark", "pulse", "focus", "trace", "orbit", "nexus", "omega",
    "alpha", "delta", "sigma", "vista", "forge", "arena", "pilot", "scout",
    "bridge", "scale", "principia", "fork", "ambit", "worldcast",
}


def align_bilingual_mentions(session: Session) -> dict[str, int]:
    """
    O(N) Inverted-Index Cross-Source & Cross-Lingual Mention Resolver.
    Links both Chinese (ZH) and English (EN) commentary blogs and code repos onto
    canonical paper entities without O(B * P) regex scanning!
    """
    from ai_deep_research.entity_resolution import informative_title_tokens

    commentaries = session.scalars(
        select(TechArtifact).where(
            TechArtifact.artifact_type.in_(("blog", "repo")),
            TechArtifact.is_filtered_out.is_(False),
        )
    ).all()

    papers = session.scalars(
        select(TechArtifact).where(TechArtifact.artifact_type == "paper")
    ).all()

    if not commentaries or not papers:
        return {"blogs_scanned": len(commentaries), "links_added": 0, "papers_resonated": 0}

    # 1. Build O(1) Inverted Indexes over all canonical papers
    by_arxiv: dict[str, TechArtifact] = {}
    by_gh: dict[str, TechArtifact] = {}
    paper_info_tokens: dict[str, set[str]] = {}
    single_token_index: dict[str, list[tuple[TechArtifact, bool]]] = defaultdict(list)
    phrase_rules: list[tuple[str, TechArtifact]] = []

    for p in papers:
        paper_info_tokens[p.canonical_key] = informative_title_tokens(p.title)
        if p.arxiv_id:
            aid = canonicalize_arxiv_id(p.arxiv_id)
            if aid:
                by_arxiv[aid] = p
        gh = normalize_github_repo(p.github_repo)
        if gh:
            by_gh[gh.lower()] = p

        # Distinctive single-word moniker index (with context guard for polysemous English words)
        moniker = (p.short_moniker or "").strip().lower()
        if (
            len(moniker) >= 5
            and " " not in moniker
            and "…" not in moniker
            and moniker not in AMBIGUOUS_SHORT_MONIKERS
        ):
            needs_ctx = moniker in POLYSEMOUS_MONIKERS_REQUIRING_CONTEXT
            single_token_index[moniker].append((p, needs_ctx))

        # Full distinctive title / subtitle phrase (>= 24 chars) for blogs citing full paper titles
        clean_title = p.title.strip().lower()
        if len(clean_title) >= 24:
            phrase_rules.append((clean_title, p))

        for pat in STATIC_CROSS_LINGUAL_RULES.get(p.canonical_key, []):
            pl = pat.lower()
            if " " not in pl and not any("\u4e00" <= ch <= "\u9fff" for ch in pl) and len(pl) >= 3:
                needs_ctx = pl in POLYSEMOUS_MONIKERS_REQUIRING_CONTEXT
                single_token_index[pl].append((p, needs_ctx))
            else:
                phrase_rules.append((pl, p))

    links_added = 0
    papers_updated: set[str] = set()

    # 2. Resolve each commentary item in O(tokens + phrases) using ONLY authentic source text (never synthetic tldr_zh!)
    for item in commentaries:
        zh_m = json.loads(item.zh_mentions_json or "[]")
        en_m = json.loads(item.en_mentions_json or "[]")
        is_zh = bool(zh_m)
        mention_entry = zh_m[0] if is_zh else (en_m[0] if en_m else None)
        if not mention_entry or not mention_entry.get("url"):
            continue

        hay = f"{item.title} {item.summary_text[:800]}".lower()
        item_toks = informative_title_tokens(hay)
        matched_papers: dict[str, TechArtifact] = {}

        # 2a. Exact arXiv ID references inside commentary text
        for aid in ARXIV_ANY_RE.findall(hay):
            if aid in by_arxiv:
                matched_papers[by_arxiv[aid].canonical_key] = by_arxiv[aid]

        # 2b. Exact GitHub repo match
        gh = normalize_github_repo(item.github_repo)
        if gh and gh.lower() in by_gh:
            target_p = by_gh[gh.lower()]
            matched_papers[target_p.canonical_key] = target_p

        # 2c. O(1) Token Hash Lookup (enforcing domain-token overlap on polysemous English words)
        for tok in set(WORD_TOKEN_RE.findall(hay)):
            for p, needs_ctx in single_token_index.get(tok, ()):
                if needs_ctx:
                    p_toks = paper_info_tokens.get(p.canonical_key, set()) - {tok}
                    if len(p_toks & item_toks) < 1:
                        continue
                matched_papers[p.canonical_key] = p

        # 2d. Curated multi-word / CJK / full-title phrases
        for phrase, p in phrase_rules:
            if phrase in hay:
                matched_papers[p.canonical_key] = p

        for p in matched_papers.values():
            if is_zh:
                cur_list = json.loads(p.zh_mentions_json or "[]")
                urls = {m.get("url") for m in cur_list}
                if mention_entry["url"] in urls:
                    continue
                cur_list.append(mention_entry)
                p.zh_mentions_json = json.dumps(cur_list, ensure_ascii=False)
                p.resonance_score = min(99.0, round(max(p.resonance_score, 88.0) + 4.0, 1))
            else:
                cur_list = json.loads(p.en_mentions_json or "[]")
                urls = {m.get("url") for m in cur_list}
                if mention_entry["url"] in urls:
                    continue
                cur_list.append(mention_entry)
                p.en_mentions_json = json.dumps(cur_list, ensure_ascii=False)
                if not p.github_repo and gh:
                    p.github_repo = gh
                p.resonance_score = min(99.0, round(p.resonance_score + 2.5, 1))

            p.total_score = round(
                p.paradigm_score * 0.45 + p.rigor_score * 0.35 + p.resonance_score * 0.20, 1
            )
            links_added += 1
            papers_updated.add(p.canonical_key)

    session.flush()
    return {
        "blogs_scanned": len(commentaries),
        "links_added": links_added,
        "papers_resonated": len(papers_updated),
    }
