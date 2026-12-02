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
    "bridge", "scale", "principia", "fork", "ambit", "worldcast", "scope",
    "raven", "reef", "hive", "muse", "dots", "beam",
}


def align_bilingual_mentions(session: Session) -> dict[str, int]:
    """
    O(N) Hybrid Lexical + Stage 4 Cross-Lingual Semantic Mention Resolver.
    Links both Chinese (ZH) and English (EN) commentary blogs and code repos onto
    canonical paper entities via:
      2a. Exact arXiv ID references
      2b. Exact GitHub repository matches
      2c. Sub-hyphenated distinctive moniker hash lookup (with domain-context guard)
      2d. Full-title / curated cross-lingual phrase lookup
      2e. Stage 4 Corpus-IDF + Bilingual Concept Vector Retrieval (recovers implicit ZH/EN paraphrases!)
    """
    from ai_deep_research.entity_resolution import informative_title_tokens
    from ai_deep_research.semantic_matcher import (
        CorpusSemanticIndex,
        build_feature_counts,
        extract_bilingual_concepts,
        has_conflicting_exclusive_methods,
    )

    commentaries = session.scalars(
        select(TechArtifact).where(
            TechArtifact.artifact_type.in_(("blog", "repo")),
            TechArtifact.is_filtered_out.is_(False),
        )
    ).all()

    papers = list(
        session.scalars(
            select(TechArtifact).where(TechArtifact.artifact_type == "paper")
        ).all()
    )

    if not commentaries or not papers:
        return {
            "blogs_scanned": len(commentaries),
            "links_added": 0,
            "semantic_links_added": 0,
            "papers_resonated": 0,
        }

    # 1. Build O(1) Lexical + Stage 4 Semantic Inverted Indexes over all canonical papers
    by_arxiv: dict[str, TechArtifact] = {}
    by_gh: dict[str, TechArtifact] = {}
    paper_info_tokens: dict[str, set[str]] = {}
    paper_concepts: dict[str, set[str]] = {}
    single_token_index: dict[str, list[tuple[TechArtifact, bool]]] = defaultdict(list)
    phrase_rules: list[tuple[str, TechArtifact]] = []

    paper_feature_counts = []
    for p in papers:
        p_full_title = f"{p.title} {p.title_zh or ''}".strip()
        paper_info_tokens[p.canonical_key] = informative_title_tokens(p.title)
        paper_concepts[p.canonical_key] = extract_bilingual_concepts(f"{p_full_title} {p.summary_text[:900]}")
        paper_feature_counts.append(build_feature_counts(p_full_title, p.summary_text[:900]))

        if p.arxiv_id:
            aid = canonicalize_arxiv_id(p.arxiv_id)
            if aid:
                by_arxiv[aid] = p
        gh = normalize_github_repo(p.github_repo)
        if gh:
            by_gh[gh.lower()] = p

        moniker = (p.short_moniker or "").strip().lower()
        if (
            len(moniker) >= 5
            and " " not in moniker
            and "…" not in moniker
            and moniker not in AMBIGUOUS_SHORT_MONIKERS
        ):
            needs_ctx = moniker in POLYSEMOUS_MONIKERS_REQUIRING_CONTEXT
            single_token_index[moniker].append((p, needs_ctx))

        clean_title = p.title.strip().lower()
        if len(clean_title) >= 24:
            phrase_rules.append((clean_title, p))
            if ":" in clean_title:
                subtitle = clean_title.split(":", 1)[1].strip()
                if len(subtitle) >= 28:
                    phrase_rules.append((subtitle, p))

        for pat in STATIC_CROSS_LINGUAL_RULES.get(p.canonical_key, []):
            pl = pat.lower()
            if " " not in pl and not any("\u4e00" <= ch <= "\u9fff" for ch in pl) and len(pl) >= 3:
                needs_ctx = pl in POLYSEMOUS_MONIKERS_REQUIRING_CONTEXT
                single_token_index[pl].append((p, needs_ctx))
            else:
                phrase_rules.append((pl, p))

    sem_paper_index = CorpusSemanticIndex(paper_feature_counts, max_terms_per_doc=28)

    links_added = 0
    semantic_links_added = 0
    papers_updated: set[str] = set()

    # 2. Resolve each commentary item in O(1) amortized time using ONLY authentic source text
    for item in commentaries:
        zh_m = json.loads(item.zh_mentions_json or "[]")
        en_m = json.loads(item.en_mentions_json or "[]")
        is_zh = bool(zh_m)
        mention_entry = zh_m[0] if is_zh else (en_m[0] if en_m else None)
        if not mention_entry or not mention_entry.get("url"):
            continue

        hay = f"{item.title} {item.summary_text[:900]}".lower()
        item_toks = informative_title_tokens(hay)
        item_concepts = extract_bilingual_concepts(hay)
        matched_papers: dict[str, tuple[TechArtifact, bool]] = {}

        # 2a. Exact arXiv ID references inside commentary text
        for aid in ARXIV_ANY_RE.findall(hay):
            if aid in by_arxiv:
                matched_papers[by_arxiv[aid].canonical_key] = (by_arxiv[aid], False)

        # 2b. Exact GitHub repo match
        gh = normalize_github_repo(item.github_repo)
        if gh and gh.lower() in by_gh:
            target_p = by_gh[gh.lower()]
            matched_papers[target_p.canonical_key] = (target_p, False)

        # 2c. O(1) Token Hash Lookup (also splitting hyphenated compounds like `INTACT-JEPA` -> `jepa`)
        compound_tokens = set(WORD_TOKEN_RE.findall(hay))
        for ct in list(compound_tokens):
            if "-" in ct or "_" in ct:
                for sub in re.split(r"[-_]+", ct):
                    if len(sub) >= 3:
                        compound_tokens.add(sub)

        for tok in compound_tokens:
            for p, needs_ctx in single_token_index.get(tok, ()):
                if needs_ctx:
                    p_toks = paper_info_tokens.get(p.canonical_key, set()) - {tok}
                    shared_c = item_concepts & paper_concepts.get(p.canonical_key, set())
                    if len(p_toks & item_toks) < 1 and not shared_c:
                        continue
                matched_papers[p.canonical_key] = (p, False)

        # 2d. Curated multi-word / CJK / full-title phrases
        for phrase, p in phrase_rules:
            if phrase in hay:
                matched_papers[p.canonical_key] = (p, False)

        # 2e. Stage 4 Cross-Lingual Subspace & Asymmetric IDF Semantic Retrieval
        raw_q_counts = build_feature_counts(item.title, item.summary_text[:900])
        if is_zh:
            # Project onto cross-lingual bridge features (`c:*` + Latin/math tokens) plus downweighted CJK n-grams
            # so pure-Chinese commentary is not norm-diluted against English-only abstracts!
            bridge_counts = raw_q_counts.__class__(
                {k: v for k, v in raw_q_counts.items() if not k.startswith("zh:")}
            )
            q_vec = (
                sem_paper_index._encode_counter(bridge_counts, max_terms=18)
                if bridge_counts
                else sem_paper_index._encode_counter(raw_q_counts, max_terms=18)
            )
        else:
            q_vec = sem_paper_index._encode_counter(raw_q_counts, max_terms=18)

        for doc_idx, blended_score in sem_paper_index.top_k_similar(q_vec, k=2, min_score=0.22):
            cand_p = papers[doc_idx]
            if cand_p.canonical_key in matched_papers:
                continue
            if has_conflicting_exclusive_methods(item.title, cand_p.title):
                continue
            shared_concepts = item_concepts & paper_concepts.get(cand_p.canonical_key, set())
            shared_rare_toks = item_toks & paper_info_tokens.get(cand_p.canonical_key, set())
            q_cov = sem_paper_index.query_coverage(q_vec, sem_paper_index.vectors[doc_idx])

            accept = False
            if blended_score >= 0.44 and (len(shared_rare_toks) >= 2 or len(shared_concepts) >= 1):
                accept = True
            elif len(shared_concepts) >= 2 and blended_score >= 0.24:
                accept = True
            elif len(shared_concepts) >= 1 and len(shared_rare_toks) >= 1 and q_cov >= 0.42 and blended_score >= 0.28:
                accept = True

            if accept:
                matched_papers[cand_p.canonical_key] = (cand_p, True)

        for p, via_sem in matched_papers.values():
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
            if via_sem:
                semantic_links_added += 1
            papers_updated.add(p.canonical_key)

    session.flush()
    return {
        "blogs_scanned": len(commentaries),
        "links_added": links_added,
        "semantic_links_added": semantic_links_added,
        "papers_resonated": len(papers_updated),
    }
