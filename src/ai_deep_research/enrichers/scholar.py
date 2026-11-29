from __future__ import annotations

import logging
from typing import Any

import httpx

logger = logging.getLogger(__name__)

FRONTIER_LAB_PATTERNS: list[tuple[str, str]] = [
    ("deepmind", "Google DeepMind"),
    ("google research", "Google Research"),
    ("google brain", "Google Research"),
    ("google", "Google"),
    ("openai", "OpenAI"),
    ("anthropic", "Anthropic"),
    ("meta ai", "Meta FAIR"),
    ("fair", "Meta FAIR"),
    ("facebook", "Meta FAIR"),
    ("deepseek", "DeepSeek"),
    ("moonshot", "Moonshot AI"),
    ("sakana", "Sakana AI"),
    ("nvidia", "NVIDIA Research"),
    ("microsoft", "Microsoft Research"),
    ("stanford", "Stanford"),
    ("massachusetts institute of technology", "MIT"),
    ("mit ", "MIT"),
    ("berkeley", "UC Berkeley"),
    ("carnegie mellon", "CMU"),
    ("tsinghua", "Tsinghua"),
    ("peking university", "Peking Univ."),
    ("university of alberta", "U. Alberta"),
    ("mila", "Mila"),
    ("eth zurich", "ETH Zürich"),
    ("bytedance", "ByteDance Seed"),
]


def detect_labs_from_text(text: str) -> list[str]:
    low = f" {text.lower()} "
    found: list[str] = []
    for pat, canonical in FRONTIER_LAB_PATTERNS:
        if pat in low and canonical not in found:
            found.append(canonical)
    return found[:4]


def fetch_semantic_scholar(arxiv_id: str, client: httpx.Client) -> dict[str, Any]:
    """Fetch citation metrics, venue, TLDR, and reference arXiv IDs from Semantic Scholar Graph API."""
    clean_id = arxiv_id.strip()
    url = f"https://api.semanticscholar.org/graph/v1/paper/ARXIV:{clean_id}"
    fields = "citationCount,influentialCitationCount,venue,year,tldr,references.externalIds,references.title"
    try:
        resp = client.get(url, params={"fields": fields})
        if resp.status_code != 200:
            return {}
        data = resp.json()
        ref_arxiv_ids: list[str] = []
        for ref in data.get("references") or []:
            ext = ref.get("externalIds") or {}
            aid = ext.get("ArXiv")
            if aid and aid not in ref_arxiv_ids:
                ref_arxiv_ids.append(str(aid))
        tldr_obj = data.get("tldr") or {}
        return {
            "source": "semantic_scholar",
            "citation_count": int(data.get("citationCount") or 0),
            "influential_citation_count": int(data.get("influentialCitationCount") or 0),
            "venue": data.get("venue") or "",
            "year": data.get("year"),
            "s2_tldr": tldr_obj.get("text") if isinstance(tldr_obj, dict) else "",
            "reference_arxiv_ids": ref_arxiv_ids[:60],
        }
    except Exception as exc:
        logger.debug("Semantic Scholar lookup failed for %s: %s", clean_id, exc)
        return {}


def fetch_openalex(arxiv_id: str, title: str, authors: str, client: httpx.Client) -> dict[str, Any]:
    """Fetch institution/lab affiliations, concepts, and cited_by_count from OpenAlex."""
    clean_id = arxiv_id.strip()
    # OpenAlex indexes arXiv papers by arXiv DOI 10.48550/arXiv.{id}
    url = f"https://api.openalex.org/works/https://doi.org/10.48550/arXiv.{clean_id}"
    try:
        resp = client.get(url)
        data = resp.json() if resp.status_code == 200 else None
        if not data or "id" not in data:
            # Fallback title search
            sresp = client.get(
                "https://api.openalex.org/works",
                params={"search": title[:120], "per-page": 1},
            )
            if sresp.status_code == 200:
                results = sresp.json().get("results") or []
                data = results[0] if results else None
        if not data:
            return {"labs": detect_labs_from_text(authors)}

        raw_insts: list[str] = []
        for auth in data.get("authorships") or []:
            for inst in auth.get("institutions") or []:
                name = inst.get("display_name")
                if name and name not in raw_insts:
                    raw_insts.append(name)

        labs = detect_labs_from_text(" ".join(raw_insts) + " " + authors)
        if not labs:
            labs = raw_insts[:3]

        concepts = [
            c.get("display_name")
            for c in (data.get("concepts") or [])[:5]
            if c.get("display_name")
        ]
        return {
            "source": "openalex",
            "openalex_id": data.get("id", ""),
            "cited_by_count": int(data.get("cited_by_count") or 0),
            "institutions": raw_insts[:6],
            "labs": labs,
            "concepts": concepts,
        }
    except Exception as exc:
        logger.debug("OpenAlex lookup failed for %s: %s", clean_id, exc)
        return {"labs": detect_labs_from_text(authors)}
