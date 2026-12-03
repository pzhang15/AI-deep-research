from __future__ import annotations

import json
from typing import Any

from pydantic import BaseModel, Field

from ai_deep_research.briefing import (
    classify_era_bucket,
    extract_semantic_tags,
    format_published_ym,
    infer_moniker,
    infer_published_at,
    normalize_highlights_payload,
    resolve_subtopic_entry,
    shorten_delta_label,
    shorten_delta_label_en,
    synthesize_distilled_headlines,
)
from ai_deep_research.models import (
    DeepReview,
    LineageEdge,
    ResearchBriefing,
    ResearchHypothesis,
    ResearchNote,
    SourceRun,
    TechArtifact,
)


def _loads(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


def extract_source_channels(
    a: TechArtifact,
    en_mentions: list[dict[str, Any]] | None = None,
    zh_mentions: list[dict[str, Any]] | None = None,
) -> list[str]:
    en_m = en_mentions if en_mentions is not None else _loads(a.en_mentions_json, [])
    zh_m = zh_mentions if zh_mentions is not None else _loads(a.zh_mentions_json, [])
    channels: list[str] = []
    if a.arxiv_id:
        channels.append("arXiv")
    for m in en_m:
        s = str(m.get("source") or "").strip()
        if s in ("arXiv", "OpenAlex", "DBLP", "OpenReview", "Semantic Scholar", "HF Papers", "GitHub", "HN"):
            if s not in channels:
                channels.append(s)
        elif s and "Lab & Blogs" not in channels:
            channels.append("Lab & Blogs")
    if zh_m and "中文研究社区" not in channels:
        channels.append("中文研究社区")
    if a.github_repo and "GitHub" not in channels:
        channels.append("GitHub")
    if not channels:
        channels.append("arXiv" if a.is_seed_lineage else "Lab & Blogs")
    return channels


def serialize_artifact(
    a: TechArtifact,
    *,
    has_review: bool = False,
    note_count: int = 0,
    lineage_context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    en_mentions = _loads(a.en_mentions_json, [])
    zh_mentions = _loads(a.zh_mentions_json, [])
    shackles = _loads(a.shackles_json, [])
    custom_tags = [str(t).strip() for t in _loads(getattr(a, "custom_tags_json", "[]"), []) if str(t).strip()]
    pub_dt = infer_published_at(a.arxiv_id, fallback=a.published_at)
    era_index, era_short, era_label_zh, era_label_en = classify_era_bucket(pub_dt, a.arxiv_id)

    clean_zh, clean_en, bi_highlights = normalize_highlights_payload(
        a.highlights_json,
        title=a.title,
        summary_text=a.summary_text,
        tldr_zh=a.tldr_zh,
        tldr_en=getattr(a, "tldr_en", ""),
        primary_pillar=a.primary_pillar,
        shackles=shackles,
        github_repo=a.github_repo,
    )

    moniker = infer_moniker(a.title, a.short_moniker or "")
    sub_entry = resolve_subtopic_entry(a.title, a.summary_text, a.primary_pillar, a.subtopic or "")
    zh_head, en_head = synthesize_distilled_headlines(
        title=a.title,
        summary_text=a.summary_text,
        primary_pillar=a.primary_pillar,
        short_moniker=moniker,
        explicit_zh=getattr(a, "title_zh", "") or "",
        explicit_en=getattr(a, "headline_en", "") or "",
    )
    semantic_tags = extract_semantic_tags(a.title, a.summary_text, a.primary_pillar, shackles)
    channels = extract_source_channels(a, en_mentions, zh_mentions)

    payload: dict[str, Any] = {
        "id": a.id,
        "canonical_key": a.canonical_key,
        "artifact_type": a.artifact_type,
        "title": a.title,
        "title_zh": zh_head,
        "headline_en": en_head,
        "short_moniker": moniker,
        "authors": a.authors,
        "primary_url": a.primary_url,
        "arxiv_id": a.arxiv_id,
        "github_repo": a.github_repo,
        "is_seed_lineage": a.is_seed_lineage,
        "is_bookmarked": bool(a.is_bookmarked),
        "primary_pillar": a.primary_pillar,
        "secondary_pillars": _loads(a.secondary_pillars_json, []),
        "shackles": shackles,
        "semantic_tags": semantic_tags,
        "custom_tags": custom_tags,
        "source_channels": channels,
        "subtopic_id": sub_entry["id"],
        "subtopic": sub_entry["zh"],
        "subtopic_en": sub_entry["en"],
        "lineage_role": a.lineage_role or ("foundational" if a.is_seed_lineage else "extends"),
        "resonance_score": a.resonance_score,
        "rigor_score": a.rigor_score,
        "paradigm_score": a.paradigm_score,
        "total_score": a.total_score,
        "tier": a.tier,
        "is_filtered_out": a.is_filtered_out,
        "filter_reason": a.filter_reason,
        "summary_text": a.summary_text,
        "tldr_zh": clean_zh,
        "tldr_en": clean_en,
        "highlights": bi_highlights["zh"],
        "highlights_en": bi_highlights["en"],
        "en_mentions": en_mentions,
        "zh_mentions": zh_mentions,
        "enrichment": _loads(a.enrichment_json, {}),
        "is_bilingual": bool(en_mentions and zh_mentions),
        "has_review": has_review,
        "note_count": note_count,
        "published_at": pub_dt.isoformat() if pub_dt else None,
        "published_ym": format_published_ym(pub_dt, a.arxiv_id),
        "era_index": era_index,
        "era_short": era_short,
        "era_label": era_label_zh,
        "era_label_en": era_label_en,
        "discovered_at": a.discovered_at.isoformat() if a.discovered_at else None,
    }
    if lineage_context is not None:
        payload["lineage_context"] = lineage_context
    return payload


def serialize_review(r: DeepReview) -> dict[str, Any]:
    return {
        "id": r.id,
        "artifact_id": r.artifact_id,
        "extraction_mode": r.extraction_mode,
        "review_mode": r.review_mode,
        "deconstruction_md": r.deconstruction_md,
        "critique_md": r.critique_md,
        "synthesis_md": r.synthesis_md,
        "deconstruction_en_md": getattr(r, "deconstruction_en_md", "") or r.deconstruction_md,
        "critique_en_md": getattr(r, "critique_en_md", "") or r.critique_md,
        "synthesis_en_md": getattr(r, "synthesis_en_md", "") or r.synthesis_md,
        "hypotheses": _loads(r.hypotheses_json, []),
        "extracted_equations": _loads(r.extracted_equations_json, []),
        "extracted_code": _loads(r.extracted_code_json, []),
        "vault_path": r.vault_path,
        "reviewed_at": r.reviewed_at.isoformat() if r.reviewed_at else None,
    }


def serialize_edge(e: LineageEdge) -> dict[str, Any]:
    short_zh = shorten_delta_label(e.delta_summary, e.relation_type, e.mechanism_delta_short or "")
    en_sum = getattr(e, "delta_summary_en", "") or ""
    short_en = shorten_delta_label_en(
        en_sum, e.relation_type, getattr(e, "mechanism_delta_short_en", "") or ""
    )
    return {
        "id": e.id,
        "from_key": e.from_key,
        "to_key": e.to_key,
        "relation_type": e.relation_type,
        "mechanism_delta_short": short_zh,
        "mechanism_delta_short_en": short_en,
        "delta_summary": e.delta_summary,
        "delta_summary_en": en_sum or short_en,
    }


def serialize_briefing(b: ResearchBriefing, citations_map: dict[str, dict[str, Any]]) -> dict[str, Any]:
    cited_keys = _loads(b.cited_keys_json, [])
    return {
        "scope": b.scope,
        "lang": getattr(b, "lang", "zh"),
        "period_label": b.period_label,
        "headline": b.headline,
        "executive_summary": b.executive_summary,
        "threads": _loads(b.threads_json, []),
        "tensions": _loads(b.tensions_json, []),
        "cited_keys": cited_keys,
        "citations": {k: citations_map[k] for k in cited_keys if k in citations_map},
        "updated_at": b.updated_at.isoformat() if b.updated_at else None,
    }


def serialize_hypothesis(h: ResearchHypothesis) -> dict[str, Any]:
    return {
        "id": h.id,
        "source_canonical_key": h.source_canonical_key,
        "title": h.title,
        "title_en": getattr(h, "title_en", "") or h.title,
        "bridged_pillars": _loads(h.bridged_pillars_json, []),
        "core_claim": h.core_claim,
        "core_claim_en": getattr(h, "core_claim_en", "") or h.core_claim,
        "toy_experiment_design": h.toy_experiment_design,
        "toy_experiment_design_en": getattr(h, "toy_experiment_design_en", "") or h.toy_experiment_design,
        "falsification_criterion": h.falsification_criterion,
        "falsification_criterion_en": getattr(h, "falsification_criterion_en", "") or h.falsification_criterion,
        "status": h.status,
        "researcher_notes": h.researcher_notes,
        "created_at": h.created_at.isoformat() if h.created_at else None,
        "updated_at": h.updated_at.isoformat() if h.updated_at else None,
    }


def serialize_note(n: ResearchNote, paper_brief: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "id": n.id,
        "canonical_key": n.canonical_key,
        "section_key": n.section_key or "general",
        "anchor_quote": n.anchor_quote or "",
        "title": n.title or "",
        "content_md": n.content_md or "",
        "tags": _loads(n.tags_json, []),
        "is_pinned": bool(n.is_pinned),
        "paper": paper_brief,
        "created_at": n.created_at.isoformat() if n.created_at else None,
        "updated_at": n.updated_at.isoformat() if n.updated_at else None,
    }


def serialize_source_run(sr: SourceRun) -> dict[str, Any]:
    return {
        "id": sr.id,
        "source_id": sr.source_id,
        "source_name": sr.source_name,
        "lang": sr.lang,
        "status": sr.status,
        "items_fetched": sr.items_fetched,
        "items_kept": sr.items_kept,
        "items_filtered": sr.items_filtered,
        "error_message": sr.error_message,
        "ran_at": sr.ran_at.isoformat() if sr.ran_at else None,
    }


class AskQuestionRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=2000)
    lang: str = "zh"


class NoteCreateRequest(BaseModel):
    canonical_key: str | None = None
    section_key: str = "general"
    anchor_quote: str = ""
    title: str = ""
    content_md: str = ""
    tags: list[str] = Field(default_factory=list)
    is_pinned: bool = False


class NoteUpdateRequest(BaseModel):
    title: str | None = None
    content_md: str | None = None
    anchor_quote: str | None = None
    section_key: str | None = None
    tags: list[str] | None = None
    is_pinned: bool | None = None


class HypothesisCreateRequest(BaseModel):
    source_canonical_key: str = "manual"
    title: str = Field(..., min_length=3, max_length=500)
    title_en: str = ""
    bridged_pillars: list[str] = Field(default_factory=list)
    core_claim: str = Field(..., min_length=5)
    core_claim_en: str = ""
    toy_experiment_design: str = Field(..., min_length=5)
    toy_experiment_design_en: str = ""
    falsification_criterion: str = Field(..., min_length=5)
    falsification_criterion_en: str = ""
    status: str = "proposed"
    researcher_notes: str = ""


class HypothesisUpdateRequest(BaseModel):
    status: str | None = None
    researcher_notes: str | None = None


class OpsDeepDiveRequest(BaseModel):
    target: str = Field(..., min_length=4, max_length=256)
