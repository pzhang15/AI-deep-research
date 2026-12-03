from __future__ import annotations

import json
import re
from collections import defaultdict
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.models import LineageEdge, ResearchNote, TechArtifact

if TYPE_CHECKING:
    from ai_deep_research.ingestors.radar import RawCandidate

ARXIV_NORM_RE = re.compile(
    r"(?:arxiv\.org/(?:abs|pdf|e-print|html)/|huggingface\.co/papers/|alphaxiv\.org/abs/|arXiv:|10\.48550/arXiv\.)(\d{4}\.\d{4,5})(?:v\d+)?",
    re.IGNORECASE,
)
BARE_ARXIV_RE = re.compile(r"^(\d{4}\.\d{4,5})(?:v\d+)?$")
OPENREVIEW_ID_RE = re.compile(r"openreview\.net/(?:forum|pdf)\?id=([A-Za-z0-9_-]{6,})")
DOI_RE = re.compile(r"(?:doi\.org/|doi:\s*)(10\.\d{4,9}/[-._;()/:A-Za-z0-9]+)", re.IGNORECASE)
NON_ALNUM_RE = re.compile(r"[^a-z0-9\u4e00-\u9fff]+")
VENUE_SUFFIX_RE = re.compile(
    r"\s*[\(\[](?:iclr|neurips|nips|icml|acl|emnlp|naacl|cvpr|iccv|eccv|colm|tmlr|jmlr|aaai)\s*20\d{2}[^\)\]]*[\)\]]\s*$",
    re.IGNORECASE,
)

GENERIC_TITLE_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "beyond", "by", "can", "deep",
    "do", "does", "for", "from", "general", "how", "in", "into", "is", "it",
    "large", "language", "learning", "llm", "llms", "model", "models", "more",
    "neural", "network", "networks", "new", "of", "on", "or", "over", "paper",
    "reasoning", "scaling", "self", "study", "the", "their", "through", "to",
    "towards", "training", "under", "understanding", "using", "via", "we",
    "what", "when", "why", "with", "without",
}

AMBIGUOUS_SHORT_MONIKERS = {
    "flow", "gene", "long", "fast", "deep", "open", "next", "star", "seed",
    "step", "plan", "code", "math", "data", "rlvr", "lora", "rope", "adam",
    "on the", "towards", "learning to", "beyond",
}

INVALID_GH_SEGMENTS = {
    "orgs", "topics", "trending", "collections", "sponsors", "features",
    "settings", "notifications", "login", "pricing", "about", "blog",
}


def canonicalize_arxiv_id(raw: str | None) -> str | None:
    if not raw:
        return None
    s = raw.strip()
    m = BARE_ARXIV_RE.match(s)
    if m:
        return m.group(1)
    m2 = ARXIV_NORM_RE.search(s)
    return m2.group(1) if m2 else None


def extract_openreview_id(text: str | None) -> str | None:
    if not text:
        return None
    m = OPENREVIEW_ID_RE.search(text)
    return m.group(1) if m else None


def extract_doi(text: str | None) -> str | None:
    if not text:
        return None
    m = DOI_RE.search(text)
    if not m:
        return None
    doi = m.group(1).rstrip(".,);:]").lower()
    if "10.48550/arxiv." in doi:
        return None  # Handled via arXiv canonical ID
    return doi


def normalize_github_repo(repo: str | None) -> str | None:
    if not repo:
        return None
    cleaned = repo.strip().rstrip("/.,);:]")
    cleaned = re.sub(r"^https?://github\.com/", "", cleaned, flags=re.IGNORECASE)
    if cleaned.endswith(".git"):
        cleaned = cleaned[:-4]
    parts = [p for p in cleaned.split("/") if p]
    if len(parts) < 2:
        return None
    owner, name = parts[0], parts[1]
    if owner.lower() in INVALID_GH_SEGMENTS or name.lower() in {"issues", "pulls", "releases", "blob", "tree"}:
        return None
    return f"{owner}/{name}"


import unicodedata

REPO_PREFIX_RE = re.compile(r"^([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)\s*(?::|—|–|-)\s*(.+)$")
TRAILING_PAREN_ALIAS_RE = re.compile(r"\s*\([A-Za-z0-9μ _.-]{2,36}\)\s*$")
ROMAN_PART_RE = re.compile(r"\b(?:ii|iii|iv|vi|vii|viii|ix|xi|xii|(?:part|programs?|volume|vol\.?)\s+[ivx]+)\b", re.IGNORECASE)

ML_ACRONYM_MAP: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bstochastic\s+gradient\s+descent\b", re.IGNORECASE), "sgd"),
    (re.compile(r"\bgroup\s+relative\s+policy\s+optimization\b", re.IGNORECASE), "grpo"),
    (re.compile(r"\bdirect\s+preference\s+optimization\b", re.IGNORECASE), "dpo"),
    (re.compile(r"\bproximal\s+policy\s+optimization\b", re.IGNORECASE), "ppo"),
    (re.compile(r"\breinforcement\s+learning\b", re.IGNORECASE), "rl"),
    (re.compile(r"\bretrieval[\s-]+augmented\s+generation\b", re.IGNORECASE), "rag"),
    (re.compile(r"\bkey[\s-]+value\b", re.IGNORECASE), "kv"),
    (re.compile(r"\bchain[\s-]+of[\s-]+thought\b", re.IGNORECASE), "cot"),
    (re.compile(r"\bvision[\s-]+language[\s-]+action\b", re.IGNORECASE), "vla"),
    (re.compile(r"\bvision[\s-]+language\s+models?\b", re.IGNORECASE), "vlm"),
    (re.compile(r"\blarge\s+language\s+models?\b", re.IGNORECASE), "llm"),
    (re.compile(r"\bllms\b", re.IGNORECASE), "llm"),
    (re.compile(r"\bmixture\s+of\s+experts\b", re.IGNORECASE), "moe"),
    (re.compile(r"\bstate[\s-]+space\s+models?\b", re.IGNORECASE), "ssm"),
    (re.compile(r"\brecurrent\s+neural\s+networks?\b", re.IGNORECASE), "rnn"),
]


ACRONYM_TRIGGER_RE = re.compile(
    r"(?:gradient|optimization|learning|augmented|value|thought|language|llms|experts|space|recurrent)",
    re.IGNORECASE,
)


def _fold_unicode_and_acronyms(text: str) -> str:
    if not text.isascii():
        s = text.replace("μ", "mu").replace("µ", "mu").replace("Δ", "delta").replace("δ", "delta")
        s = unicodedata.normalize("NFKD", s)
        s = "".join(ch for ch in s if not unicodedata.combining(ch))
    else:
        s = text
    if ACRONYM_TRIGGER_RE.search(s):
        for pat, repl in ML_ACRONYM_MAP:
            s = pat.sub(repl, s)
    return s


def _light_singular(word: str) -> str:
    if len(word) > 5 and word.endswith("s") and not word.endswith(("ss", "us", "is")):
        return word[:-1]
    return word


def normalize_title_fingerprint(title: str | None) -> str:
    """Exact collision key invariant to case, diacritics, ML acronyms, plurals, repo prefixes, and venue tags."""
    if not title:
        return ""
    s = VENUE_SUFFIX_RE.sub("", title.strip())
    m_repo = REPO_PREFIX_RE.match(s)
    if m_repo:
        repo_name, rest = m_repo.group(2), m_repo.group(3)
        repo_alpha = NON_ALNUM_RE.sub("", repo_name.lower())
        rest_alpha = NON_ALNUM_RE.sub("", rest.lower())
        # Keep `rest` if `repo_name` is already contained inside `rest` (e.g. "Newton-Muon" in "The Newton-Muon optimizer")
        # or if `rest` already carries its own `Moniker: Subtitle` colon structure.
        if (repo_alpha and repo_alpha in rest_alpha) or (":" in rest[:45]):
            s = rest
        else:
            s = f"{repo_name} {rest}"
    s = TRAILING_PAREN_ALIAS_RE.sub("", s)
    s = _fold_unicode_and_acronyms(s).lower()
    tokens = [_light_singular(tok) for tok in re.findall(r"[a-z0-9\u4e00-\u9fff]+", s)]
    return "".join(tokens)


def informative_title_tokens(title: str | None) -> set[str]:
    if not title:
        return set()
    s = VENUE_SUFFIX_RE.sub("", title)
    s = TRAILING_PAREN_ALIAS_RE.sub("", s)
    s = _fold_unicode_and_acronyms(s).lower()
    words = re.findall(r"(?:[a-z]{2,}|[a-z]*\d+[a-z]*)", s)
    out: set[str] = set()
    for w in words:
        w_sing = _light_singular(w)
        if w_sing in {"sgd", "rl", "moe", "ssm", "mup", "kv", "dpo", "ppo", "grpo", "rag", "cot", "vla", "vlm", "rnn"} or (
            len(w_sing) >= 3 and w_sing not in GENERIC_TITLE_STOPWORDS
        ) or any(ch.isdigit() for ch in w_sing):
            out.add(w_sing)
    return out


def extract_first_author_surname(authors: str | None) -> str:
    if not authors:
        return ""
    first = authors.split(",")[0].strip()
    first = re.sub(r"\bet\s+al\.?$", "", first, flags=re.IGNORECASE).strip()
    if not first:
        return ""
    tokens = re.findall(r"[a-zA-Z]{2,}", first.lower())
    return tokens[-1] if tokens else ""


def key_authority_rank(canonical_key: str) -> int:
    """Higher rank wins during entity merging (arxiv > doi > openreview > url > repo)."""
    if canonical_key.startswith("arxiv:"):
        return 50
    if canonical_key.startswith("doi:"):
        return 40
    if "openreview.net/forum" in canonical_key:
        return 30
    if canonical_key.startswith("url:"):
        return 20
    if canonical_key.startswith("repo:"):
        return 10
    return 0


def _structural_series_markers(title: str) -> tuple[set[str], set[str]]:
    clean = VENUE_SUFFIX_RE.sub("", title)
    clean = TRAILING_PAREN_ALIAS_RE.sub("", clean)
    nums = set(re.findall(r"\d+", clean))
    romans = {m.lower() for m in ROMAN_PART_RE.findall(clean)}
    return nums, romans


def titles_refer_to_same_work(
    title_a: str,
    authors_a: str,
    title_b: str,
    authors_b: str,
    summary_a: str = "",
    summary_b: str = "",
) -> bool:
    # Never merge titles with conflicting numeric or Roman-numeral series markers (e.g. Llama 2 vs 3, Part IV vs V)
    nums_a, rom_a = _structural_series_markers(title_a)
    nums_b, rom_b = _structural_series_markers(title_b)
    if nums_a != nums_b or rom_a != rom_b:
        return False

    fp_a = normalize_title_fingerprint(title_a)
    fp_b = normalize_title_fingerprint(title_b)
    if len(fp_a) >= 18 and fp_a == fp_b:
        return True

    # Handle `Moniker/Full Name: Full Subtitle` vs `Acronym: Full Subtitle` or `Full Subtitle` when subtitle >= 28 alnum chars and authors match
    if ":" in title_a and ":" in title_b:
        sub_fp_a = normalize_title_fingerprint(title_a.split(":", 1)[1])
        sub_fp_b = normalize_title_fingerprint(title_b.split(":", 1)[1])
        if len(sub_fp_a) >= 28 and sub_fp_a == sub_fp_b:
            sur_a, sur_b = extract_first_author_surname(authors_a), extract_first_author_surname(authors_b)
            if not (sur_a and sur_b) or sur_a == sur_b:
                return True
    elif ":" in title_a and ":" not in title_b:
        sub_fp_a = normalize_title_fingerprint(title_a.split(":", 1)[1])
        if len(sub_fp_a) >= 28 and sub_fp_a == fp_b:
            sur_a, sur_b = extract_first_author_surname(authors_a), extract_first_author_surname(authors_b)
            if not (sur_a and sur_b) or sur_a == sur_b:
                return True
    elif ":" in title_b and ":" not in title_a:
        sub_fp_b = normalize_title_fingerprint(title_b.split(":", 1)[1])
        if len(sub_fp_b) >= 28 and sub_fp_b == fp_a:
            sur_a, sur_b = extract_first_author_surname(authors_a), extract_first_author_surname(authors_b)
            if not (sur_a and sur_b) or sur_a == sur_b:
                return True

    toks_a = informative_title_tokens(title_a)
    toks_b = informative_title_tokens(title_b)
    if len(toks_a) >= 4 and len(toks_b) >= 4:
        inter = len(toks_a & toks_b)
        union = len(toks_a | toks_b)
        if union > 0:
            jaccard = inter / union
            if jaccard >= 0.90 and inter >= 5:
                return True
            if jaccard >= 0.80 and inter >= 4:
                sur_a = extract_first_author_surname(authors_a)
                sur_b = extract_first_author_surname(authors_b)
                if sur_a and sur_b and sur_a == sur_b:
                    return True

    # Stage 4: Hybrid Semantic Abstract + Bilingual Concept + Co-Author Verification
    from ai_deep_research.semantic_matcher import pairwise_semantic_paper_match

    matched_sem, _sim = pairwise_semantic_paper_match(
        title_a, summary_a, authors_a, title_b, summary_b, authors_b
    )
    return matched_sem


def _merge_mention_lists(a: list[dict[str, Any]], b: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    for item in [*a, *b]:
        u = str(item.get("url") or "").strip()
        if u and u not in seen_urls:
            seen_urls.add(u)
            out.append(item)
    return out


@dataclass
class EntityResolutionStats:
    raw_candidates: int = 0
    unique_entities_after_batch_er: int = 0
    exact_id_merges: int = 0
    title_fingerprint_merges: int = 0
    fuzzy_title_author_merges: int = 0
    semantic_abstract_merges: int = 0
    db_canonical_promotions: int = 0
    retroactive_db_merges: int = 0
    bilingual_mentions_linked: int = 0

    def to_dict(self) -> dict[str, int]:
        return {
            "raw_candidates": self.raw_candidates,
            "unique_entities_after_batch_er": self.unique_entities_after_batch_er,
            "exact_id_merges": self.exact_id_merges,
            "title_fingerprint_merges": self.title_fingerprint_merges,
            "fuzzy_title_author_merges": self.fuzzy_title_author_merges,
            "semantic_abstract_merges": self.semantic_abstract_merges,
            "db_canonical_promotions": self.db_canonical_promotions,
            "retroactive_db_merges": self.retroactive_db_merges,
            "bilingual_mentions_linked": self.bilingual_mentions_linked,
        }


def merge_two_candidates(primary: RawCandidate, incoming: RawCandidate) -> RawCandidate:
    """Fold `incoming` into `primary`, electing the highest-authority canonical_key."""
    if key_authority_rank(incoming.canonical_key) > key_authority_rank(primary.canonical_key):
        primary, incoming = incoming, primary

    if not primary.arxiv_id and incoming.arxiv_id:
        primary.arxiv_id = incoming.arxiv_id
        primary.canonical_key = f"arxiv:{incoming.arxiv_id}"
        primary.primary_url = f"https://arxiv.org/abs/{incoming.arxiv_id}"
        primary.artifact_type = "paper"

    if incoming.artifact_type == "paper" and primary.artifact_type != "paper":
        primary.artifact_type = "paper"

    # Prefer cleaner academic title (avoid `owner/repo: ...` prefix if paper title exists)
    if "/" in primary.title[:28] and ":" in primary.title[:35] and "/" not in incoming.title[:28]:
        primary.title = incoming.title

    if len(incoming.summary_text or "") > len(primary.summary_text or ""):
        primary.summary_text = incoming.summary_text
    if incoming.authors and (not primary.authors or len(incoming.authors) > len(primary.authors)):
        primary.authors = incoming.authors

    gh = normalize_github_repo(primary.github_repo) or normalize_github_repo(incoming.github_repo)
    primary.github_repo = gh

    if incoming.tldr_zh and not primary.tldr_zh:
        primary.tldr_zh = incoming.tldr_zh
    if incoming.published_at and (
        not primary.published_at or incoming.published_at < primary.published_at
    ):
        primary.published_at = incoming.published_at

    primary.hf_upvotes = max(primary.hf_upvotes, incoming.hf_upvotes)
    primary.hn_points = max(primary.hn_points, incoming.hn_points)
    primary.en_mentions = _merge_mention_lists(primary.en_mentions, incoming.en_mentions)
    primary.zh_mentions = _merge_mention_lists(primary.zh_mentions, incoming.zh_mentions)
    for ck in incoming.cited_seed_keys:
        if ck not in primary.cited_seed_keys:
            primary.cited_seed_keys.append(ck)
    return primary


def resolve_candidate_batch(
    raw_candidates: list[RawCandidate],
) -> tuple[list[RawCandidate], EntityResolutionStats]:
    """
    O(N) Multi-Stage In-Flight Entity Resolution across all 27 harvesters:
    Stage 1: Canonical IDs (arXiv version-stripped, OpenReview forum ID, DOI, GitHub repo)
    Stage 2: Normalized Title Fingerprint exact O(1) collision
    Stage 3: Inverted-Token Blocking + Jaccard/First-Author verification
    """
    stats = EntityResolutionStats(raw_candidates=len(raw_candidates))
    entities: list[RawCandidate] = []

    by_key: dict[str, int] = {}
    by_arxiv: dict[str, int] = {}
    by_openreview: dict[str, int] = {}
    by_doi: dict[str, int] = {}
    by_gh_repo: dict[str, int] = {}
    by_fingerprint: dict[str, int] = {}
    token_inverted: dict[str, list[int]] = defaultdict(list)

    def _index_entity(idx: int, ent: RawCandidate) -> None:
        by_key[ent.canonical_key] = idx
        if ent.arxiv_id:
            by_arxiv[ent.arxiv_id] = idx
        or_id = extract_openreview_id(ent.primary_url)
        if not or_id:
            for m in ent.en_mentions:
                or_id = extract_openreview_id(m.get("url"))
                if or_id:
                    break
        if or_id:
            by_openreview[or_id] = idx

        doi = extract_doi(ent.primary_url)
        if doi:
            by_doi[doi] = idx

        if ent.github_repo:
            by_gh_repo[ent.github_repo.lower()] = idx

        fp = normalize_title_fingerprint(ent.title)
        if len(fp) >= 18:
            by_fingerprint[fp] = idx

        for tok in informative_title_tokens(ent.title):
            lst = token_inverted[tok]
            if not lst or lst[-1] != idx:
                lst.append(idx)

    for cand in raw_candidates:
        # Normalize candidate IDs upfront
        aid = canonicalize_arxiv_id(cand.arxiv_id) or canonicalize_arxiv_id(cand.canonical_key) or canonicalize_arxiv_id(cand.primary_url)
        if aid:
            cand.arxiv_id = aid
            cand.canonical_key = f"arxiv:{aid}"
            cand.primary_url = f"https://arxiv.org/abs/{aid}"
            cand.artifact_type = "paper"

        cand.github_repo = normalize_github_repo(cand.github_repo)
        or_id = extract_openreview_id(cand.primary_url)
        doi = extract_doi(cand.primary_url)
        fp = normalize_title_fingerprint(cand.title)

        # Stage 1: Exact Identifier Lookup
        matched_idx: int | None = None
        if cand.canonical_key in by_key:
            matched_idx = by_key[cand.canonical_key]
            stats.exact_id_merges += 1
        elif aid and aid in by_arxiv:
            matched_idx = by_arxiv[aid]
            stats.exact_id_merges += 1
        elif or_id and or_id in by_openreview:
            matched_idx = by_openreview[or_id]
            stats.exact_id_merges += 1
        elif doi and doi in by_doi:
            matched_idx = by_doi[doi]
            stats.exact_id_merges += 1
        elif cand.artifact_type == "repo" and cand.github_repo and cand.github_repo.lower() in by_gh_repo:
            matched_idx = by_gh_repo[cand.github_repo.lower()]
            stats.exact_id_merges += 1

        # Stage 2: Exact Normalized Title Fingerprint (resolves OpenReview/DBLP/OpenAlex <-> arXiv!)
        if matched_idx is None and len(fp) >= 18 and fp in by_fingerprint:
            cand_ent = entities[by_fingerprint[fp]]
            if not (aid and cand_ent.arxiv_id and aid != cand_ent.arxiv_id):
                matched_idx = by_fingerprint[fp]
                stats.title_fingerprint_merges += 1

        # Stage 3: Inverted-Token Candidate Blocking + Fuzzy Title/Author Verification
        if matched_idx is None and cand.artifact_type == "paper":
            toks = informative_title_tokens(cand.title)
            if len(toks) >= 4:
                overlap_counts: dict[int, int] = defaultdict(int)
                for tok in toks:
                    postings = token_inverted.get(tok, ())
                    if len(postings) > 40:
                        continue
                    for cand_idx in postings:
                        overlap_counts[cand_idx] += 1
                for cand_idx, ov in sorted(overlap_counts.items(), key=lambda x: -x[1])[:6]:
                    if ov < 3:
                        break
                    existing_ent = entities[cand_idx]
                    if aid and existing_ent.arxiv_id and aid != existing_ent.arxiv_id:
                        continue
                    if titles_refer_to_same_work(
                        cand.title, cand.authors, existing_ent.title, existing_ent.authors
                    ):
                        matched_idx = cand_idx
                        stats.fuzzy_title_author_merges += 1
                        break

        if matched_idx is not None:
            merged_ent = merge_two_candidates(entities[matched_idx], cand)
            entities[matched_idx] = merged_ent
            _index_entity(matched_idx, merged_ent)
        else:
            new_idx = len(entities)
            entities.append(cand)
            _index_entity(new_idx, cand)

    # Stage 4: O(N) Corpus-IDF + Bilingual Concept Semantic Reranker for Renamed Papers (e.g. OpenReview <-> arXiv)
    non_arxiv_paper_idxs = [
        i for i, e in enumerate(entities) if e.artifact_type == "paper" and not e.arxiv_id
    ]
    if non_arxiv_paper_idxs and len(entities) >= 2:
        from ai_deep_research.semantic_matcher import (
            CorpusSemanticIndex,
            build_feature_counts,
            pairwise_semantic_paper_match,
        )

        sem_index = CorpusSemanticIndex(
            [build_feature_counts(e.title, e.summary_text) for e in entities]
        )
        absorbed: set[int] = set()
        for idx in non_arxiv_paper_idxs:
            if idx in absorbed:
                continue
            cand_e = entities[idx]
            nums_a, rom_a = _structural_series_markers(cand_e.title)
            for hit_idx, cos_sim in sem_index.top_k_similar(
                sem_index.vectors[idx], k=6, min_score=0.33, exclude_idx=idx
            ):
                if hit_idx in absorbed:
                    continue
                target_e = entities[hit_idx]
                if target_e.artifact_type != "paper":
                    continue
                nums_b, rom_b = _structural_series_markers(target_e.title)
                if nums_a != nums_b or rom_a != rom_b:
                    continue
                is_same, _ = pairwise_semantic_paper_match(
                    cand_e.title,
                    cand_e.summary_text,
                    cand_e.authors,
                    target_e.title,
                    target_e.summary_text,
                    target_e.authors,
                    precomputed_cosine=cos_sim,
                )
                if is_same:
                    # Merge into higher-authority target_e (or vice versa)
                    entities[hit_idx] = merge_two_candidates(target_e, cand_e)
                    absorbed.add(idx)
                    stats.semantic_abstract_merges += 1
                    break

        if absorbed:
            entities = [e for i, e in enumerate(entities) if i not in absorbed]

    stats.unique_entities_after_batch_er = len(entities)
    return entities, stats


class CorpusEntityIndex:
    """
    Bulk-preloaded O(1) in-memory Entity Index over all TechArtifact rows in SQLite/Postgres.
    Eliminates N+1 SELECTs during high-throughput ingestion and supports canonical promotion!
    """

    def __init__(self, rows_or_session: list[TechArtifact] | Session) -> None:
        self.by_key: dict[str, TechArtifact] = {}
        self.by_arxiv: dict[str, TechArtifact] = {}
        self.by_fingerprint: dict[str, TechArtifact] = {}
        self.by_gh_repo: dict[str, TechArtifact] = {}
        self.token_inverted: dict[str, list[TechArtifact]] = defaultdict(list)
        self._paper_rows: list[TechArtifact] = []
        self._sem_index: Any = None

        rows = (
            list(rows_or_session.scalars(select(TechArtifact)).all())
            if isinstance(rows_or_session, Session)
            else rows_or_session
        )
        for r in rows:
            self.register(r)

    def register(self, row: TechArtifact) -> None:
        self.by_key[row.canonical_key] = row
        if row.artifact_type == "paper":
            self._paper_rows.append(row)
            self._sem_index = None  # invalidate lazy semantic index
        if row.arxiv_id:
            aid = canonicalize_arxiv_id(row.arxiv_id)
            if aid:
                self.by_arxiv[aid] = row
        gh = normalize_github_repo(row.github_repo)
        if gh and row.artifact_type == "paper":
            self.by_gh_repo[gh.lower()] = row
        fp = normalize_title_fingerprint(row.title)
        if len(fp) >= 18:
            # Prefer higher-authority row if collision already exists
            prev = self.by_fingerprint.get(fp)
            if prev is None or key_authority_rank(row.canonical_key) >= key_authority_rank(prev.canonical_key):
                self.by_fingerprint[fp] = row
        for tok in informative_title_tokens(row.title):
            lst = self.token_inverted[tok]
            if not lst or lst[-1] is not row:
                lst.append(row)

    def _get_semantic_index(self):
        if self._sem_index is None and self._paper_rows:
            from ai_deep_research.semantic_matcher import CorpusSemanticIndex, build_feature_counts

            self._sem_index = CorpusSemanticIndex(
                [build_feature_counts(r.title, r.summary_text) for r in self._paper_rows]
            )
        return self._sem_index

    def match(self, cand: RawCandidate) -> tuple[TechArtifact | None, bool]:
        """
        Return `(matched_artifact, was_canonical_promotion)`.
        `was_canonical_promotion` is True when an existing `url:`/`repo:` row is matched
        by a newly arrived `arxiv:` candidate!
        """
        if cand.canonical_key in self.by_key:
            return self.by_key[cand.canonical_key], False
        if cand.arxiv_id and cand.arxiv_id in self.by_arxiv:
            return self.by_arxiv[cand.arxiv_id], False
        if cand.artifact_type == "repo" and cand.github_repo:
            hit = self.by_gh_repo.get(cand.github_repo.lower())
            if hit is not None:
                return hit, False

        fp = normalize_title_fingerprint(cand.title)
        if len(fp) >= 18 and fp in self.by_fingerprint:
            hit = self.by_fingerprint[fp]
            hit_aid = canonicalize_arxiv_id(hit.arxiv_id)
            if not (cand.arxiv_id and hit_aid and cand.arxiv_id != hit_aid):
                promoted = key_authority_rank(cand.canonical_key) > key_authority_rank(hit.canonical_key)
                return hit, promoted

        if cand.artifact_type == "paper":
            toks = informative_title_tokens(cand.title)
            if len(toks) >= 4:
                counts: dict[int, tuple[int, TechArtifact]] = {}
                for tok in toks:
                    postings = self.token_inverted.get(tok, ())
                    if len(postings) > 40:
                        continue
                    for art in postings:
                        cur = counts.get(art.id)
                        counts[art.id] = ((cur[0] + 1) if cur else 1, art)
                for _aid, (ov, art) in sorted(counts.items(), key=lambda kv: -kv[1][0])[:6]:
                    if ov < 3:
                        break
                    hit_aid = canonicalize_arxiv_id(art.arxiv_id)
                    if cand.arxiv_id and hit_aid and cand.arxiv_id != hit_aid:
                        continue
                    if titles_refer_to_same_work(
                        cand.title, cand.authors, art.title, art.authors, cand.summary_text, art.summary_text
                    ):
                        promoted = key_authority_rank(cand.canonical_key) > key_authority_rank(art.canonical_key)
                        return art, promoted

            # Stage 4: Semantic Abstract + Bilingual Concept + Co-Author Match against Corpus
            sem_idx = self._get_semantic_index()
            if sem_idx is not None:
                from ai_deep_research.semantic_matcher import pairwise_semantic_paper_match

                q_vec = sem_idx.vectorize_text(cand.title, cand.summary_text)
                nums_a, rom_a = _structural_series_markers(cand.title)
                for doc_i, cos_sim in sem_idx.top_k_similar(q_vec, k=6, min_score=0.33):
                    art = self._paper_rows[doc_i]
                    hit_aid = canonicalize_arxiv_id(art.arxiv_id)
                    if cand.arxiv_id and hit_aid and cand.arxiv_id != hit_aid:
                        continue
                    nums_b, rom_b = _structural_series_markers(art.title)
                    if nums_a != nums_b or rom_a != rom_b:
                        continue
                    is_same, _ = pairwise_semantic_paper_match(
                        cand.title,
                        cand.summary_text,
                        cand.authors,
                        art.title,
                        art.summary_text,
                        art.authors,
                        precomputed_cosine=cos_sim,
                    )
                    if is_same:
                        promoted = key_authority_rank(cand.canonical_key) > key_authority_rank(art.canonical_key)
                        return art, promoted
        return None, False

    def match_existing(self, cand: RawCandidate) -> tuple[TechArtifact | None, bool]:
        return self.match(cand)


def _rewire_foreign_canonical_keys(session: Session, old_key: str, new_key: str) -> None:
    """Safely migrate LineageEdge, ResearchNote, and ArtifactVector references when promoting or merging keys."""
    if old_key == new_key:
        return
    from ai_deep_research.models import ArtifactVector

    for note in session.scalars(select(ResearchNote).where(ResearchNote.canonical_key == old_key)).all():
        note.canonical_key = new_key

    old_vec = session.scalar(select(ArtifactVector).where(ArtifactVector.canonical_key == old_key))
    if old_vec is not None:
        dup_vec = session.scalar(select(ArtifactVector).where(ArtifactVector.canonical_key == new_key))
        if dup_vec is not None:
            session.delete(old_vec)
        else:
            old_vec.canonical_key = new_key

    out_edges = session.scalars(select(LineageEdge).where(LineageEdge.from_key == old_key)).all()
    for e in out_edges:
        dup = session.scalar(
            select(LineageEdge).where(
                LineageEdge.from_key == new_key,
                LineageEdge.to_key == e.to_key,
                LineageEdge.relation_type == e.relation_type,
            )
        )
        if dup or e.to_key == new_key:
            session.delete(e)
        else:
            e.from_key = new_key

    in_edges = session.scalars(select(LineageEdge).where(LineageEdge.to_key == old_key)).all()
    for e in in_edges:
        dup = session.scalar(
            select(LineageEdge).where(
                LineageEdge.from_key == e.from_key,
                LineageEdge.to_key == new_key,
                LineageEdge.relation_type == e.relation_type,
            )
        )
        if dup or e.from_key == new_key:
            session.delete(e)
        else:
            e.to_key = new_key


def promote_artifact_canonical_key(
    session: Session, art: TechArtifact, new_key: str, new_arxiv_id: str | None
) -> bool:
    """Promote an existing `url:` or `repo:` TechArtifact in-place to `arxiv:{id}` if `new_key` is free."""
    old_key = art.canonical_key
    if old_key == new_key:
        return False
    collision = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == new_key))
    if collision is not None:
        return False
    _rewire_foreign_canonical_keys(session, old_key, new_key)
    art.canonical_key = new_key
    if new_arxiv_id:
        art.arxiv_id = new_arxiv_id
        art.primary_url = f"https://arxiv.org/abs/{new_arxiv_id}"
        art.artifact_type = "paper"
    session.flush()
    return True


def _fold_row_into_master(session: Session, master: TechArtifact, row: TechArtifact) -> None:
    gh = normalize_github_repo(row.github_repo)
    en_m = _merge_mention_lists(
        json.loads(master.en_mentions_json or "[]"),
        json.loads(row.en_mentions_json or "[]"),
    )
    zh_m = _merge_mention_lists(
        json.loads(master.zh_mentions_json or "[]"),
        json.loads(row.zh_mentions_json or "[]"),
    )
    master.en_mentions_json = json.dumps(en_m, ensure_ascii=False)
    master.zh_mentions_json = json.dumps(zh_m, ensure_ascii=False)

    master_tags = json.loads(master.custom_tags_json or "[]")
    row_tags = json.loads(row.custom_tags_json or "[]")
    combined_tags = list(dict.fromkeys([*master_tags, *row_tags]))
    master.custom_tags_json = json.dumps(combined_tags, ensure_ascii=False)

    if row.is_bookmarked:
        master.is_bookmarked = True
    if not master.github_repo and gh:
        master.github_repo = gh
    if len(row.summary_text or "") > len(master.summary_text or ""):
        master.summary_text = row.summary_text
    if not master.authors and row.authors:
        master.authors = row.authors

    _rewire_foreign_canonical_keys(session, row.canonical_key, master.canonical_key)
    session.delete(row)


def consolidate_existing_corpus(session: Session) -> dict[str, int]:
    """
    Retroactively deduplicate & merge split entities already in `tech_artifacts`
    across all 4 stages (ID promotion, normalized fingerprint, fuzzy title, and Stage 4 semantic abstract+coauthor).
    Preserves bookmarks, custom tags, mentions, notes, and lineage edges!
    """
    all_rows = list(session.scalars(select(TechArtifact)).all())
    promotions = 0
    for row in all_rows:
        if row.artifact_type == "paper" and not row.canonical_key.startswith("arxiv:"):
            aid = canonicalize_arxiv_id(row.arxiv_id) or canonicalize_arxiv_id(row.primary_url)
            if aid and promote_artifact_canonical_key(session, row, f"arxiv:{aid}", aid):
                promotions += 1

    # Sort highest-authority first (seed > arxiv > doi > openreview > url > repo)
    all_rows.sort(
        key=lambda r: (1 if r.is_seed_lineage else 0, key_authority_rank(r.canonical_key), -r.id),
        reverse=True,
    )

    survivors: list[TechArtifact] = []
    survivors_by_fp: dict[str, TechArtifact] = {}
    survivors_by_gh: dict[str, TechArtifact] = {}
    merged_removed = 0
    semantic_merges = 0

    for row in all_rows:
        fp = normalize_title_fingerprint(row.title)
        gh = normalize_github_repo(row.github_repo)

        master: TechArtifact | None = None
        if row.artifact_type in ("paper", "repo") and len(fp) >= 18 and fp in survivors_by_fp:
            cand_master = survivors_by_fp[fp]
            r_aid = canonicalize_arxiv_id(row.arxiv_id)
            m_aid = canonicalize_arxiv_id(cand_master.arxiv_id)
            if not (r_aid and m_aid and r_aid != m_aid):
                master = cand_master
        elif row.artifact_type == "repo" and gh and gh.lower() in survivors_by_gh:
            master = survivors_by_gh[gh.lower()]

        if master is not None and master.id != row.id:
            _fold_row_into_master(session, master, row)
            merged_removed += 1
        else:
            survivors.append(row)
            if row.artifact_type == "paper" and len(fp) >= 18:
                survivors_by_fp[fp] = row
            if gh and row.artifact_type in ("paper", "repo"):
                survivors_by_gh[gh.lower()] = row

    # Stage 4 pass on surviving non-arXiv papers against higher-authority papers
    paper_survivors = [r for r in survivors if r.artifact_type == "paper"]
    if len(paper_survivors) >= 2:
        from ai_deep_research.semantic_matcher import (
            CorpusSemanticIndex,
            authors_compatible_and_overlapping,
            build_feature_counts,
            is_anonymous_or_missing_authors,
            pairwise_semantic_paper_match,
        )

        sem_idx = CorpusSemanticIndex(
            [build_feature_counts(r.title, r.summary_text) for r in paper_survivors]
        )
        removed_ids: set[int] = set()
        for i, row in enumerate(paper_survivors):
            if row.id in removed_ids or row.canonical_key.startswith("arxiv:"):
                continue
            nums_a, rom_a = _structural_series_markers(row.title)
            row_anon = is_anonymous_or_missing_authors(row.authors)
            for j, cos_sim in sem_idx.top_k_similar(
                sem_idx.vectors[i], k=6, min_score=0.33, exclude_idx=i
            ):
                master_cand = paper_survivors[j]
                if master_cand.id in removed_ids:
                    continue
                if key_authority_rank(master_cand.canonical_key) < key_authority_rank(row.canonical_key):
                    continue
                nums_b, rom_b = _structural_series_markers(master_cand.title)
                if nums_a != nums_b or rom_a != rom_b:
                    continue
                if not (
                    row_anon
                    or is_anonymous_or_missing_authors(master_cand.authors)
                    or authors_compatible_and_overlapping(row.authors, master_cand.authors)[0]
                ):
                    continue
                if titles_refer_to_same_work(
                    row.title, row.authors, master_cand.title, master_cand.authors,
                    row.summary_text, master_cand.summary_text
                ) or pairwise_semantic_paper_match(
                    row.title, row.summary_text, row.authors,
                    master_cand.title, master_cand.summary_text, master_cand.authors,
                    precomputed_cosine=cos_sim,
                )[0]:
                    _fold_row_into_master(session, master_cand, row)
                    removed_ids.add(row.id)
                    merged_removed += 1
                    semantic_merges += 1
                    break

    session.flush()
    return {
        "merged_duplicates_removed": merged_removed,
        "semantic_merges": semantic_merges,
        "canonical_promotions": promotions,
        "remaining_entities": len(all_rows) - merged_removed,
    }


_YEAR_HINT_RE = re.compile(r"\b(20(?:1[5-9]|2[0-7]))\b")


def repair_corrupted_arxiv_and_dates(session: Session) -> dict[str, int]:
    """
    Idempotent startup healer for existing corpora:
    1. Demotes bogus `arxiv_id` / `arxiv:...` keys extracted from non-arXiv DOIs (e.g. ACM `10.1145/3637528.3671456` -> `7528.36714`)
       back to their true OpenAlex / DBLP / DOI URLs, preserving edges, notes, and bookmarks.
    2. Clamps hallucinated future `published_at` dates (e.g. year 2036..2088) back to publication year hints or discovery date.
    """
    from datetime import datetime, timedelta, timezone

    from ai_deep_research.briefing import infer_published_at, is_valid_arxiv_ym
    from ai_deep_research.data_engine.fts import invalidate_corpus_caches

    now = datetime.now(timezone.utc)
    max_future_dt = now + timedelta(days=21)
    repaired_ids = 0
    repaired_dates = 0

    rows = list(session.scalars(select(TechArtifact)).all())
    for row in rows:
        if row.is_seed_lineage:
            continue

        raw_aid = (row.arxiv_id or "").strip()
        key_aid = row.canonical_key[6:].strip() if row.canonical_key.startswith("arxiv:") else ""
        test_fixture = raw_aid.startswith("9999.") or key_aid.startswith("9999.")
        if test_fixture:
            continue

        has_bad_aid = bool(raw_aid and not is_valid_arxiv_ym(raw_aid))
        has_bad_key = bool(key_aid and not is_valid_arxiv_ym(key_aid))
        non_arxiv_doi_url = (
            bool(row.primary_url)
            and ("doi.org/10." in row.primary_url.lower())
            and ("10.48550/arxiv." not in row.primary_url.lower())
        )
        if (raw_aid or key_aid) and non_arxiv_doi_url and not is_valid_arxiv_ym(raw_aid or key_aid):
            has_bad_aid = True

        if has_bad_aid or has_bad_key:
            try:
                en_m = json.loads(row.en_mentions_json or "[]")
            except Exception:
                en_m = []
            real_url = ""
            cleaned_en: list[dict[str, Any]] = []
            for m in en_m:
                m_src = str(m.get("source") or "")
                m_url = str(m.get("url") or "").strip()
                if m_src == "arXiv" or "arxiv.org/abs/" in m_url:
                    continue
                cleaned_en.append(m)
                if not real_url and m_url:
                    real_url = m_url
            if not real_url:
                if row.primary_url and "arxiv.org/abs/" not in row.primary_url:
                    real_url = row.primary_url
                else:
                    real_url = f"https://scholar.google.com/scholar?q={row.id}"

            row.arxiv_id = None
            row.primary_url = real_url
            row.en_mentions_json = json.dumps(cleaned_en, ensure_ascii=False)
            new_key = f"url:{real_url}"
            if row.canonical_key != new_key:
                existing_target = session.scalar(
                    select(TechArtifact).where(TechArtifact.canonical_key == new_key)
                )
                if existing_target is not None and existing_target.id != row.id:
                    _fold_row_into_master(session, existing_target, row)
                    repaired_ids += 1
                    continue
                _rewire_foreign_canonical_keys(session, row.canonical_key, new_key)
                row.canonical_key = new_key
            repaired_ids += 1

        pub_dt = row.published_at
        if pub_dt is not None:
            pub_utc = pub_dt if pub_dt.tzinfo else pub_dt.replace(tzinfo=timezone.utc)
            if pub_utc > max_future_dt or pub_utc.year < 1990:
                recovered = infer_published_at(row.arxiv_id)
                if recovered is None:
                    ym_match = _YEAR_HINT_RE.search(f"{row.summary_text or ''} {row.en_mentions_json or ''}")
                    if ym_match:
                        recovered = datetime(int(ym_match.group(1)), 6, 1, tzinfo=timezone.utc)
                if recovered is None:
                    disc = row.discovered_at
                    if disc is not None:
                        disc_utc = disc if disc.tzinfo else disc.replace(tzinfo=timezone.utc)
                        if disc_utc <= max_future_dt:
                            recovered = disc_utc
                row.published_at = recovered or now
                repaired_dates += 1

    if repaired_ids > 0 or repaired_dates > 0:
        session.flush()
        invalidate_corpus_caches()

    return {"repaired_arxiv_ids": repaired_ids, "repaired_dates": repaired_dates}

