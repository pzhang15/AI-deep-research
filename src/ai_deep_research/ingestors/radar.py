from __future__ import annotations

import json
import logging
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.briefing import (
    build_bilingual_highlights,
    ensure_research_briefings,
    infer_moniker,
    infer_published_at,
    infer_subtopic,
)
from ai_deep_research.models import LineageEdge, SourceRun, TechArtifact, WorkbenchSetting
from ai_deep_research.taxonomy import classify_and_score, load_sources_config

logger = logging.getLogger(__name__)

ARXIV_ID_RE = re.compile(r"(?:arxiv\.org/(?:abs|pdf|e-print)/|arXiv:)?(\d{4}\.\d{4,5})(?:v\d+)?", re.IGNORECASE)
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
    m = ARXIV_ID_RE.search(text)
    return m.group(1) if m else None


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
        # OpenReview timestamps are milliseconds since epoch
        ts = float(val) / 1000.0 if float(val) > 1e11 else float(val)
        try:
            return datetime.fromtimestamp(ts, tz=timezone.utc)
        except Exception:
            return None
    s = str(val).strip()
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


def _ingest_arxiv(client: httpx.Client, src: dict[str, Any], max_results: int = 20) -> list[RawCandidate]:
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
    term_clause = " OR ".join(f'all:"{t}"' for t in terms[:10])
    query = f"({cat_clause}) AND ({term_clause})"

    resp = client.get(
        "https://export.arxiv.org/api/query",
        params={
            "search_query": query,
            "sortBy": "submittedDate",
            "sortOrder": "descending",
            "start": 0,
            "max_results": max_results,
        },
    )
    resp.raise_for_status()
    ns = {"atom": "http://www.w3.org/2005/Atom"}
    root = ET.fromstring(resp.text)
    candidates: list[RawCandidate] = []
    for entry in root.findall("atom:entry", ns):
        raw_id = entry.findtext("atom:id", "", ns) or ""
        aid = extract_arxiv_id(raw_id)
        if not aid:
            continue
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
    return candidates


def _ingest_hf_daily_papers(client: httpx.Client, limit: int = 16, backfill_weeks: int = 2) -> list[RawCandidate]:
    """Ingest today's HF Daily Papers plus weekly sample points for multi-week trend continuity."""
    urls = ["https://huggingface.co/api/daily_papers"]
    today = datetime.now(timezone.utc).date()
    for w in range(1, max(1, backfill_weeks) + 1):
        past_day = today - timedelta(days=w * 7)
        # Skip weekend dates on HF Daily Papers by shifting to Friday
        if past_day.weekday() >= 5:
            past_day -= timedelta(days=past_day.weekday() - 4)
        urls.append(f"https://huggingface.co/api/daily_papers?date={past_day.isoformat()}")

    candidates: list[RawCandidate] = []
    seen: set[str] = set()
    per_page = max(6, limit // len(urls) + 2)

    for url in urls:
        try:
            resp = client.get(url)
            if resp.status_code != 200:
                continue
            data = resp.json()
            if not isinstance(data, list):
                continue
            for item in data[:per_page]:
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


def _ingest_openreview(client: httpx.Client, src: dict[str, Any], limit_per_query: int = 3) -> list[RawCandidate]:
    """Actively discover high-signal conference submissions on OpenReview API v2."""
    queries = src.get("queries") or [
        "test-time memory",
        "linear attention delta",
        "matrix orthogonal optimizer",
        "loss of plasticity continual",
    ]
    candidates: list[RawCandidate] = []
    seen_forums: set[str] = set()

    for q in queries[:5]:
        try:
            resp = client.get(
                "https://api2.openreview.net/notes/search",
                params={"term": q, "content": "all", "group": "all", "source": "forum", "limit": limit_per_query},
            )
            if resp.status_code != 200:
                continue
            for note in resp.json().get("notes") or []:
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

                # Prefer canonical arXiv ID if linked in content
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
            logger.debug("OpenReview query '%s' failed: %s", q, exc)
    return candidates


def _ingest_s2_seed_citations(client: httpx.Client, src: dict[str, Any], per_seed: int = 3) -> list[RawCandidate]:
    """Forward-Citation Radar: discover recent papers citing foundational seed works via Semantic Scholar."""
    seed_ids = src.get("seed_arxiv_ids") or [
        "2501.00663",
        "2407.04620",
        "2502.16982",
        "2501.12948",
        "2306.13812",
    ]
    candidates: list[RawCandidate] = []
    seen: set[str] = set()

    for seed_aid in seed_ids[:6]:
        url = f"https://api.semanticscholar.org/graph/v1/paper/ARXIV:{seed_aid}/citations"
        try:
            resp = client.get(
                url,
                params={
                    "fields": "title,abstract,externalIds,authors,publicationDate,year,citationCount,url",
                    "limit": per_seed * 3,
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


def _ingest_github_repos(client: httpx.Client, src: dict[str, Any], per_query: int = 2) -> list[RawCandidate]:
    """Discover emerging PyTorch/JAX fundamental research repositories on GitHub."""
    queries = src.get("queries") or [
        "test-time-training language:Python",
        "muon optimizer language:Python",
        "grpo rlvr language:Python",
    ]
    cutoff = (datetime.now(timezone.utc) - timedelta(days=120)).strftime("%Y-%m-%d")
    candidates: list[RawCandidate] = []
    seen_repos: set[str] = set()

    for q in queries[:4]:
        try:
            resp = client.get(
                "https://api.github.com/search/repositories",
                params={"q": f"{q} pushed:>={cutoff} stars:>=20", "sort": "stars", "order": "desc", "per_page": per_query},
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


def _ingest_rss_feed(client: httpx.Client, src: dict[str, Any], limit: int = 8) -> list[RawCandidate]:
    """Universal RSS 2.0 + Atom XML parser for Frontier Lab Blogs & Chinese Research Feeds."""
    feed_url = src["url"]
    lang = src.get("lang", "en")
    source_label = src.get("name_en" if lang == "en" else "name", src["name"]).split("(")[0].strip()

    resp = client.get(feed_url)
    resp.raise_for_status()
    root = ET.fromstring(resp.text)

    candidates: list[RawCandidate] = []
    # 1. Try RSS 2.0 <item>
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

    # 2. Try Atom <entry>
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


def _ingest_hn(client: httpx.Client, src: dict[str, Any], limit: int = 8) -> list[RawCandidate]:
    queries = src.get("queries") or ["arxiv.org"]
    candidates: list[RawCandidate] = []
    seen: set[str] = set()
    for q in queries[:2]:
        resp = client.get(
            "https://hn.algolia.com/api/v1/search_by_date",
            params={"query": q, "tags": "story", "hitsPerPage": limit},
        )
        resp.raise_for_status()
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


def run_radar_ingestion(
    session: Session,
    *,
    max_arxiv: int = 20,
    source_ids_filter: set[str] | None = None,
) -> dict[str, Any]:
    """Run multi-channel research ingestion across all enabled source families, filter noise, and link citations."""
    sources_cfg = get_effective_sources(session)
    merged: dict[str, RawCandidate] = {}
    run_stats: list[dict[str, Any]] = []

    with httpx.Client(
        timeout=16.0,
        follow_redirects=True,
        headers={"User-Agent": "Principia-AI-Research-Workbench/0.4 (+https://github.com/pzhang15/AI-deep-research)"},
    ) as client:
        for src in sources_cfg:
            sid = src["id"]
            if source_ids_filter is not None:
                if sid not in source_ids_filter:
                    continue
            elif not src.get("enabled", True):
                continue

            sname = src["name"]
            lang = src.get("lang", "en")
            kind = src.get("kind", "")
            fetched: list[RawCandidate] = []
            status = "ok"
            err_msg: str | None = None
            try:
                if kind == "arxiv":
                    fetched = _ingest_arxiv(client, src, max_results=max_arxiv)
                elif kind == "huggingface":
                    fetched = _ingest_hf_daily_papers(client, limit=max(12, max_arxiv), backfill_weeks=2)
                elif kind == "openreview":
                    fetched = _ingest_openreview(client, src, limit_per_query=3)
                elif kind == "s2_citations":
                    fetched = _ingest_s2_seed_citations(client, src, per_seed=3)
                elif kind == "github_repos":
                    fetched = _ingest_github_repos(client, src, per_query=2)
                elif kind == "rss":
                    fetched = _ingest_rss_feed(client, src, limit=8)
                elif kind == "hn":
                    fetched = _ingest_hn(client, src, limit=8)
            except Exception as exc:
                status = "error"
                err_msg = str(exc)[:240]
                logger.warning("Source %s failed: %s", sid, exc)

            for cand in fetched:
                if cand.canonical_key in merged:
                    prev = merged[cand.canonical_key]
                    if len(cand.summary_text) > len(prev.summary_text):
                        prev.summary_text = cand.summary_text
                    if cand.authors and not prev.authors:
                        prev.authors = cand.authors
                    if cand.github_repo and not prev.github_repo:
                        prev.github_repo = cand.github_repo
                    if cand.tldr_zh and not prev.tldr_zh:
                        prev.tldr_zh = cand.tldr_zh
                    if cand.published_at and not prev.published_at:
                        prev.published_at = cand.published_at
                    prev.hf_upvotes = max(prev.hf_upvotes, cand.hf_upvotes)
                    prev.hn_points = max(prev.hn_points, cand.hn_points)
                    prev.en_mentions.extend(cand.en_mentions)
                    prev.zh_mentions.extend(cand.zh_mentions)
                    for ck in cand.cited_seed_keys:
                        if ck not in prev.cited_seed_keys:
                            prev.cited_seed_keys.append(ck)
                else:
                    merged[cand.canonical_key] = cand

            run_stats.append(
                {
                    "source_id": sid,
                    "source_name": sname,
                    "lang": lang,
                    "status": status,
                    "items_fetched": len(fetched),
                    "error_message": err_msg,
                }
            )

    kept_count = 0
    filtered_count = 0
    auto_lineage_edges = 0

    for cand in merged.values():
        existing = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == cand.canonical_key))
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
        )
        # Papers discovered via Forward-Citation Radar on our foundational seeds get boosted admission unless explicitly negative-filtered
        if cls.is_filtered_out:
            filtered_count += 1
        else:
            kept_count += 1

        pub_dt = infer_published_at(cand.arxiv_id, cand.published_at) or datetime.now(timezone.utc)
        subtopic_zh = infer_subtopic(cand.title, cand.summary_text, cls.primary_pillar)
        tldr_zh, tldr_en, bi_highlights = build_bilingual_highlights(
            title=cand.title,
            summary_text=cand.summary_text,
            tldr_zh=cand.tldr_zh,
            primary_pillar=cls.primary_pillar,
            shackles=cls.shackles,
            github_repo=cand.github_repo,
        )

        if existing is None:
            artifact = TechArtifact(
                canonical_key=cand.canonical_key,
                artifact_type=cand.artifact_type,
                title=cand.title,
                short_moniker=infer_moniker(cand.title),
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
            target_art = artifact
        else:
            existing.en_mentions_json = json.dumps(en_m, ensure_ascii=False)
            existing.zh_mentions_json = json.dumps(zh_m, ensure_ascii=False)
            if cand.github_repo and not existing.github_repo:
                existing.github_repo = cand.github_repo
            if existing.published_at is None:
                existing.published_at = pub_dt
            target_art = existing

        # Auto-wire forward-citation lineage edges discovered via Semantic Scholar Seed Radar
        if not cls.is_filtered_out and cand.cited_seed_keys:
            for seed_key in cand.cited_seed_keys:
                if seed_key == cand.canonical_key:
                    continue
                seed_art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == seed_key))
                if seed_art is None:
                    continue
                rel = "extends" if seed_art.primary_pillar == target_art.primary_pillar else "transfers_to"
                edge_exists = session.scalar(
                    select(LineageEdge).where(
                        LineageEdge.from_key == seed_key,
                        LineageEdge.to_key == cand.canonical_key,
                        LineageEdge.relation_type == rel,
                    )
                )
                if edge_exists is None:
                    seed_m = seed_art.short_moniker or infer_moniker(seed_art.title)
                    new_m = infer_moniker(cand.title)
                    session.add(
                        LineageEdge(
                            from_key=seed_key,
                            to_key=cand.canonical_key,
                            relation_type=rel,
                            mechanism_delta_short=f"基于 {seed_m} 拓展{subtopic_zh}"[:32],
                            mechanism_delta_short_en=f"Extends {seed_m} in {new_m}"[:38],
                            delta_summary=f"{new_m} 直接引用并延续了 {seed_m} 的研究路线，在「{subtopic_zh}」方向推进新探索。",
                            delta_summary_en=f"{new_m} cites and builds directly upon {seed_m} with new empirical findings.",
                        )
                    )
                    auto_lineage_edges += 1

    for st in run_stats:
        session.add(
            SourceRun(
                source_id=st["source_id"],
                source_name=st["source_name"],
                lang=st["lang"],
                status=st["status"],
                items_fetched=st["items_fetched"],
                items_kept=kept_count if st["status"] == "ok" else 0,
                items_filtered=filtered_count if st["status"] == "ok" else 0,
                error_message=st["error_message"],
            )
        )

    session.flush()
    from ai_deep_research.ingestors.bilingual import align_bilingual_mentions

    bilingual_stats = align_bilingual_mentions(session)
    ensure_research_briefings(session)
    return {
        "sources_scanned": len(run_stats),
        "unique_candidates": len(merged),
        "kept": kept_count,
        "filtered_out": filtered_count,
        "auto_lineage_edges": auto_lineage_edges,
        "bilingual_aligned": bilingual_stats,
        "source_runs": run_stats,
    }
