from __future__ import annotations

import json
import logging
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.models import SourceRun, TechArtifact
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


def _parse_iso_dt(val: str | None) -> datetime | None:
    if not val:
        return None
    try:
        return datetime.fromisoformat(val.replace("Z", "+00:00"))
    except Exception:
        return None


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
        published = _parse_iso_dt(entry.findtext("atom:published", None, ns))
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


def _ingest_arxiv(client: httpx.Client, max_results: int = 15) -> list[RawCandidate]:
    query = (
        "(cat:cs.LG OR cat:cs.AI OR cat:cs.CL) AND ("
        'ti:"test-time" OR ti:"world model" OR ti:"continual" OR ti:"optimizer" '
        'OR ti:"reinforcement learning" OR ti:"latent reasoning" OR ti:"attention" '
        'OR ti:"self-improving" OR ti:"memory" OR ti:"quantization"'
        ")"
    )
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
        published = _parse_iso_dt(entry.findtext("atom:published", None, ns))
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


def _ingest_hf_daily_papers(client: httpx.Client, limit: int = 12) -> list[RawCandidate]:
    resp = client.get("https://huggingface.co/api/daily_papers")
    resp.raise_for_status()
    data = resp.json()
    candidates: list[RawCandidate] = []
    for item in data[:limit]:
        paper = item.get("paper") or {}
        aid = extract_arxiv_id(str(paper.get("id", "")))
        if not aid:
            continue
        title = " ".join((paper.get("title") or item.get("title") or "").split())
        summary = " ".join((paper.get("summary") or item.get("summary") or "").split())
        upvotes = int(paper.get("upvotes") or 0)
        authors = ", ".join(a.get("name", "") for a in (paper.get("authors") or []) if a.get("name"))
        github_repo = extract_github_repo(summary) or extract_github_repo(str(paper.get("githubRepo", "")))
        primary_url = f"https://arxiv.org/abs/{aid}"
        hf_url = f"https://huggingface.co/papers/{aid}"
        mentions = [
            {"source": "HF Daily", "url": hf_url, "label": f"HF ▲{upvotes}"},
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
                published_at=_parse_iso_dt(paper.get("publishedAt")),
                en_mentions=mentions,
                hf_upvotes=upvotes,
            )
        )
    return candidates


def _ingest_kexue_fm(client: httpx.Client, limit: int = 10) -> list[RawCandidate]:
    resp = client.get("https://kexue.fm/feed")
    resp.raise_for_status()
    root = ET.fromstring(resp.text)
    candidates: list[RawCandidate] = []
    for item in root.findall(".//item")[:limit]:
        title = (item.findtext("title") or "").strip()
        link = (item.findtext("link") or "").strip()
        desc = (item.findtext("description") or "").strip()
        plain = re.sub(r"<[^>]+>", " ", desc)
        plain = " ".join(plain.split())
        aid = extract_arxiv_id(f"{title} {desc}")
        github_repo = extract_github_repo(desc)
        key = f"arxiv:{aid}" if aid else f"url:{link}"
        zh_mention = {"source": "科学空间", "url": link, "label": f"科学空间 · {title[:24]}"}
        candidates.append(
            RawCandidate(
                canonical_key=key,
                title=title,
                primary_url=f"https://arxiv.org/abs/{aid}" if aid else link,
                artifact_type="paper" if aid else "blog",
                arxiv_id=aid,
                github_repo=github_repo,
                authors="苏剑林 (科学空间)",
                summary_text=plain[:800],
                tldr_zh=f"科学空间深度推导：{title}。{plain[:180]}",
                zh_mentions=[zh_mention],
            )
        )
    return candidates


def _ingest_hn(client: httpx.Client, limit: int = 8) -> list[RawCandidate]:
    resp = client.get(
        "https://hn.algolia.com/api/v1/search_by_date",
        params={"query": "arxiv.org", "tags": "story", "hitsPerPage": limit},
    )
    resp.raise_for_status()
    hits = resp.json().get("hits", [])
    candidates: list[RawCandidate] = []
    for h in hits:
        url = h.get("url") or ""
        title = (h.get("title") or "").strip()
        aid = extract_arxiv_id(url) or extract_arxiv_id(title)
        if not aid:
            continue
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
                en_mentions=[{"source": "HN", "url": hn_url, "label": f"HN ▲{points}"}],
                hn_points=points,
            )
        )
    return candidates


def _build_tldr_zh(candidate: RawCandidate, primary_pillar: str) -> str:
    if candidate.tldr_zh:
        return candidate.tldr_zh
    snippet = candidate.summary_text[:240].strip()
    if snippet:
        return f"{snippet}{'…' if len(candidate.summary_text) > 240 else ''}"
    return candidate.title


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


def run_radar_ingestion(session: Session, *, max_arxiv: int = 15) -> dict[str, Any]:
    """Run bilingual radar ingestion across configured sources, score & filter, and persist."""
    sources_cfg = load_sources_config().get("sources", [])
    merged: dict[str, RawCandidate] = {}
    run_stats: list[dict[str, Any]] = []

    with httpx.Client(
        timeout=20.0,
        follow_redirects=True,
        headers={"User-Agent": "AI-Deep-Research-Observatory/0.2 (+https://github.com/pzhang15/AI-deep-research)"},
    ) as client:
        for src in sources_cfg:
            if not src.get("enabled", True):
                continue
            sid = src["id"]
            sname = src["name"]
            lang = src.get("lang", "en")
            kind = src.get("kind", "")
            fetched: list[RawCandidate] = []
            status = "ok"
            err_msg: str | None = None
            try:
                if kind == "arxiv":
                    fetched = _ingest_arxiv(client, max_results=max_arxiv)
                elif kind == "huggingface":
                    fetched = _ingest_hf_daily_papers(client, limit=min(12, max_arxiv))
                elif kind == "rss":
                    fetched = _ingest_kexue_fm(client, limit=8)
                elif kind == "hn":
                    fetched = _ingest_hn(client, limit=8)
            except Exception as exc:
                status = "error"
                err_msg = str(exc)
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
                    prev.hf_upvotes = max(prev.hf_upvotes, cand.hf_upvotes)
                    prev.hn_points = max(prev.hn_points, cand.hn_points)
                    prev.en_mentions.extend(cand.en_mentions)
                    prev.zh_mentions.extend(cand.zh_mentions)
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
    for cand in merged.values():
        existing = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == cand.canonical_key))
        # Preserve existing bilingual mentions when re-scoring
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
        if cls.is_filtered_out:
            filtered_count += 1
        else:
            kept_count += 1

        if existing is None:
            from ai_deep_research.briefing import (
                build_default_highlights,
                infer_moniker,
                infer_published_at,
                infer_subtopic,
            )

            tldr_clean = _build_tldr_zh(cand, cls.primary_pillar)
            pub_dt = infer_published_at(cand.arxiv_id, cand.published_at)
            highlights = build_default_highlights(
                title=cand.title,
                summary_text=cand.summary_text,
                tldr_zh=tldr_clean,
                primary_pillar=cls.primary_pillar,
                shackles=cls.shackles,
                github_repo=cand.github_repo,
            )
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
                subtopic=infer_subtopic(cand.title, cand.summary_text, cls.primary_pillar),
                lineage_role="extends",
                paradigm_score=cls.paradigm_score,
                rigor_score=cls.rigor_score,
                resonance_score=cls.resonance_score,
                total_score=cls.total_score,
                tier=cls.tier,
                is_filtered_out=cls.is_filtered_out,
                filter_reason=cls.filter_reason,
                summary_text=cand.summary_text,
                tldr_zh=tldr_clean,
                highlights_json=json.dumps(highlights, ensure_ascii=False),
                en_mentions_json=json.dumps(en_m, ensure_ascii=False),
                zh_mentions_json=json.dumps(zh_m, ensure_ascii=False),
                published_at=pub_dt,
                discovered_at=datetime.now(timezone.utc),
            )
            session.add(artifact)
        else:
            existing.en_mentions_json = json.dumps(en_m, ensure_ascii=False)
            existing.zh_mentions_json = json.dumps(zh_m, ensure_ascii=False)
            if cand.github_repo and not existing.github_repo:
                existing.github_repo = cand.github_repo
            if cand.tldr_zh and not existing.tldr_zh:
                existing.tldr_zh = cand.tldr_zh
            if not existing.is_seed_lineage:
                existing.resonance_score = max(existing.resonance_score, cls.resonance_score)
                existing.total_score = round(
                    existing.paradigm_score * 0.45 + existing.rigor_score * 0.35 + existing.resonance_score * 0.20, 1
                )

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
    from ai_deep_research.briefing import ensure_research_briefings
    from ai_deep_research.ingestors.bilingual import align_bilingual_mentions

    bilingual_stats = align_bilingual_mentions(session)
    ensure_research_briefings(session)
    return {
        "sources_scanned": len(run_stats),
        "unique_candidates": len(merged),
        "kept": kept_count,
        "filtered_out": filtered_count,
        "bilingual_aligned": bilingual_stats,
        "source_runs": run_stats,
    }
