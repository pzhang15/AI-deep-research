from __future__ import annotations

from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class TechArtifact(Base):
    """Core research paper, open-source implementation, or lab research post."""

    __tablename__ = "tech_artifacts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    canonical_key: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    artifact_type: Mapped[str] = mapped_column(String(32), default="paper", nullable=False)  # paper|repo|blog
    title: Mapped[str] = mapped_column(String(512), nullable=False)
    title_zh: Mapped[str] = mapped_column(String(512), default="", nullable=False)
    headline_en: Mapped[str] = mapped_column(String(512), default="", nullable=False)
    short_moniker: Mapped[str] = mapped_column(String(128), default="", nullable=False)
    authors: Mapped[str] = mapped_column(Text, default="", nullable=False)
    primary_url: Mapped[str] = mapped_column(String(1024), nullable=False)
    arxiv_id: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    github_repo: Mapped[str | None] = mapped_column(String(255), nullable=True)
    is_seed_lineage: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)
    is_bookmarked: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)

    # Research stream & semantic grouping
    primary_pillar: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    secondary_pillars_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    shackles_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    custom_tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    subtopic: Mapped[str] = mapped_column(String(128), default="", nullable=False)
    lineage_role: Mapped[str] = mapped_column(String(32), default="extends", nullable=False)

    # Internal pipeline admission gate scores (not surfaced as UI ranking)
    resonance_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    rigor_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    paradigm_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    total_score: Mapped[float] = mapped_column(Float, default=0.0, index=True, nullable=False)
    tier: Mapped[str] = mapped_column(String(32), default="radar", index=True, nullable=False)

    is_filtered_out: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)
    filter_reason: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Purely separated bilingual summaries & structured Paper Highlights ({zh: {...}, en: {...}})
    summary_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    tldr_zh: Mapped[str] = mapped_column(Text, default="", nullable=False)
    tldr_en: Mapped[str] = mapped_column(Text, default="", nullable=False)
    highlights_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    en_mentions_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    zh_mentions_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)

    enrichment_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    embedding_json: Mapped[str | None] = mapped_column(Text, nullable=True)

    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True, nullable=True)
    discovered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    reviews: Mapped[list["DeepReview"]] = relationship(
        "DeepReview",
        back_populates="artifact",
        cascade="all, delete-orphan",
        order_by="desc(DeepReview.reviewed_at)",
    )


class DeepReview(Base):
    """Source-level Deep Reading essay: first-principles, math-code grounding, critique & synthesis."""

    __tablename__ = "deep_reviews"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    artifact_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("tech_artifacts.id", ondelete="CASCADE"), index=True, nullable=False
    )
    extraction_mode: Mapped[str] = mapped_column(String(32), default="latex_eprint", nullable=False)
    review_mode: Mapped[str] = mapped_column(String(32), default="structural_dossier", nullable=False)

    deconstruction_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    critique_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    synthesis_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    deconstruction_en_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    critique_en_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    synthesis_en_md: Mapped[str] = mapped_column(Text, default="", nullable=False)

    hypotheses_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    extracted_equations_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    extracted_code_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    vault_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    reviewed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    artifact: Mapped["TechArtifact"] = relationship("TechArtifact", back_populates="reviews")


class LineageEdge(Base):
    """Directed intellectual evolution edge between two canonical_key papers (bilingual)."""

    __tablename__ = "lineage_edges"
    __table_args__ = (UniqueConstraint("from_key", "to_key", "relation_type", name="uq_lineage_edge"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    from_key: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    to_key: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    relation_type: Mapped[str] = mapped_column(String(32), default="extends", nullable=False)
    mechanism_delta_short: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    mechanism_delta_short_en: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    delta_summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    delta_summary_en: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class ResearchBriefing(Base):
    """Synthesized AI Field Summary across active papers in a (scope, lang) pair."""

    __tablename__ = "research_briefings"
    __table_args__ = (UniqueConstraint("scope", "lang", name="uq_briefing_scope_lang"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    scope: Mapped[str] = mapped_column(String(64), index=True, nullable=False)  # global | P1..P5
    lang: Mapped[str] = mapped_column(String(16), default="zh", index=True, nullable=False)  # zh | en
    period_label: Mapped[str] = mapped_column(String(128), default="", nullable=False)
    headline: Mapped[str] = mapped_column(String(512), nullable=False)
    executive_summary: Mapped[str] = mapped_column(Text, nullable=False)
    threads_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    tensions_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    cited_keys_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class WorkbenchSetting(Base):
    """Persisted user workbench settings, source overrides, and custom RSS feeds."""

    __tablename__ = "workbench_settings"

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    value_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class ResearchHypothesis(Base):
    """Falsifiable cross-pillar hypothesis & 24h single-GPU toy experiment card."""

    __tablename__ = "research_hypotheses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source_canonical_key: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(512), nullable=False)
    title_en: Mapped[str] = mapped_column(String(512), default="", nullable=False)
    bridged_pillars_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    core_claim: Mapped[str] = mapped_column(Text, nullable=False)
    core_claim_en: Mapped[str] = mapped_column(Text, default="", nullable=False)
    toy_experiment_design: Mapped[str] = mapped_column(Text, nullable=False)
    toy_experiment_design_en: Mapped[str] = mapped_column(Text, default="", nullable=False)
    falsification_criterion: Mapped[str] = mapped_column(Text, nullable=False)
    falsification_criterion_en: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="proposed", index=True, nullable=False)
    researcher_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class SourceRun(Base):
    """Health & telemetry log for multi-source ingestion runs."""

    __tablename__ = "source_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    source_name: Mapped[str] = mapped_column(String(255), nullable=False)
    lang: Mapped[str] = mapped_column(String(16), default="en", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="ok", nullable=False)
    items_fetched: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    items_kept: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    items_filtered: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    ran_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class ResearchNote(Base):
    """Researcher note bound either to a specific paper/section in Deep Reading Studio or standalone."""

    __tablename__ = "research_notes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    canonical_key: Mapped[str | None] = mapped_column(String(255), index=True, nullable=True)
    section_key: Mapped[str] = mapped_column(String(64), default="general", nullable=False)
    anchor_quote: Mapped[str] = mapped_column(Text, default="", nullable=False)
    title: Mapped[str] = mapped_column(String(512), default="", nullable=False)
    content_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class ArtifactVector(Base):
    """Decoupled compact binary float16 vector store for sub-10ms SIMD semantic search & O(log N) ER."""

    __tablename__ = "artifact_vectors"

    canonical_key: Mapped[str] = mapped_column(String(255), primary_key=True)
    dim: Mapped[int] = mapped_column(Integer, default=512, nullable=False)
    model_name: Mapped[str] = mapped_column(String(64), default="hybrid-f16-512", nullable=False)
    vector_f16: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class SourceWatermark(Base):
    """Incremental cursor / watermark per harvester source to avoid redundant full-page rescans."""

    __tablename__ = "source_watermarks"

    source_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    last_published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_cursor: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    total_harvested: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class PipelineJob(Base):
    """Persistent SQLite-backed job queue for decoupled worker execution & OTA graceful drain lock."""

    __tablename__ = "pipeline_jobs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    job_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False)  # harvest|enrich|llm_distill|deep_read|backup
    status: Mapped[str] = mapped_column(String(32), default="queued", index=True, nullable=False)  # queued|running|completed|failed
    priority: Mapped[int] = mapped_column(Integer, default=50, index=True, nullable=False)
    payload_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    result_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    worker_pid: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class OntologyConceptNode(Base):
    """Dynamically persisted & AI-evolvable Methodology/Tooling Ontology Node."""

    __tablename__ = "ontology_concept_nodes"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    lane: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    era_index: Mapped[int] = mapped_column(Integer, default=4, index=True, nullable=False)
    year_hint: Mapped[str] = mapped_column(String(64), default="2025+", nullable=False)
    is_modern_synthesis: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)
    source_mode: Mapped[str] = mapped_column(String(32), default="seed", index=True, nullable=False)  # seed|ai_evolved

    name_zh: Mapped[str] = mapped_column(String(512), nullable=False)
    name_en: Mapped[str] = mapped_column(String(512), nullable=False)
    short_zh: Mapped[str] = mapped_column(String(160), nullable=False)
    short_en: Mapped[str] = mapped_column(String(160), nullable=False)
    subtitle_zh: Mapped[str] = mapped_column(String(512), default="", nullable=False)
    subtitle_en: Mapped[str] = mapped_column(String(512), default="", nullable=False)
    formula: Mapped[str] = mapped_column(Text, default="", nullable=False)

    demystified_zh: Mapped[str] = mapped_column(Text, default="", nullable=False)
    demystified_en: Mapped[str] = mapped_column(Text, default="", nullable=False)
    role_zh: Mapped[str] = mapped_column(Text, default="", nullable=False)
    role_en: Mapped[str] = mapped_column(Text, default="", nullable=False)
    properties_zh_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    properties_en_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    why_important_zh: Mapped[str] = mapped_column(Text, default="", nullable=False)
    why_important_en: Mapped[str] = mapped_column(Text, default="", nullable=False)
    limitations_zh: Mapped[str] = mapped_column(Text, default="", nullable=False)
    limitations_en: Mapped[str] = mapped_column(Text, default="", nullable=False)

    paper_keys_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class OntologyConceptEdge(Base):
    """Dynamically persisted directed operator edge in the AI Tooling & Concept Ontology."""

    __tablename__ = "ontology_concept_edges"
    __table_args__ = (UniqueConstraint("from_id", "to_id", "relation", name="uq_ontology_concept_edge"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    from_id: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    to_id: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    relation: Mapped[str] = mapped_column(String(64), default="generalizes", nullable=False)
    delta_zh: Mapped[str] = mapped_column(Text, default="", nullable=False)
    delta_en: Mapped[str] = mapped_column(Text, default="", nullable=False)
    source_mode: Mapped[str] = mapped_column(String(32), default="seed", nullable=False)  # seed|ai_evolved
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class GraphEvolutionLog(Base):
    """Audit & synthesis changelog of weekly/periodic AI-reviewed knowledge graph reorganizations."""

    __tablename__ = "graph_evolution_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    week_key: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    trigger_source: Mapped[str] = mapped_column(String(64), default="manual", nullable=False)
    synthesis_mode: Mapped[str] = mapped_column(String(32), default="semantic", nullable=False)  # llm|semantic
    reviewed_papers_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    added_ontology_nodes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    added_ontology_edges: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    added_lineage_edges: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    linked_papers_updated: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    headline_zh: Mapped[str] = mapped_column(String(512), default="", nullable=False)
    headline_en: Mapped[str] = mapped_column(String(512), default="", nullable=False)
    summary_zh: Mapped[str] = mapped_column(Text, default="", nullable=False)
    summary_en: Mapped[str] = mapped_column(Text, default="", nullable=False)
    delta_details_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


