from __future__ import annotations

import json
import logging
import re
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Any, Callable

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.briefing import (
    build_bilingual_highlights,
    ensure_research_briefings,
    infer_moniker,
    infer_published_at,
    infer_subtopic,
    is_valid_arxiv_ym,
    synthesize_distilled_headlines,
)
from ai_deep_research.models import LineageEdge, SourceRun, TechArtifact, WorkbenchSetting
from ai_deep_research.pipeline_config import PipelineConfig, load_pipeline_config
from ai_deep_research.taxonomy import classify_and_score, load_sources_config

logger = logging.getLogger(__name__)

ARXIV_ID_RE = re.compile(
    r"(?:arxiv\.org/(?:abs|pdf|e-print|html)/|huggingface\.co/papers/|alphaxiv\.org/abs/|arXiv:\s*|10\.48550/arXiv\.)(\d{4}\.\d{4,5})(?:v\d+)?",
    re.IGNORECASE,
)
BARE_ARXIV_ID_RE = re.compile(r"^\s*(\d{4}\.\d{4,5})(?:v\d+)?\s*$")
GITHUB_REPO_RE = re.compile(r"https?://github\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)")


@dataclass
class RawCandidate:
    canonical_key: str
    title: str
    primary_url: str
    artifact_type: str = "paper"
    arxiv_id: str | None = None
    github_repo: str | None = None
    authors: str = ""
    summary_text: str = ""
    tldr_zh: str = ""
    published_at: datetime | None = None
    en_mentions: list[dict[str, Any]] = field(default_factory=list)
    zh_mentions: list[dict[str, Any]] = field(default_factory=list)
    hf_upvotes: int = 0
    hn_points: int = 0
    cited_seed_keys: list[str] = field(default_factory=list)


def extract_arxiv_id(text: str) -> str | None:
    if not text:
        return None
    m_bare = BARE_ARXIV_ID_RE.match(text)
    if m_bare:
        cand = m_bare.group(1)
        return cand if is_valid_arxiv_ym(cand) else None
    for m in ARXIV_ID_RE.finditer(text):
        cand = m.group(1)
        if is_valid_arxiv_ym(cand):
            return cand
    return None


def extract_github_repo(text: str) -> str | None:
    if not text:
        return None
    m = GITHUB_REPO_RE.search(text)
    if not m:
        return None
    repo = m.group(1).rstrip(".,);:]")
    if repo.endswith(".git"):
        repo = repo[:-4]
    return repo


def _parse_any_dt(val: str | int | float | None) -> datetime | None:
    if val is None or val == "":
        return None
    if isinstance(val, (int, float)):
        ts = float(val) / 1000.0 if float(val) > 1e11 else float(val)
        try:
            return datetime.fromtimestamp(ts, tz=timezone.utc)
        except Exception:
            return None
    s = str(val).strip()
    if re.fullmatch(r"\d{4}", s):
        return datetime(int(s), 6, 1, tzinfo=timezone.utc)
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        pass
    try:
        dt = parsedate_to_datetime(s)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _reconstruct_openalex_abstract(inv_index: dict[str, list[int]] | None) -> str:
    if not inv_index or not isinstance(inv_index, dict):
        return ""
    pos_to_word: dict[int, str] = {}
    for word, positions in inv_index.items():
        if not isinstance(positions, list):
            continue
        for pos in positions:
            if isinstance(pos, int):
                pos_to_word[pos] = word
    if not pos_to_word:
        return ""
    max_pos = min(max(pos_to_word.keys()), 600)
    return " ".join(pos_to_word[i] for i in range(max_pos + 1) if i in pos_to_word)


def get_effective_sources(session: Session) -> list[dict[str, Any]]:
    """Combine config/sources.yaml with persisted user enable/disable overrides and custom sources."""
    base_sources: list[dict[str, Any]] = [dict(s) for s in load_sources_config().get("sources", [])]

    overrides_row = session.scalar(
        select(WorkbenchSetting).where(WorkbenchSetting.key == "source_overrides")
    )
    overrides: dict[str, bool] = {}
    if overrides_row:
        try:
            overrides = json.loads(overrides_row.value_json or "{}")
        except Exception:
            overrides = {}

    custom_row = session.scalar(
        select(WorkbenchSetting).where(WorkbenchSetting.key == "custom_sources")
    )
    custom_sources: list[dict[str, Any]] = []
    if custom_row:
        try:
            custom_sources = json.loads(custom_row.value_json or "[]")
        except Exception:
            custom_sources = []

    combined = [*base_sources, *custom_sources]
    for src in combined:
        sid = src["id"]
        if sid in overrides:
            src["enabled"] = bool(overrides[sid])
    return combined


def fetch_arxiv_metadata(arxiv_id: str, client: httpx.Client | None = None) -> RawCandidate | None:
    """Fetch single arXiv paper metadata by ID."""
    clean_id = extract_arxiv_id(arxiv_id) or arxiv_id.strip()
    url = f"https://export.arxiv.org/api/query?id_list={clean_id}"
    close_client = False
    if client is None:
        client = httpx.Client(timeout=20.0, follow_redirects=True)
        close_client = True
    try:
        resp = client.get(url)
        resp.raise_for_status()
        ns = {"atom": "http://www.w3.org/2005/Atom"}
        root = ET.fromstring(resp.text)
        entry = root.find("atom:entry", ns)
        if entry is None:
            return None
        title = " ".join((entry.findtext("atom:title", "", ns) or "").split())
        summary = " ".join((entry.findtext("atom:summary", "", ns) or "").split())
        authors = ", ".join(
            (a.findtext("atom:name", "", ns) or "").strip()
            for a in entry.findall("atom:author", ns)
            if (a.findtext("atom:name", "", ns) or "").strip()
        )
        published = _parse_any_dt(entry.findtext("atom:published", None, ns))
        github_repo = extract_github_repo(summary)
        primary_url = f"https://arxiv.org/abs/{clean_id}"
        en_mentions = [{"source": "arXiv", "url": primary_url, "label": f"arXiv:{clean_id}"}]
        if github_repo:
            en_mentions.append({"source": "GitHub", "url": f"https://github.com/{github_repo}", "label": github_repo})
        return RawCandidate(
            canonical_key=f"arxiv:{clean_id}",
            title=title or f"arXiv:{clean_id}",
            primary_url=primary_url,
            artifact_type="paper",
            arxiv_id=clean_id,
            github_repo=github_repo,
            authors=authors,
            summary_text=summary,
            published_at=published,
            en_mentions=en_mentions,
        )
    except Exception as exc:
        logger.warning("Failed to fetch arXiv metadata for %s: %s", clean_id, exc)
        return None
    finally:
        if close_client:
            client.close()


def _ingest_arxiv(
    client: httpx.Client,
    src: dict[str, Any],
    *,
    max_results: int = 150,
    page_size: int = 75,
    cursor_state: dict[str, int] | None = None,
    enable_backfill: bool = True,
) -> list[RawCandidate]:
    """
    Paginated dual-window arXiv harvester:
    - Always sweeps fresh head (start=0) so newly submitted papers land immediately;
    - Advances a persistent `arxiv_offset` cursor across historical 2023–2026 pages so repeated
      harvests continuously expand corpus breadth instead of re-fetching identical top results.
    """
    cats = src.get("categories") or ["cs.LG", "cs.AI", "cs.CL", "cs.NE"]
    terms = src.get("query_terms") or [
        "test-time",
        "neural memory",
        "linear attention",
        "latent reasoning",
        "recurrent depth",
        "world model",
        "continual learning",
        "plasticity",
        "verifiable",
        "self-improving",
    ]
    cat_clause = " OR ".join(f"cat:{c}" for c in cats)
    term_clause = " OR ".join(f'all:"{t}"' for t in terms[:12])
    query = f"({cat_clause}) AND ({term_clause})"

    candidates: list[RawCandidate] = []
    seen_ids: set[str] = set()
    ns = {"atom": "http://www.w3.org/2005/Atom"}
    eff_page = max(10, min(100, page_size, max_results))

    saved_offset = int((cursor_state or {}).get("arxiv_offset", 0) or 0)
    use_dual_window = bool(enable_backfill and cursor_state is not None and saved_offset > 0)

    def _fetch_window(start_offset: int, budget: int) -> tuple[int, bool]:
        cur = start_offset
        fetched_entries = 0
        exhausted = False
        while fetched_entries < budget:
            batch_size = min(eff_page, budget - fetched_entries)
            resp = client.get(
                "https://export.arxiv.org/api/query",
                params={
                    "search_query": query,
                    "sortBy": "submittedDate",
                    "sortOrder": "descending",
                    "start": cur,
                    "max_results": batch_size,
                },
            )
            resp.raise_for_status()
            root = ET.fromstring(resp.text)
            entries = root.findall("atom:entry", ns)
            if not entries:
                exhausted = True
                break

            for entry in entries:
                raw_id = entry.findtext("atom:id", "", ns) or ""
                aid = extract_arxiv_id(raw_id)
                if not aid or aid in seen_ids:
                    continue
                seen_ids.add(aid)
                title = " ".join((entry.findtext("atom:title", "", ns) or "").split())
                summary = " ".join((entry.findtext("atom:summary", "", ns) or "").split())
                authors = ", ".join(
                    (a.findtext("atom:name", "", ns) or "").strip()
                    for a in entry.findall("atom:author", ns)
                    if (a.findtext("atom:name", "", ns) or "").strip()
                )
                published = _parse_any_dt(entry.findtext("atom:published", None, ns))
                github_repo = extract_github_repo(summary)
                primary_url = f"https://arxiv.org/abs/{aid}"
                mentions = [{"source": "arXiv", "url": primary_url, "label": f"arXiv:{aid}"}]
                if github_repo:
                    mentions.append({"source": "GitHub", "url": f"https://github.com/{github_repo}", "label": github_repo})
                candidates.append(
                    RawCandidate(
                        canonical_key=f"arxiv:{aid}",
                        title=title,
                        primary_url=primary_url,
                        artifact_type="paper",
                        arxiv_id=aid,
                        github_repo=github_repo,
                        authors=authors,
                        summary_text=summary,
                        published_at=published,
                        en_mentions=mentions,
                    )
                )
            fetched_entries += len(entries)
            cur += len(entries)
            if len(entries) < batch_size:
                exhausted = True
                break
        return cur, exhausted

    if use_dual_window:
        head_budget = max(15, max_results // 3)
        backfill_budget = max(15, max_results - head_budget)
        _fetch_window(0, head_budget)
        next_off, hit_end = _fetch_window(saved_offset, backfill_budget)
        if cursor_state is not None:
            cursor_state["arxiv_offset"] = 0 if (hit_end or next_off >= 2400) else next_off
    else:
        next_off, hit_end = _fetch_window(0, max_results)
        if cursor_state is not None and enable_backfill:
            cursor_state["arxiv_offset"] = 0 if hit_end else next_off

    return candidates


def _ingest_openalex_works(
    client: httpx.Client,
    src: dict[str, Any],
    *,
    per_query: int = 60,
    cursor_state: dict[str, int] | None = None,
    enable_backfill: bool = True,
) -> list[RawCandidate]:
    """High-throughput keyless OpenAlex Works harvester with stateful page backfill."""
    queries = src.get("queries") or [
        "test-time training neural memory",
        "linear attention state space model",
        "reinforcement learning verifiable reasoning",
    ]
    candidates: list[RawCandidate] = []
    seen_keys: set[str] = set()

    saved_page = max(1, int((cursor_state or {}).get("oa_page", 1) or 1))
    use_backfill = bool(enable_backfill and cursor_state is not None and saved_page > 1)
    any_backfill_results = False

    for q in queries:
        pages_to_fetch: list[tuple[int, int]] = (
            [(1, max(12, per_query // 3)), (saved_page, max(15, per_query - per_query // 3))]
            if use_backfill
            else [(1, min(100, per_query))]
        )
        for page_num, page_limit in pages_to_fetch:
            try:
                resp = client.get(
                    "https://api.openalex.org/works",
                    params={
                        "search": q,
                        "filter": "from_publication_date:2023-01-01,has_abstract:true",
                        "sort": "publication_date:desc",
                        "per-page": min(100, page_limit),
                        "page": page_num,
                    },
                )
                if resp.status_code != 200:
                    continue
                results = resp.json().get("results") or []
                if page_num == saved_page and results:
                    any_backfill_results = True
                for w in results:
                    title = " ".join(str(w.get("title") or "").split())
                    abstract = _reconstruct_openalex_abstract(w.get("abstract_inverted_index"))
                    if not title or len(abstract) < 40:
                        continue

                    ids_obj = w.get("ids") or {}
                    doi = str(w.get("doi") or ids_obj.get("doi") or "")
                    oa_url = str(w.get("id") or "")
                    loc_url = str(((w.get("primary_location") or {}).get("landing_page_url")) or doi or oa_url)
                    aid = extract_arxiv_id(f"{doi} {loc_url}")

                    canonical_key = f"arxiv:{aid}" if aid else (f"url:{loc_url}" if loc_url else "")
                    if not canonical_key or canonical_key in seen_keys:
                        continue
                    seen_keys.add(canonical_key)

                    authors = ", ".join(
                        ((au.get("author") or {}).get("display_name") or "")
                        for au in (w.get("authorships") or [])[:8]
                        if (au.get("author") or {}).get("display_name")
                    )
                    cited_by = int(w.get("cited_by_count") or 0)
                    pub_dt = _parse_any_dt(w.get("publication_date")) or infer_published_at(aid)
                    primary_url = f"https://arxiv.org/abs/{aid}" if aid else loc_url
                    gh_repo = extract_github_repo(abstract)

                    mentions = [{"source": "OpenAlex", "url": oa_url or primary_url, "label": f"OpenAlex · {cited_by} cites"}]
                    if aid:
                        mentions.append({"source": "arXiv", "url": primary_url, "label": f"arXiv:{aid}"})
                    if gh_repo:
                        mentions.append({"source": "GitHub", "url": f"https://github.com/{gh_repo}", "label": gh_repo})

                    candidates.append(
                        RawCandidate(
                            canonical_key=canonical_key,
                            title=title,
                            primary_url=primary_url,
                            artifact_type="paper",
                            arxiv_id=aid,
                            github_repo=gh_repo,
                            authors=authors,
                            summary_text=abstract,
                            published_at=pub_dt,
                            en_mentions=mentions,
                        )
                    )
            except Exception as exc:
                logger.debug("OpenAlex query '%s' (page %d) skipped: %s", q, page_num, exc)

    if cursor_state is not None and enable_backfill:
        if not use_backfill:
            cursor_state["oa_page"] = 2
        else:
            cursor_state["oa_page"] = 2 if (not any_backfill_results or saved_page >= 12) else (saved_page + 1)
    return candidates


def _ingest_openalex_seed_citations(
    client: httpx.Client,
    src: dict[str, Any],
    *,
    per_seed: int = 12,
) -> list[RawCandidate]:
    """OpenAlex Forward-Citation snowball harvester via seed DOIs."""
    seed_dois = src.get("seed_dois") or [
        "10.48550/arXiv.2312.00752",
        "10.48550/arXiv.2407.04620",
        "10.48550/arXiv.2306.13812",
    ]
    candidates: list[RawCandidate] = []
    seen: set[str] = set()

    for doi in seed_dois:
        seed_aid = extract_arxiv_id(doi)
        try:
            seed_resp = client.get(f"https://api.openalex.org/works/https://doi.org/{doi}")
            if seed_resp.status_code != 200:
                continue
            oa_id = str(seed_resp.json().get("id") or "").rsplit("/", 1)[-1]
            if not oa_id:
                continue
            c_resp = client.get(
                "https://api.openalex.org/works",
                params={
                    "filter": f"cites:{oa_id},has_abstract:true",
                    "sort": "publication_date:desc",
                    "per-page": min(50, per_seed),
                },
            )
            if c_resp.status_code != 200:
                continue
            for w in c_resp.json().get("results") or []:
                title = " ".join(str(w.get("title") or "").split())
                abstract = _reconstruct_openalex_abstract(w.get("abstract_inverted_index"))
                if not title or len(abstract) < 40:
                    continue
                w_doi = str(w.get("doi") or "")
                loc_url = str(((w.get("primary_location") or {}).get("landing_page_url")) or w_doi or w.get("id") or "")
                aid = extract_arxiv_id(f"{w_doi} {loc_url}")
                key = f"arxiv:{aid}" if aid else (f"url:{loc_url}" if loc_url else "")
                if not key or key in seen:
                    continue
                seen.add(key)
                authors = ", ".join(
                    ((au.get("author") or {}).get("display_name") or "")
                    for au in (w.get("authorships") or [])[:8]
                    if (au.get("author") or {}).get("display_name")
                )
                pub_dt = _parse_any_dt(w.get("publication_date")) or infer_published_at(aid)
                primary_url = f"https://arxiv.org/abs/{aid}" if aid else loc_url
                mentions = [{"source": "OpenAlex", "url": str(w.get("id") or primary_url), "label": f"Cites {seed_aid or oa_id}"}]
                if aid:
                    mentions.append({"source": "arXiv", "url": primary_url, "label": f"arXiv:{aid}"})
                candidates.append(
                    RawCandidate(
                        canonical_key=key,
                        title=title,
                        primary_url=primary_url,
                        artifact_type="paper",
                        arxiv_id=aid,
                        github_repo=extract_github_repo(abstract),
                        authors=authors,
                        summary_text=abstract,
                        published_at=pub_dt,
                        en_mentions=mentions,
                        cited_seed_keys=[f"arxiv:{seed_aid}"] if seed_aid else [],
                    )
                )
        except Exception as exc:
            logger.debug("OpenAlex citation snowball skipped for %s: %s", doi, exc)
    return candidates


def _ingest_dblp_venues(
    client: httpx.Client,
    src: dict[str, Any],
    *,
    per_query: int = 40,
    cursor_state: dict[str, int] | None = None,
    enable_backfill: bool = True,
) -> list[RawCandidate]:
    """Fast DBLP Computer Science Bibliography JSON API harvester with offset backfill."""
    queries = src.get("queries") or [
        "state space attention",
        "continual learning plasticity",
        "world model reinforcement",
    ]
    candidates: list[RawCandidate] = []
    seen: set[str] = set()

    saved_offset = max(0, int((cursor_state or {}).get("dblp_offset", 0) or 0))
    use_backfill = bool(enable_backfill and cursor_state is not None and saved_offset > 0)
    any_backfill_hits = False

    for q in queries:
        windows = (
            [(0, max(10, per_query // 3)), (saved_offset, max(12, per_query - per_query // 3))]
            if use_backfill
            else [(0, min(80, per_query))]
        )
        for f_off, h_lim in windows:
            try:
                resp = client.get(
                    "https://dblp.org/search/publ/api",
                    params={"q": q, "format": "json", "h": min(80, h_lim), "f": f_off},
                )
                if resp.status_code != 200:
                    continue
                hits = (((resp.json().get("result") or {}).get("hits") or {}).get("hit")) or []
                if f_off == saved_offset and hits:
                    any_backfill_hits = True
                for h in hits:
                    info = h.get("info") or {}
                    title = " ".join(str(info.get("title") or "").rstrip(".").split())
                    year_str = str(info.get("year") or "")
                    if not title or (year_str.isdigit() and int(year_str) < 2022):
                        continue
                    ee = info.get("ee")
                    ee_url = ee[0] if isinstance(ee, list) and ee else str(ee or info.get("url") or "")
                    venue = str(info.get("venue") or "DBLP")
                    aid = extract_arxiv_id(f"{ee_url} {info.get('volume') or ''}")
                    key = f"arxiv:{aid}" if aid else (f"url:{ee_url}" if ee_url else "")
                    if not key or key in seen:
                        continue
                    seen.add(key)

                    raw_authors = (info.get("authors") or {}).get("author") or []
                    if isinstance(raw_authors, dict):
                        raw_authors = [raw_authors]
                    authors = ", ".join(
                        (a.get("text") if isinstance(a, dict) else str(a))
                        for a in raw_authors[:8]
                    )
                    primary_url = f"https://arxiv.org/abs/{aid}" if aid else ee_url
                    pub_dt = infer_published_at(aid) or _parse_any_dt(year_str)
                    summary = f"Published in {venue} ({year_str}). {title}. Authors: {authors}."
                    mentions = [{"source": "DBLP", "url": str(info.get("url") or primary_url), "label": f"{venue} {year_str}"[:26]}]
                    if aid:
                        mentions.append({"source": "arXiv", "url": primary_url, "label": f"arXiv:{aid}"})
                    candidates.append(
                        RawCandidate(
                            canonical_key=key,
                            title=title,
                            primary_url=primary_url,
                            artifact_type="paper",
                            arxiv_id=aid,
                            authors=authors,
                            summary_text=summary,
                            published_at=pub_dt,
                            en_mentions=mentions,
                        )
                    )
            except Exception as exc:
                logger.debug("DBLP query '%s' (f=%d) skipped: %s", q, f_off, exc)

    if cursor_state is not None and enable_backfill:
        step = max(12, per_query - (per_query // 3 if use_backfill else 0))
        next_off = saved_offset + step
        cursor_state["dblp_offset"] = 0 if (use_backfill and (not any_backfill_hits or next_off >= 400)) else next_off
    return candidates


def _ingest_s2_search(
    client: httpx.Client,
    src: dict[str, Any],
    *,
    per_query: int = 30,
    cursor_state: dict[str, int] | None = None,
    enable_backfill: bool = True,
) -> list[RawCandidate]:
    """Semantic Scholar Graph keyword search harvester with offset backfill."""
    queries = src.get("queries") or ["test time training fast weights", "muon shampoo optimizer"]
    candidates: list[RawCandidate] = []
    seen: set[str] = set()

    saved_offset = max(0, int((cursor_state or {}).get("s2_offset", 0) or 0))
    use_backfill = bool(enable_backfill and cursor_state is not None and saved_offset > 0)
    any_backfill_hits = False

    for q in queries:
        windows = (
            [(0, max(8, per_query // 3)), (saved_offset, max(10, per_query - per_query // 3))]
            if use_backfill
            else [(0, min(50, per_query))]
        )
        for off, lim in windows:
            try:
                resp = client.get(
                    "https://api.semanticscholar.org/graph/v1/paper/search",
                    params={
                        "query": q,
                        "year": "2023-",
                        "fields": "title,abstract,externalIds,authors,publicationDate,citationCount,url",
                        "offset": off,
                        "limit": min(50, lim),
                    },
                )
                if resp.status_code != 200:
                    continue
                rows = resp.json().get("data") or []
                if off == saved_offset and rows:
                    any_backfill_hits = True
                for p in rows:
                    title = " ".join(str(p.get("title") or "").split())
                    abstract = " ".join(str(p.get("abstract") or "").split())
                    if not title or len(abstract) < 40:
                        continue
                    ext = p.get("externalIds") or {}
                    aid = extract_arxiv_id(str(ext.get("ArXiv") or ""))
                    s2_url = str(p.get("url") or "")
                    key = f"arxiv:{aid}" if aid else (f"url:{s2_url}" if s2_url else "")
                    if not key or key in seen:
                        continue
                    seen.add(key)
                    authors = ", ".join(a.get("name", "") for a in (p.get("authors") or [])[:8] if a.get("name"))
                    pub_dt = _parse_any_dt(p.get("publicationDate")) or infer_published_at(aid)
                    primary_url = f"https://arxiv.org/abs/{aid}" if aid else s2_url
                    cites = int(p.get("citationCount") or 0)
                    mentions = [{"source": "Semantic Scholar", "url": s2_url or primary_url, "label": f"S2 · {cites} cites"}]
                    if aid:
                        mentions.append({"source": "arXiv", "url": primary_url, "label": f"arXiv:{aid}"})
                    candidates.append(
                        RawCandidate(
                            canonical_key=key,
                            title=title,
                            primary_url=primary_url,
                            artifact_type="paper",
                            arxiv_id=aid,
                            github_repo=extract_github_repo(abstract),
                            authors=authors,
                            summary_text=abstract,
                            published_at=pub_dt,
                            en_mentions=mentions,
                        )
                    )
            except Exception as exc:
                logger.debug("S2 search '%s' (offset=%d) skipped: %s", q, off, exc)

    if cursor_state is not None and enable_backfill:
        step = max(10, per_query - (per_query // 3 if use_backfill else 0))
        next_off = saved_offset + step
        cursor_state["s2_offset"] = 0 if (use_backfill and (not any_backfill_hits or next_off >= 300)) else next_off
    return candidates


def _ingest_hf_daily_papers(
    client: httpx.Client,
    *,
    per_day_limit: int = 50,
    backfill_weeks: int = 16,
    cursor_state: dict[str, int] | None = None,
    enable_backfill: bool = True,
) -> list[RawCandidate]:
    """
    Ingest today's HF Daily Papers plus multi-week historical weekday slices, advancing
    `hf_week_cursor` across up to 52 weeks (1 full year of community-curated arXiv papers).
    """
    urls = ["https://huggingface.co/api/daily_papers"]
    today = datetime.now(timezone.utc).date()

    saved_week = max(0, int((cursor_state or {}).get("hf_week_cursor", 0) or 0))
    # Always include the latest 2 weeks for fresh momentum
    recent_weeks = min(2, max(1, backfill_weeks))
    for w in range(1, recent_weeks + 1):
        d = today - timedelta(days=w * 7)
        if d.weekday() >= 5:
            d -= timedelta(days=d.weekday() - 4)
        urls.append(f"https://huggingface.co/api/daily_papers?date={d.isoformat()}")

    start_w = max(recent_weeks + 1, saved_week + 1) if (enable_backfill and saved_week > 0) else (recent_weeks + 1)
    span_w = max(0, backfill_weeks - recent_weeks)
    for w in range(start_w, start_w + span_w):
        base_day = today - timedelta(days=w * 7)
        if base_day.weekday() >= 5:
            base_day -= timedelta(days=base_day.weekday() - 4)
        urls.append(f"https://huggingface.co/api/daily_papers?date={base_day.isoformat()}")
        # In production sweeps (backfill_weeks >= 10), sample a second mid-week day per week for 2x recall
        if backfill_weeks >= 10:
            mid_day = base_day - timedelta(days=2 if base_day.weekday() >= 2 else -2)
            urls.append(f"https://huggingface.co/api/daily_papers?date={mid_day.isoformat()}")

    if cursor_state is not None and enable_backfill:
        next_week = start_w + span_w - 1
        cursor_state["hf_week_cursor"] = 0 if next_week >= 52 else next_week

    candidates: list[RawCandidate] = []
    seen: set[str] = set()

    for url in list(dict.fromkeys(urls)):
        try:
            resp = client.get(url)
            if resp.status_code != 200:
                continue
            data = resp.json()
            if not isinstance(data, list):
                continue
            for item in data[:per_day_limit]:
                paper = item.get("paper") or {}
                aid = extract_arxiv_id(str(paper.get("id", "")))
                if not aid or aid in seen:
                    continue
                seen.add(aid)
                title = " ".join((paper.get("title") or item.get("title") or "").split())
                summary = " ".join((paper.get("summary") or item.get("summary") or "").split())
                upvotes = int(paper.get("upvotes") or 0)
                authors = ", ".join(a.get("name", "") for a in (paper.get("authors") or []) if a.get("name"))
                github_repo = extract_github_repo(summary) or extract_github_repo(str(paper.get("githubRepo", "")))
                primary_url = f"https://arxiv.org/abs/{aid}"
                hf_url = f"https://huggingface.co/papers/{aid}"
                mentions = [
                    {"source": "HF Papers", "url": hf_url, "label": f"HF ▲{upvotes}"},
                    {"source": "arXiv", "url": primary_url, "label": f"arXiv:{aid}"},
                ]
                if github_repo:
                    mentions.append({"source": "GitHub", "url": f"https://github.com/{github_repo}", "label": github_repo})
                candidates.append(
                    RawCandidate(
                        canonical_key=f"arxiv:{aid}",
                        title=title,
                        primary_url=primary_url,
                        artifact_type="paper",
                        arxiv_id=aid,
                        github_repo=github_repo,
                        authors=authors,
                        summary_text=summary,
                        published_at=_parse_any_dt(paper.get("publishedAt")),
                        en_mentions=mentions,
                        hf_upvotes=upvotes,
                    )
                )
        except Exception as exc:
            logger.debug("HF papers fetch skipped (%s): %s", url, exc)
    return candidates


def _ingest_openreview(
    client: httpx.Client,
    src: dict[str, Any],
    *,
    limit_per_query: int = 24,
    cursor_state: dict[str, int] | None = None,
    enable_backfill: bool = True,
) -> list[RawCandidate]:
    """Actively discover high-signal conference submissions across OpenReview with offset backfill."""
    queries = src.get("queries") or [
        "test-time memory",
        "linear attention delta",
        "matrix orthogonal optimizer",
        "loss of plasticity continual",
    ]
    candidates: list[RawCandidate] = []
    seen_forums: set[str] = set()

    saved_offset = max(0, int((cursor_state or {}).get("or_offset", 0) or 0))
    use_backfill = bool(enable_backfill and cursor_state is not None and saved_offset > 0)
    any_backfill_hits = False

    for q in queries:
        windows = (
            [(0, max(6, limit_per_query // 3)), (saved_offset, max(8, limit_per_query - limit_per_query // 3))]
            if use_backfill
            else [(0, limit_per_query)]
        )
        for off, lim in windows:
            try:
                resp = client.get(
                    "https://api2.openreview.net/notes/search",
                    params={
                        "term": q,
                        "content": "all",
                        "group": "all",
                        "source": "forum",
                        "offset": off,
                        "limit": lim,
                    },
                )
                if resp.status_code != 200:
                    continue
                notes = resp.json().get("notes") or []
                if off == saved_offset and notes:
                    any_backfill_hits = True
                for note in notes:
                    forum_id = str(note.get("forum") or note.get("id") or "").strip()
                    if not forum_id or forum_id in seen_forums:
                        continue
                    seen_forums.add(forum_id)
                    content = note.get("content") or {}

                    def _val(field_name: str) -> Any:
                        obj = content.get(field_name)
                        return obj.get("value") if isinstance(obj, dict) else obj

                    title = " ".join(str(_val("title") or "").split())
                    abstract = " ".join(str(_val("abstract") or "").split())
                    if not title or len(abstract) < 40:
                        continue

                    raw_authors = _val("authors")
                    authors = ", ".join(raw_authors[:8]) if isinstance(raw_authors, list) else str(raw_authors or "")
                    venue = str(_val("venue") or "OpenReview")
                    forum_url = f"https://openreview.net/forum?id={forum_id}"

                    aid = extract_arxiv_id(f"{abstract} {_val('TLDR') or ''} {_val('pdf') or ''}")
                    gh_repo = extract_github_repo(f"{abstract} {_val('code') or ''}")
                    canonical_key = f"arxiv:{aid}" if aid else f"url:{forum_url}"
                    primary_url = f"https://arxiv.org/abs/{aid}" if aid else forum_url
                    pub_dt = _parse_any_dt(note.get("pdate") or note.get("cdate"))

                    mentions = [{"source": "OpenReview", "url": forum_url, "label": venue[:28]}]
                    if aid:
                        mentions.append({"source": "arXiv", "url": primary_url, "label": f"arXiv:{aid}"})
                    candidates.append(
                        RawCandidate(
                            canonical_key=canonical_key,
                            title=title,
                            primary_url=primary_url,
                            artifact_type="paper",
                            arxiv_id=aid,
                            github_repo=gh_repo,
                            authors=authors,
                            summary_text=abstract,
                            published_at=pub_dt,
                            en_mentions=mentions,
                        )
                    )
            except Exception as exc:
                logger.debug("OpenReview query '%s' (offset=%d) failed: %s", q, off, exc)

    if cursor_state is not None and enable_backfill:
        step = max(8, limit_per_query - (limit_per_query // 3 if use_backfill else 0))
        next_off = saved_offset + step
        cursor_state["or_offset"] = 0 if (use_backfill and (not any_backfill_hits or next_off >= 240)) else next_off
    return candidates


def _ingest_s2_seed_citations(
    client: httpx.Client,
    src: dict[str, Any],
    *,
    per_seed: int = 8,
) -> list[RawCandidate]:
    """Forward-Citation Radar across all configured foundational seed arXiv IDs."""
    seed_ids = src.get("seed_arxiv_ids") or [
        "2501.00663",
        "2407.04620",
        "2502.16982",
        "2501.12948",
        "2306.13812",
    ]
    candidates: list[RawCandidate] = []
    seen: set[str] = set()

    for seed_aid in seed_ids:
        url = f"https://api.semanticscholar.org/graph/v1/paper/ARXIV:{seed_aid}/citations"
        try:
            resp = client.get(
                url,
                params={
                    "fields": "title,abstract,externalIds,authors,publicationDate,year,citationCount,url",
                    "limit": min(100, per_seed * 2),
                },
            )
            if resp.status_code != 200:
                continue
            rows = resp.json().get("data") or []
            added_for_seed = 0
            for entry in rows:
                citing = entry.get("citingPaper") or {}
                ext = citing.get("externalIds") or {}
                aid = extract_arxiv_id(str(ext.get("ArXiv") or ""))
                title = " ".join(str(citing.get("title") or "").split())
                abstract = " ".join(str(citing.get("abstract") or "").split())
                if not title or len(abstract) < 40:
                    continue
                s2_url = str(citing.get("url") or "")
                key = f"arxiv:{aid}" if aid else (f"url:{s2_url}" if s2_url else "")
                if not key or key in seen:
                    continue
                seen.add(key)

                authors = ", ".join(
                    a.get("name", "") for a in (citing.get("authors") or [])[:8] if a.get("name")
                )
                pub_dt = _parse_any_dt(citing.get("publicationDate")) or infer_published_at(aid)
                primary_url = f"https://arxiv.org/abs/{aid}" if aid else s2_url
                gh_repo = extract_github_repo(abstract)

                mentions = [{"source": "Semantic Scholar", "url": s2_url or primary_url, "label": f"Cites {seed_aid}"}]
                if aid:
                    mentions.append({"source": "arXiv", "url": primary_url, "label": f"arXiv:{aid}"})

                candidates.append(
                    RawCandidate(
                        canonical_key=key,
                        title=title,
                        primary_url=primary_url,
                        artifact_type="paper",
                        arxiv_id=aid,
                        github_repo=gh_repo,
                        authors=authors,
                        summary_text=abstract,
                        published_at=pub_dt,
                        en_mentions=mentions,
                        cited_seed_keys=[f"arxiv:{seed_aid}"],
                    )
                )
                added_for_seed += 1
                if added_for_seed >= per_seed:
                    break
        except Exception as exc:
            logger.debug("S2 forward citations skipped for %s: %s", seed_aid, exc)
    return candidates


def _ingest_github_repos(
    client: httpx.Client,
    src: dict[str, Any],
    *,
    per_query: int = 5,
) -> list[RawCandidate]:
    """Discover emerging PyTorch/JAX/Triton fundamental research repositories on GitHub."""
    queries = src.get("queries") or [
        "test-time-training language:Python",
        "muon optimizer language:Python",
        "grpo rlvr language:Python",
    ]
    cutoff = (datetime.now(timezone.utc) - timedelta(days=180)).strftime("%Y-%m-%d")
    candidates: list[RawCandidate] = []
    seen_repos: set[str] = set()

    for q in queries:
        try:
            resp = client.get(
                "https://api.github.com/search/repositories",
                params={"q": f"{q} pushed:>={cutoff} stars:>=15", "sort": "stars", "order": "desc", "per_page": per_query},
                headers={"Accept": "application/vnd.github+json"},
            )
            if resp.status_code != 200:
                continue
            for repo in resp.json().get("items") or []:
                full_name = str(repo.get("full_name") or "").strip()
                if not full_name or full_name in seen_repos:
                    continue
                seen_repos.add(full_name)
                desc = " ".join(str(repo.get("description") or "").split())
                if len(desc) < 15:
                    continue
                html_url = str(repo.get("html_url") or f"https://github.com/{full_name}")
                stars = int(repo.get("stargazers_count") or 0)
                aid = extract_arxiv_id(desc)
                key = f"arxiv:{aid}" if aid else f"repo:{full_name}"
                primary_url = f"https://arxiv.org/abs/{aid}" if aid else html_url
                pub_dt = _parse_any_dt(repo.get("created_at"))

                candidates.append(
                    RawCandidate(
                        canonical_key=key,
                        title=f"{full_name}: {desc[:90]}",
                        primary_url=primary_url,
                        artifact_type="paper" if aid else "repo",
                        arxiv_id=aid,
                        github_repo=full_name,
                        authors=str((repo.get("owner") or {}).get("login") or ""),
                        summary_text=desc,
                        published_at=pub_dt,
                        en_mentions=[{"source": "GitHub", "url": html_url, "label": f"★{stars} {full_name}"}],
                    )
                )
        except Exception as exc:
            logger.debug("GitHub repo search failed (%s): %s", q, exc)
    return candidates


def _ingest_rss_feed(
    client: httpx.Client,
    src: dict[str, Any],
    *,
    limit: int = 15,
) -> list[RawCandidate]:
    """Universal RSS 2.0 + Atom XML parser for Frontier Lab Blogs & Chinese Research Feeds."""
    feed_url = src["url"]
    lang = src.get("lang", "en")
    source_label = src.get("name_en" if lang == "en" else "name", src["name"]).split("(")[0].strip()

    resp = client.get(feed_url)
    resp.raise_for_status()
    root = ET.fromstring(resp.text)

    candidates: list[RawCandidate] = []
    items = root.findall(".//item")
    if items:
        for item in items[:limit]:
            title = " ".join((item.findtext("title") or "").split())
            link = (item.findtext("link") or "").strip()
            desc = (
                item.findtext("description")
                or item.findtext("{http://purl.org/rss/1.0/modules/content/}encoded")
                or ""
            )
            pub_raw = item.findtext("pubDate") or item.findtext("{http://purl.org/dc/elements/1.1/}date")
            author = item.findtext("author") or item.findtext("{http://purl.org/dc/elements/1.1/}creator") or source_label
            if not title or not link:
                continue
            plain = " ".join(re.sub(r"<[^>]+>", " ", desc).split())
            aid = extract_arxiv_id(f"{title} {link} {desc}")
            gh_repo = extract_github_repo(desc)
            key = f"arxiv:{aid}" if aid else f"url:{link}"
            mention = {"source": source_label, "url": link, "label": f"{source_label} · {title[:22]}"}

            candidates.append(
                RawCandidate(
                    canonical_key=key,
                    title=title,
                    primary_url=f"https://arxiv.org/abs/{aid}" if aid else link,
                    artifact_type="paper" if aid else "blog",
                    arxiv_id=aid,
                    github_repo=gh_repo,
                    authors=author,
                    summary_text=plain[:900] or title,
                    tldr_zh=(f"{source_label}：{plain[:180]}" if lang == "zh" and plain else ""),
                    published_at=_parse_any_dt(pub_raw),
                    en_mentions=[mention] if lang != "zh" else [],
                    zh_mentions=[mention] if lang == "zh" else [],
                )
            )
        return candidates

    ns = {"atom": "http://www.w3.org/2005/Atom"}
    entries = root.findall("atom:entry", ns) or root.findall(".//{http://www.w3.org/2005/Atom}entry")
    for entry in entries[:limit]:
        title = " ".join((entry.findtext("atom:title", "", ns) or "").split())
        link_el = entry.find("atom:link[@rel='alternate']", ns) or entry.find("atom:link", ns)
        link = (link_el.attrib.get("href", "") if link_el is not None else "").strip()
        summary = entry.findtext("atom:summary", "", ns) or entry.findtext("atom:content", "", ns) or ""
        pub_raw = entry.findtext("atom:published", None, ns) or entry.findtext("atom:updated", None, ns)
        if not title or not link:
            continue
        plain = " ".join(re.sub(r"<[^>]+>", " ", summary).split())
        aid = extract_arxiv_id(f"{title} {link} {summary}")
        gh_repo = extract_github_repo(summary)
        key = f"arxiv:{aid}" if aid else f"url:{link}"
        mention = {"source": source_label, "url": link, "label": f"{source_label} · {title[:22]}"}

        candidates.append(
            RawCandidate(
                canonical_key=key,
                title=title,
                primary_url=f"https://arxiv.org/abs/{aid}" if aid else link,
                artifact_type="paper" if aid else "blog",
                arxiv_id=aid,
                github_repo=gh_repo,
                authors=source_label,
                summary_text=plain[:900] or title,
                tldr_zh=(f"{source_label}：{plain[:180]}" if lang == "zh" and plain else ""),
                published_at=_parse_any_dt(pub_raw),
                en_mentions=[mention] if lang != "zh" else [],
                zh_mentions=[mention] if lang == "zh" else [],
            )
        )
    return candidates


def _ingest_hn(client: httpx.Client, src: dict[str, Any], *, limit: int = 15) -> list[RawCandidate]:
    queries = src.get("queries") or ["arxiv.org"]
    candidates: list[RawCandidate] = []
    seen: set[str] = set()
    for q in queries:
        try:
            resp = client.get(
                "https://hn.algolia.com/api/v1/search_by_date",
                params={"query": q, "tags": "story", "hitsPerPage": limit},
            )
            if resp.status_code != 200:
                continue
            for h in resp.json().get("hits", []):
                url = h.get("url") or ""
                title = (h.get("title") or "").strip()
                aid = extract_arxiv_id(url) or extract_arxiv_id(title)
                if not aid or aid in seen:
                    continue
                seen.add(aid)
                points = int(h.get("points") or 0)
                hn_url = f"https://news.ycombinator.com/item?id={h.get('objectID', '')}"
                candidates.append(
                    RawCandidate(
                        canonical_key=f"arxiv:{aid}",
                        title=title,
                        primary_url=f"https://arxiv.org/abs/{aid}",
                        artifact_type="paper",
                        arxiv_id=aid,
                        summary_text=title,
                        published_at=_parse_any_dt(h.get("created_at")),
                        en_mentions=[{"source": "HN", "url": hn_url, "label": f"HN ▲{points}"}],
                        hn_points=points,
                    )
                )
        except Exception as exc:
            logger.debug("HN query '%s' skipped: %s", q, exc)
    return candidates


def _merge_mentions(existing_json: str, incoming: list[dict[str, Any]]) -> str:
    try:
        current: list[dict[str, Any]] = json.loads(existing_json or "[]")
    except Exception:
        current = []
    seen = {m.get("url") for m in current if m.get("url")}
    for m in incoming:
        if m.get("url") and m["url"] not in seen:
            current.append(m)
            seen.add(m["url"])
    return json.dumps(current, ensure_ascii=False)


import threading as _rl_threading

_DOMAIN_LOCKS: dict[str, _rl_threading.Lock] = {}
_DOMAIN_LAST_TS: dict[str, float] = {}
_GLOBAL_RL_LOCK = _rl_threading.Lock()


class PoliteRateLimitedTransport(httpx.BaseTransport):
    """
    Production HTTP transport enforcing:
      1. Per-domain polite spacing across concurrent harvester threads
      2. Automatic OpenAlex Polite Pool `mailto`, Semantic Scholar `x-api-key`, and GitHub `Bearer` headers
      3. Automatic `429` / `503` `Retry-After` exponential backoff (strictly respecting rate limits)
    """

    def __init__(self) -> None:
        from ai_deep_research.config import Settings

        self._inner = httpx.HTTPTransport(retries=1)
        s = Settings()
        self.openalex_mailto = s.openalex_mailto.strip()
        self.s2_key = s.semantic_scholar_api_key.strip()
        self.gh_token = s.github_token.strip()

    def _min_interval_for_host(self, host: str) -> float:
        if "arxiv.org" in host:
            return 0.45
        if "semanticscholar.org" in host:
            return 0.25 if self.s2_key else 0.90
        if "openalex.org" in host:
            return 0.12 if self.openalex_mailto else 0.45
        if "api.github.com" in host:
            return 0.25 if self.gh_token else 1.00
        return 0.08

    def _throttle(self, host: str) -> None:
        min_gap = self._min_interval_for_host(host)
        with _GLOBAL_RL_LOCK:
            lock = _DOMAIN_LOCKS.setdefault(host, _rl_threading.Lock())
        with lock:
            now = time.monotonic()
            prev = _DOMAIN_LAST_TS.get(host, 0.0)
            wait = min_gap - (now - prev)
            if wait > 0:
                time.sleep(wait)
            _DOMAIN_LAST_TS[host] = time.monotonic()

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        host = (request.url.host or "").lower()
        if "openalex.org" in host and self.openalex_mailto and "mailto" not in request.url.params:
            request.url = request.url.copy_add_param("mailto", self.openalex_mailto)
        if "semanticscholar.org" in host and self.s2_key and "x-api-key" not in request.headers:
            request.headers["x-api-key"] = self.s2_key
        if "api.github.com" in host and self.gh_token and "authorization" not in request.headers:
            request.headers["authorization"] = f"Bearer {self.gh_token}"

        for attempt in range(3):
            self._throttle(host)
            resp = self._inner.handle_request(request)
            if resp.status_code not in (429, 503) or attempt == 2:
                return resp
            retry_hdr = resp.headers.get("retry-after", "")
            delay = float(retry_hdr) if retry_hdr.isdigit() else (1.2 * (2**attempt))
            resp.close()
            time.sleep(min(delay, 4.0))
        return resp

    def close(self) -> None:
        self._inner.close()


def _parse_cursor_json(raw: str | None) -> dict[str, int]:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            return {str(k): int(v) for k, v in parsed.items() if isinstance(v, (int, float))}
    except Exception:
        pass
    return {}


def _fetch_single_source_worker(
    src: dict[str, Any],
    cfg: PipelineConfig,
    initial_cursor: dict[str, int] | None = None,
) -> dict[str, Any]:
    """Thread-safe HTTP worker fetching candidates for one source and advancing its watermark cursor."""
    sid = src["id"]
    sname = src["name"]
    lang = src.get("lang", "en")
    kind = src.get("kind", "")
    t0 = time.perf_counter()
    fetched: list[RawCandidate] = []
    status = "ok"
    err_msg: str | None = None
    cursor_state: dict[str, int] = dict(initial_cursor or {})

    try:
        with httpx.Client(
            timeout=cfg.request_timeout_sec,
            follow_redirects=True,
            transport=PoliteRateLimitedTransport(),
            headers={"User-Agent": "Principia-AI-Research-Workbench/1.0 (+https://github.com/pzhang15/AI-deep-research)"},
        ) as client:
            if kind == "arxiv":
                fetched = _ingest_arxiv(
                    client,
                    src,
                    max_results=cfg.arxiv_max_per_source,
                    page_size=cfg.arxiv_page_size,
                    cursor_state=cursor_state,
                    enable_backfill=cfg.enable_cursor_backfill,
                )
            elif kind == "openalex":
                fetched = _ingest_openalex_works(
                    client,
                    src,
                    per_query=cfg.openalex_per_query,
                    cursor_state=cursor_state,
                    enable_backfill=cfg.enable_cursor_backfill,
                )
            elif kind == "openalex_citations":
                fetched = _ingest_openalex_seed_citations(
                    client, src, per_seed=cfg.openalex_citations_per_seed
                )
            elif kind == "dblp":
                fetched = _ingest_dblp_venues(
                    client,
                    src,
                    per_query=cfg.dblp_per_query,
                    cursor_state=cursor_state,
                    enable_backfill=cfg.enable_cursor_backfill,
                )
            elif kind == "s2_search":
                fetched = _ingest_s2_search(
                    client,
                    src,
                    per_query=cfg.s2_search_per_query,
                    cursor_state=cursor_state,
                    enable_backfill=cfg.enable_cursor_backfill,
                )
            elif kind == "huggingface":
                fetched = _ingest_hf_daily_papers(
                    client,
                    per_day_limit=cfg.hf_per_day_limit,
                    backfill_weeks=cfg.hf_backfill_weeks,
                    cursor_state=cursor_state,
                    enable_backfill=cfg.enable_cursor_backfill,
                )
            elif kind == "openreview":
                fetched = _ingest_openreview(
                    client,
                    src,
                    limit_per_query=cfg.openreview_per_query,
                    cursor_state=cursor_state,
                    enable_backfill=cfg.enable_cursor_backfill,
                )
            elif kind == "s2_citations":
                fetched = _ingest_s2_seed_citations(client, src, per_seed=cfg.s2_citations_per_seed)
            elif kind == "github_repos":
                fetched = _ingest_github_repos(client, src, per_query=cfg.github_per_query)
            elif kind == "rss":
                fetched = _ingest_rss_feed(client, src, limit=cfg.rss_limit_per_feed)
            elif kind == "hn":
                fetched = _ingest_hn(client, src, limit=cfg.hn_per_query)
    except Exception as exc:
        status = "error"
        err_msg = str(exc)[:240]
        logger.warning("Source %s failed: %s", sid, exc)

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return {
        "source_id": sid,
        "source_name": sname,
        "family": src.get("family", "custom"),
        "lang": lang,
        "status": status,
        "items_fetched": len(fetched),
        "elapsed_ms": elapsed_ms,
        "error_message": err_msg,
        "next_cursor": cursor_state,
        "candidates": fetched,
    }


def _collect_dynamic_snowball_arxiv_ids(
    session: Session,
    *,
    limit: int,
    rotation_offset: int = 0,
    exclude_ids: set[str] | None = None,
) -> tuple[list[str], int]:
    """
    Select high-SNR & AI-reviewed arXiv papers from the live corpus to dynamically expand
    forward-citation snowballing beyond static YAML seed lists.
    """
    if limit <= 0:
        return [], 0
    from sqlalchemy import desc
    from ai_deep_research.models import DeepReview

    excl = exclude_ids or set()
    reviewed_art_ids = set(session.scalars(select(DeepReview.artifact_id)).all())
    rows = session.scalars(
        select(TechArtifact)
        .where(
            TechArtifact.is_filtered_out.is_(False),
            TechArtifact.arxiv_id.is_not(None),
            TechArtifact.arxiv_id != "",
            TechArtifact.total_score >= 72.0,
        )
        .order_by(desc(TechArtifact.total_score), desc(TechArtifact.published_at))
        .limit(160)
    ).all()

    # Prioritize AI-reviewed + bookmarked + highest paradigm score papers
    ranked = sorted(
        rows,
        key=lambda a: (
            1 if a.id in reviewed_art_ids else 0,
            1 if a.is_bookmarked else 0,
            float(a.total_score or 0.0),
        ),
        reverse=True,
    )
    pool = [a.arxiv_id.strip() for a in ranked if a.arxiv_id and a.arxiv_id.strip() not in excl]
    if not pool:
        return [], 0

    start = rotation_offset % len(pool)
    rotated = (pool[start:] + pool[:start])[:limit]
    next_rot = 0 if (start + limit >= len(pool)) else (start + limit)
    return rotated, next_rot


def run_radar_ingestion(
    session: Session,
    *,
    max_arxiv: int | None = None,
    source_ids_filter: set[str] | None = None,
    pipeline_cfg: PipelineConfig | None = None,
    progress_cb: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """Run concurrent multi-channel research ingestion across all 8 source families."""
    from ai_deep_research.models import SourceWatermark

    cfg = pipeline_cfg.model_copy() if pipeline_cfg else load_pipeline_config(session)
    if max_arxiv is not None:
        cfg.arxiv_max_per_source = max_arxiv

    wm_map = {w.source_id: w for w in session.scalars(select(SourceWatermark)).all()}
    cursor_by_source: dict[str, dict[str, int]] = {
        sid: _parse_cursor_json(wm.last_cursor) for sid, wm in wm_map.items()
    }

    sources_cfg = get_effective_sources(session)
    target_sources = []
    for raw_src in sources_cfg:
        src = dict(raw_src)
        sid = src["id"]
        should_include = (
            (sid in source_ids_filter) if source_ids_filter is not None else bool(src.get("enabled", True))
        )
        if not should_include:
            continue

        # Dynamically expand forward-citation snowball seeds from user's live high-SNR & reviewed corpus
        if cfg.max_dynamic_snowball_seeds > 0 and src.get("kind") in ("openalex_citations", "s2_citations"):
            cur_dict = cursor_by_source.setdefault(sid, {})
            rot = int(cur_dict.get("seed_rot", 0) or 0)
            if src["kind"] == "openalex_citations":
                base_dois = list(src.get("seed_dois") or [])
                existing_aids = {aid for d in base_dois if (aid := extract_arxiv_id(d))}
                dyn_aids, next_rot = _collect_dynamic_snowball_arxiv_ids(
                    session,
                    limit=cfg.max_dynamic_snowball_seeds,
                    rotation_offset=rot,
                    exclude_ids=existing_aids,
                )
                src["seed_dois"] = [*base_dois, *(f"10.48550/arXiv.{aid}" for aid in dyn_aids)]
                cur_dict["seed_rot"] = next_rot
            else:
                base_ids = list(src.get("seed_arxiv_ids") or [])
                dyn_aids, next_rot = _collect_dynamic_snowball_arxiv_ids(
                    session,
                    limit=cfg.max_dynamic_snowball_seeds,
                    rotation_offset=rot,
                    exclude_ids=set(base_ids),
                )
                src["seed_arxiv_ids"] = [*base_ids, *dyn_aids]
                cur_dict["seed_rot"] = next_rot

        target_sources.append(src)

    from ai_deep_research.telemetry import (
        finish_live_op,
        set_live_sources_batch,
        start_live_op,
        update_live_op,
        update_live_source_status,
    )

    op_id = start_live_op(
        "harvest",
        title_zh=f"多通道文献采集与入库 ({cfg.scale_profile.upper()} · {len(target_sources)} 信源)",
        title_en=f"Multi-Channel Harvest & Ingest ({cfg.scale_profile.upper()} · {len(target_sources)} sources)",
        phase_zh=f"[1/6] 正在并行抓取 {len(target_sources)} 个学术与代码信源",
        phase_en=f"[1/6] Fetching {len(target_sources)} scholarly & code sources",
        phase_index=1,
        total_phases=6,
        total=max(1, len(target_sources)),
    )
    set_live_sources_batch(target_sources, status="fetching")

    if progress_cb:
        progress_cb(
            {
                "event": "start",
                "total_sources": len(target_sources),
                "scale_profile": cfg.scale_profile,
                "concurrency": cfg.concurrency,
            }
        )

    raw_batch: list[RawCandidate] = []
    run_stats: list[dict[str, Any]] = []

    try:
        workers = max(1, min(cfg.concurrency, max(1, len(target_sources))))
        completed_idx = 0

        with ThreadPoolExecutor(max_workers=workers) as pool:
            future_map = {
                pool.submit(_fetch_single_source_worker, src, cfg, cursor_by_source.get(src["id"])): src
                for src in target_sources
            }
            for fut in as_completed(future_map):
                res = fut.result()
                completed_idx += 1
                fetched_cands: list[RawCandidate] = res.pop("candidates")
                next_cursor: dict[str, int] = res.pop("next_cursor", {})
                cursor_by_source[res["source_id"]] = next_cursor
                raw_batch.extend(fetched_cands)

                run_stats.append(res)
                update_live_source_status(
                    res["source_id"],
                    source_name=res["source_name"],
                    family=res.get("family", "custom"),
                    status=res["status"],
                    items_fetched=res["items_fetched"],
                    elapsed_ms=res["elapsed_ms"],
                    error_message=res.get("error_message"),
                    cursor=next_cursor,
                )
                update_live_op(
                    op_id,
                    current=completed_idx,
                    total=max(1, len(target_sources)),
                    current_item=f"{res['source_name']} (+{res['items_fetched']})",
                    metrics={"raw_candidates": len(raw_batch), "sources_done": completed_idx},
                    force_flush=True,
                )
                if progress_cb:
                    progress_cb(
                        {
                            "event": "source_done",
                            "completed": completed_idx,
                            "total_sources": len(target_sources),
                            "unique_so_far": len(raw_batch),
                            **res,
                        }
                    )

        from ai_deep_research.entity_resolution import (
            CorpusEntityIndex,
            consolidate_existing_corpus,
            promote_artifact_canonical_key,
            resolve_candidate_batch,
        )

        update_live_op(
            op_id,
            phase_zh=f"[2/6] 四阶跨源实体对齐去重 ({len(raw_batch)} 条原始候选)",
            phase_en=f"[2/6] 4-Stage Entity Resolution ({len(raw_batch)} raw candidates)",
            phase_index=2,
            total_phases=6,
            current=0,
            total=max(1, len(raw_batch)),
            force_flush=True,
        )

        er_t0 = time.perf_counter()
        resolved_entities, er_stats = resolve_candidate_batch(raw_batch)

        # Single bulk preload of existing corpus & edges (zero N+1 SQL queries!)
        existing_rows = list(session.scalars(select(TechArtifact)).all())
        corpus_index = CorpusEntityIndex(existing_rows)
        existing_edge_set: set[tuple[str, str, str]] = {
            (e.from_key, e.to_key, e.relation_type)
            for e in session.scalars(select(LineageEdge)).all()
        }

        total_resolved = len(resolved_entities)
        update_live_op(
            op_id,
            phase_zh=f"[3/6] 分类打分与 SQLite WAL 批量入库 (0 / {total_resolved})",
            phase_en=f"[3/6] Scoring & SQLite WAL Upsert (0 / {total_resolved})",
            phase_index=3,
            total_phases=6,
            current=0,
            total=max(1, total_resolved),
            metrics={"unique_resolved": total_resolved},
            force_flush=True,
        )

        kept_count = 0
        new_inserted_count = 0
        updated_count = 0
        filtered_count = 0
        auto_lineage_edges = 0

        for idx, cand in enumerate(resolved_entities, start=1):
            existing, needs_promotion = corpus_index.match(cand)
            if existing is not None and needs_promotion:
                promote_artifact_canonical_key(session, existing, cand.canonical_key, cand.arxiv_id)
                er_stats.db_canonical_promotions += 1
                corpus_index.register(existing)

            en_m = list(cand.en_mentions)
            zh_m = list(cand.zh_mentions)
            if existing is not None:
                en_m = json.loads(_merge_mentions(existing.en_mentions_json, en_m))
                zh_m = json.loads(_merge_mentions(existing.zh_mentions_json, zh_m))

            cls = classify_and_score(
                cand.title,
                cand.summary_text,
                has_github=bool(cand.github_repo or (existing and existing.github_repo)),
                en_mentions=en_m,
                zh_mentions=zh_m,
                hf_upvotes=cand.hf_upvotes,
                hn_points=cand.hn_points,
                custom_negative_keywords=cfg.custom_negative_keywords,
                custom_boost_keywords=cfg.custom_boost_keywords,
                min_admission_score=cfg.min_admission_score,
            )
            if (
                not cls.is_filtered_out
                and cfg.require_abstract_min_chars > 0
                and cand.artifact_type == "paper"
                and len(cand.summary_text.strip()) < cfg.require_abstract_min_chars
            ):
                cls.is_filtered_out = True
                cls.filter_reason = f"[short_abstract] Abstract length < {cfg.require_abstract_min_chars} chars"

            if cls.is_filtered_out:
                filtered_count += 1
            else:
                kept_count += 1

            pub_dt = infer_published_at(cand.arxiv_id, cand.published_at) or datetime.now(timezone.utc)
            moniker = infer_moniker(cand.title, existing.short_moniker if existing else "")
            subtopic_zh = infer_subtopic(cand.title, cand.summary_text, cls.primary_pillar)
            tldr_zh, tldr_en, bi_highlights = build_bilingual_highlights(
                title=cand.title,
                summary_text=cand.summary_text,
                tldr_zh=cand.tldr_zh,
                primary_pillar=cls.primary_pillar,
                shackles=cls.shackles,
                github_repo=cand.github_repo,
            )
            zh_head, en_head = ("", "")
            if cfg.auto_distill_headlines:
                zh_head, en_head = synthesize_distilled_headlines(
                    title=cand.title,
                    summary_text=cand.summary_text,
                    primary_pillar=cls.primary_pillar,
                    short_moniker=moniker,
                    explicit_zh=(existing.title_zh if existing else ""),
                    explicit_en=(existing.headline_en if existing else ""),
                )

            if existing is None:
                artifact = TechArtifact(
                    canonical_key=cand.canonical_key,
                    artifact_type=cand.artifact_type,
                    title=cand.title,
                    title_zh=zh_head,
                    headline_en=en_head,
                    short_moniker=moniker,
                    authors=cand.authors,
                    primary_url=cand.primary_url,
                    arxiv_id=cand.arxiv_id,
                    github_repo=cand.github_repo,
                    is_seed_lineage=False,
                    primary_pillar=cls.primary_pillar,
                    secondary_pillars_json=json.dumps(cls.secondary_pillars, ensure_ascii=False),
                    shackles_json=json.dumps(cls.shackles, ensure_ascii=False),
                    subtopic=subtopic_zh,
                    lineage_role="extends",
                    paradigm_score=cls.paradigm_score,
                    rigor_score=cls.rigor_score,
                    resonance_score=cls.resonance_score,
                    total_score=cls.total_score,
                    tier=cls.tier,
                    is_filtered_out=cls.is_filtered_out,
                    filter_reason=cls.filter_reason,
                    summary_text=cand.summary_text,
                    tldr_zh=tldr_zh,
                    tldr_en=tldr_en,
                    highlights_json=json.dumps(bi_highlights, ensure_ascii=False),
                    en_mentions_json=json.dumps(en_m, ensure_ascii=False),
                    zh_mentions_json=json.dumps(zh_m, ensure_ascii=False),
                    published_at=pub_dt,
                    discovered_at=datetime.now(timezone.utc),
                )
                session.add(artifact)
                corpus_index.register(artifact)
                target_art = artifact
                if not cls.is_filtered_out:
                    new_inserted_count += 1
            else:
                existing.en_mentions_json = json.dumps(en_m, ensure_ascii=False)
                existing.zh_mentions_json = json.dumps(zh_m, ensure_ascii=False)
                if cand.artifact_type == "paper" and existing.artifact_type != "paper":
                    existing.artifact_type = "paper"
                if len(cand.summary_text or "") > len(existing.summary_text or ""):
                    existing.summary_text = cand.summary_text
                if cand.authors and not existing.authors:
                    existing.authors = cand.authors
                if zh_head and not existing.title_zh:
                    existing.title_zh = zh_head
                if en_head and not existing.headline_en:
                    existing.headline_en = en_head
                if cand.github_repo and not existing.github_repo:
                    existing.github_repo = cand.github_repo
                if existing.published_at is None:
                    existing.published_at = pub_dt
                target_art = existing
                updated_count += 1

            if cfg.auto_wire_lineage and not cls.is_filtered_out and cand.cited_seed_keys:
                for seed_key in cand.cited_seed_keys:
                    if seed_key == target_art.canonical_key:
                        continue
                    seed_art = corpus_index.by_key.get(seed_key)
                    if seed_art is None:
                        continue
                    rel = "extends" if seed_art.primary_pillar == target_art.primary_pillar else "transfers_to"
                    edge_tuple = (seed_key, target_art.canonical_key, rel)
                    if edge_tuple not in existing_edge_set:
                        existing_edge_set.add(edge_tuple)
                        seed_m = seed_art.short_moniker or infer_moniker(seed_art.title)
                        new_m = moniker
                        session.add(
                            LineageEdge(
                                from_key=seed_key,
                                to_key=target_art.canonical_key,
                                relation_type=rel,
                                mechanism_delta_short=f"基于 {seed_m} 拓展{subtopic_zh}"[:32],
                                mechanism_delta_short_en=f"Extends {seed_m} in {new_m}"[:38],
                                delta_summary=f"{new_m} 直接引用并延续了 {seed_m} 的研究路线，在「{subtopic_zh}」方向推进新探索。",
                                delta_summary_en=f"{new_m} cites and builds directly upon {seed_m} with new empirical findings.",
                            )
                        )
                        auto_lineage_edges += 1

            if idx % 250 == 0:
                session.flush()
            if idx % 100 == 0 or idx == total_resolved:
                update_live_op(
                    op_id,
                    current=idx,
                    total=max(1, total_resolved),
                    current_item=f"{cand.canonical_key} · {moniker}",
                    metrics={
                        "new_inserted": new_inserted_count,
                        "updated": updated_count,
                        "quarantined": filtered_count,
                    },
                )

        from ai_deep_research.data_engine.fts import invalidate_corpus_caches
        from ai_deep_research.data_engine.lakehouse import append_bronze_candidates, refresh_silver_parquet
        from ai_deep_research.data_engine.vector_store import sync_corpus_vectors

        now_utc = datetime.now(timezone.utc)
        for st in run_stats:
            sid = st["source_id"]
            session.add(
                SourceRun(
                    source_id=sid,
                    source_name=st["source_name"],
                    lang=st["lang"],
                    status=st["status"],
                    items_fetched=st["items_fetched"],
                    items_kept=kept_count if st["status"] == "ok" else 0,
                    items_filtered=filtered_count if st["status"] == "ok" else 0,
                    error_message=st["error_message"],
                )
            )
            if st["status"] == "ok":
                wm = wm_map.get(sid)
                cursor_json = json.dumps(cursor_by_source.get(sid, {}), ensure_ascii=False)
                if wm is None:
                    session.add(
                        SourceWatermark(
                            source_id=sid,
                            last_published_at=now_utc,
                            last_cursor=cursor_json,
                            total_harvested=int(st["items_fetched"]),
                        )
                    )
                else:
                    wm.last_published_at = now_utc
                    wm.last_cursor = cursor_json
                    wm.total_harvested = int(wm.total_harvested or 0) + int(st["items_fetched"])

        session.flush()

        update_live_op(
            op_id,
            phase_zh="[4/6] 全库分裂实体追溯合并与中英双语社区对齐",
            phase_en="[4/6] Retroactive Corpus Consolidation & EN×ZH Alignment",
            phase_index=4,
            total_phases=6,
            current=0,
            total=0,
            force_flush=True,
        )
        consol_stats = consolidate_existing_corpus(session)
        er_stats.retroactive_db_merges = consol_stats["merged_duplicates_removed"]

        from ai_deep_research.ingestors.bilingual import align_bilingual_mentions

        bilingual_stats = align_bilingual_mentions(session)
        er_stats.bilingual_mentions_linked = bilingual_stats["links_added"]
        er_elapsed_ms = int((time.perf_counter() - er_t0) * 1000)

        er_payload = {
            **er_stats.to_dict(),
            "er_elapsed_ms": er_elapsed_ms,
        }
        er_setting = session.scalar(
            select(WorkbenchSetting).where(WorkbenchSetting.key == "last_er_telemetry")
        )
        if er_setting is None:
            session.add(
                WorkbenchSetting(
                    key="last_er_telemetry",
                    value_json=json.dumps(er_payload, ensure_ascii=False),
                )
            )
        else:
            er_setting.value_json = json.dumps(er_payload, ensure_ascii=False)

        ensure_research_briefings(session)

        update_live_op(
            op_id,
            phase_zh="[5/6] 写入 Bronze 分片并刷新 DuckDB Silver Parquet 数据湖",
            phase_en="[5/6] Refreshing Bronze & DuckDB Silver Parquet Lakehouse",
            phase_index=5,
            total_phases=6,
            current=0,
            total=0,
            force_flush=True,
        )
        append_bronze_candidates(raw_batch)
        lake_stats = refresh_silver_parquet(session)

        update_live_op(
            op_id,
            phase_zh="[6/6] 构建 Float16 二进制 SIMD 向量检索索引",
            phase_en="[6/6] Building Float16 SIMD Vector Index",
            phase_index=6,
            total_phases=6,
            current=0,
            total=0,
            force_flush=True,
        )
        vec_stats = sync_corpus_vectors(session, parent_op_id=op_id)
        invalidate_corpus_caches()

        from sqlalchemy import func

        total_active_in_db = int(
            session.scalar(
                select(func.count(TechArtifact.id)).where(TechArtifact.is_filtered_out.is_(False))
            )
            or 0
        )
        summary_payload = {
            "sources_scanned": len(run_stats),
            "raw_fetched_total": len(raw_batch),
            "unique_candidates": len(resolved_entities),
            "kept": kept_count,
            "new_inserted": new_inserted_count,
            "updated": updated_count,
            "filtered_out": filtered_count,
            "auto_lineage_edges": auto_lineage_edges,
            "total_active_corpus": total_active_in_db,
            "bilingual_aligned": bilingual_stats,
            "entity_resolution": er_payload,
            "lakehouse": lake_stats,
            "vectors": vec_stats,
            "source_runs": run_stats,
        }
        finish_live_op(
            op_id,
            status="completed",
            summary_zh=f"采集完成：新增 +{new_inserted_count} 篇 · 更新 {updated_count} 篇 · 全库有效 {total_active_in_db} 篇",
            summary_en=f"Harvest complete: +{new_inserted_count} new · {updated_count} updated · {total_active_in_db} active",
            metrics={"new_inserted": new_inserted_count, "total_active": total_active_in_db},
        )
        if progress_cb:
            progress_cb({"event": "complete", **summary_payload})
        return summary_payload
    except Exception as exc:
        finish_live_op(
            op_id,
            status="failed",
            summary_zh=f"采集异常中断: {str(exc)[:140]}",
            summary_en=f"Harvest failed: {str(exc)[:140]}",
        )
        raise
