from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Callable

from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.briefing import (
    build_bilingual_highlights,
    ensure_research_briefings,
    infer_moniker,
    infer_published_at,
    infer_subtopic,
)
from ai_deep_research.config import settings
from ai_deep_research.extractors.github import extract_github_training_code
from ai_deep_research.extractors.latex import LatexBundle, extract_arxiv_latex
from ai_deep_research.ingestors.radar import extract_arxiv_id, fetch_arxiv_metadata
from ai_deep_research.lineage import recall_and_link_lineage
from ai_deep_research.llm import llm_client
from ai_deep_research.models import DeepReview, TechArtifact, WorkbenchSetting
from ai_deep_research.storage import storage
from ai_deep_research.taxonomy import classify_and_score

logger = logging.getLogger(__name__)

ProgressCallback = Callable[[str, str], None]

AI_REVIEW_MODES = {"curated_monograph", "ai_synthesized", "llm"}


def load_deep_read_skill_prompt(session: Session | None = None) -> str:
    """Load the active AI Deep-Reading Skill specification (user custom override or config/deep_read_skill.md)."""
    if session is not None:
        custom = session.scalar(select(WorkbenchSetting).where(WorkbenchSetting.key == "deep_read_skill"))
        if custom and custom.value_json:
            try:
                data = json.loads(custom.value_json)
                prompt = str(data.get("instructions_md") or "").strip()
                if prompt:
                    return prompt
            except Exception:
                pass
    skill_path = settings.config_dir / "deep_read_skill.md"
    if skill_path.exists():
        return skill_path.read_text(encoding="utf-8").strip()
    return (
        "You are a Principal AI Research Scientist. Distill this paper into a rigorous, opinionated "
        "3-act Deep Reading Monograph without copying raw abstracts or raw LaTeX tabular dumps."
    )


def _export_vault_note(artifact: TechArtifact, review: DeepReview) -> str:
    safe_key = artifact.canonical_key.replace(":", "_").replace("/", "_")
    frontmatter = [
        "---",
        f'canonical_key: "{artifact.canonical_key}"',
        f'title: "{artifact.title.replace(chr(34), chr(39))}"',
        f'subtopic: "{artifact.subtopic}"',
        f'primary_pillar: "{artifact.primary_pillar}"',
        f'review_mode: "{review.review_mode}"',
        "---",
        "",
    ]
    body = "\n\n---\n\n".join([review.deconstruction_md, review.critique_md, review.synthesis_md])
    path = storage.save_vault_note(f"{safe_key}.md", "\n".join(frontmatter) + body)
    return str(path)


def _compose_ai_monograph_pair(
    *,
    title: str,
    tex_sample: str,
    code_snippets: list[dict[str, Any]],
    enrichment_summary: str,
    skill_prompt: str,
) -> tuple[tuple[str, str, str], tuple[str, str, str]]:
    """Invoke the configured LLM with the pluggable Deep-Read Skill to produce pure ZH & EN distilled acts."""
    code_ctx = "\n\n".join(
        f"// {sn.get('repo', '')}/{sn.get('path', '')}\n{sn.get('code', '')[:2500]}"
        for sn in code_snippets[:3]
    )
    context_block = (
        f"Paper Title: {title}\n"
        f"Community & Reproducibility Context: {enrichment_summary}\n\n"
        f"=== MANUSCRIPT SOURCE ===\n{tex_sample[:48000]}\n\n"
        f"=== CODE IMPLEMENTATION ===\n{code_ctx[:8000]}"
    )

    zh_p1 = llm_client.generate(
        f"{context_block}\n\n"
        "请严格遵循系统精读协议，使用纯正、凝练的中文学术语言撰写 **第一幕：第一性原理与核心机制推导**。\n"
        "要求：\n"
        "1. 绝不摘抄原文英文摘要，完全用你自己的分析语言直击痛点与机制本质；\n"
        "2. 仅保留最关键的 1-3 个核心数学更新方程（使用 $$...$$），并逐项解释物理与优化含义；\n"
        "3. 若有开源代码，指出核心算子如何落地。",
        role="pass1",
        system_instruction=skill_prompt,
    )
    zh_p2 = llm_client.generate(
        f"{context_block[:36000]}\n\n"
        "请严格遵循系统精读协议，使用纯正中文撰写 **第二幕：关键实证结论、消融证据与规模化边界**。\n"
        "要求：提炼最有说服力的定量实验结论（或整理为清晰的 Markdown 对比表，严禁粘贴原始 LaTeX tabular 代码），并犀利指出显存/通信开销、超参敏感度或潜在失效边界。",
        role="pass2",
        system_instruction=skill_prompt,
    )
    zh_p3 = llm_client.generate(
        f"{context_block[:26000]}\n\n"
        "请严格遵循系统精读协议，使用纯正中文撰写 **第三幕：演化谱系增量（Δ）与可迁移研究启示**。\n"
        "要求：阐明其相比前驱工作的精确机制跃迁，并给出 2-3 条值得研究者记入笔记的设计范式或开放问题。",
        role="pass3",
        system_instruction=skill_prompt,
    )

    if not (zh_p1 and zh_p2 and zh_p3):
        raise RuntimeError(
            "AI_GENERATION_FAILED: 模型调用未能返回完整精读内容，请检查 API Key 配额或网络连接。"
        )

    en_p1 = llm_client.generate(
        f"{context_block[:38000]}\n\n"
        "Following the Deep-Reading Skill Protocol, write **Act I: First Principles & Core Mechanism** in crisp, idiomatic English (zero raw abstract copy-paste; explain the 1-3 load-bearing $$...$$ equations intuitively).",
        role="pass1",
        system_instruction=skill_prompt,
    ) or ""
    en_p2 = llm_client.generate(
        f"{context_block[:30000]}\n\n"
        "Following the Deep-Reading Skill Protocol, write **Act II: Empirical Verdict, Key Numbers & Scaling Boundaries** in crisp English (clean prose or Markdown tables only — never raw LaTeX tabular).",
        role="pass2",
        system_instruction=skill_prompt,
    ) or ""
    en_p3 = llm_client.generate(
        f"{context_block[:24000]}\n\n"
        "Following the Deep-Reading Skill Protocol, write **Act III: Lineage Delta & Actionable Research Takeaways** in crisp English.",
        role="pass3",
        system_instruction=skill_prompt,
    ) or ""

    return (zh_p1.strip(), zh_p2.strip(), zh_p3.strip()), (en_p1.strip(), en_p2.strip(), en_p3.strip())


def run_deep_dive(
    session: Session,
    target_key_or_arxiv: str,
    *,
    progress_cb: ProgressCallback | None = None,
) -> tuple[TechArtifact, DeepReview]:
    """Execute genuine AI-distilled Deep Reading monograph generation (never dumps raw unprocessed source)."""

    def _emit(step: str, msg: str) -> None:
        if progress_cb:
            progress_cb(step, msg)

    raw = target_key_or_arxiv.strip()
    aid = extract_arxiv_id(raw)
    canonical_key = raw if raw.startswith(("arxiv:", "repo:", "url:")) else (f"arxiv:{aid}" if aid else raw)

    _emit("1/4 Metadata", f"Resolving {canonical_key}...")
    artifact = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == canonical_key))
    if artifact is None and aid:
        cand = fetch_arxiv_metadata(aid)
        if cand is None:
            raise ValueError(f"Could not resolve arXiv metadata: {aid}")
        cls = classify_and_score(
            cand.title,
            cand.summary_text,
            has_github=bool(cand.github_repo),
            en_mentions=cand.en_mentions,
        )
        pub_dt = infer_published_at(cand.arxiv_id, cand.published_at)
        tldr_zh, tldr_en, bi_highlights = build_bilingual_highlights(
            title=cand.title,
            summary_text=cand.summary_text,
            primary_pillar=cls.primary_pillar,
            shackles=cls.shackles,
            github_repo=cand.github_repo,
        )
        artifact = TechArtifact(
            canonical_key=cand.canonical_key,
            artifact_type="paper",
            title=cand.title,
            short_moniker=infer_moniker(cand.title),
            authors=cand.authors,
            primary_url=cand.primary_url,
            arxiv_id=cand.arxiv_id,
            github_repo=cand.github_repo,
            primary_pillar=cls.primary_pillar,
            secondary_pillars_json=json.dumps(cls.secondary_pillars, ensure_ascii=False),
            shackles_json=json.dumps(cls.shackles, ensure_ascii=False),
            subtopic=infer_subtopic(cand.title, cand.summary_text, cls.primary_pillar),
            lineage_role="extends",
            paradigm_score=cls.paradigm_score,
            rigor_score=cls.rigor_score,
            resonance_score=cls.resonance_score,
            total_score=cls.total_score,
            tier="deep_dive",
            is_filtered_out=False,
            summary_text=cand.summary_text,
            tldr_zh=tldr_zh,
            tldr_en=tldr_en,
            highlights_json=json.dumps(bi_highlights, ensure_ascii=False),
            en_mentions_json=json.dumps(cand.en_mentions, ensure_ascii=False),
            zh_mentions_json="[]",
            published_at=pub_dt,
        )
        session.add(artifact)
        session.flush()
    elif artifact is None:
        raise ValueError(f"Artifact not found: {target_key_or_arxiv}")

    # Check if already has a curated AI monograph and no live LLM credentials are set
    existing_ai_rev = session.scalar(
        select(DeepReview)
        .where(DeepReview.artifact_id == artifact.id, DeepReview.review_mode.in_(AI_REVIEW_MODES))
        .order_by(DeepReview.reviewed_at.desc())
    )
    if not llm_client.is_vertex_ready:
        if existing_ai_rev is not None:
            return artifact, existing_ai_rev
        raise RuntimeError(
            "AI_CREDENTIALS_REQUIRED: 当前尚未配置 AI 精读模型凭证。请前往左下角「设置 → AI 精读引擎与 Skill」填入 Gemini API Key（或配置 Vertex AI），系统只展示真正经 AI 深度提炼后的精读手稿，绝不拿原文摘要充数。"
        )

    _emit("2/4 LaTeX Source", f"Reading arXiv manuscript ({artifact.arxiv_id or artifact.canonical_key})...")
    if artifact.arxiv_id:
        bundle = extract_arxiv_latex(artifact.arxiv_id, fallback_summary=artifact.summary_text)
    else:
        bundle = LatexBundle(
            arxiv_id=artifact.canonical_key,
            extraction_mode="abstract_only",
            full_tex=artifact.summary_text,
        )

    _emit("3/4 Code & Signals", f"Inspecting code ({artifact.github_repo or 'none'}) & peer signals...")
    code_snippets = extract_github_training_code(artifact.github_repo)
    try:
        from ai_deep_research.enrichers.pipeline import enrich_artifact

        enrich_artifact(session, artifact)
    except Exception as exc:
        logger.warning("Enrichment skipped for %s: %s", artifact.canonical_key, exc)

    enrichment = json.loads(artifact.enrichment_json or "{}")
    scholar = enrichment.get("scholar") or {}
    openreview = (enrichment.get("discussions") or {}).get("openreview") or {}
    enrichment_summary = (
        f"Citations={scholar.get('citation_count', 0)}, "
        f"Labs={', '.join(scholar.get('labs') or [])}, "
        f"Venue={openreview.get('venue', '')}, "
        f"Ratings={', '.join(openreview.get('ratings') or [])}"
    )

    _emit("4/4 AI Distillation", "Synthesizing AI Deep Reading monograph via Skill protocol...")
    skill_prompt = load_deep_read_skill_prompt(session)
    (decon_zh, crit_zh, synth_zh), (decon_en, crit_en, synth_en) = _compose_ai_monograph_pair(
        title=artifact.title,
        tex_sample=bundle.full_tex,
        code_snippets=code_snippets,
        enrichment_summary=enrichment_summary,
        skill_prompt=skill_prompt,
    )

    review = DeepReview(
        artifact_id=artifact.id,
        extraction_mode=bundle.extraction_mode,
        review_mode="ai_synthesized",
        deconstruction_md=decon_zh,
        critique_md=crit_zh,
        synthesis_md=synth_zh,
        deconstruction_en_md=decon_en or decon_zh,
        critique_en_md=crit_en or crit_zh,
        synthesis_en_md=synth_en or synth_zh,
        hypotheses_json="[]",
        extracted_equations_json="[]",
        extracted_code_json="[]",
    )
    session.add(review)
    artifact.tier = "deep_dive"
    session.flush()

    review.vault_path = _export_vault_note(artifact, review)
    recall_and_link_lineage(session, artifact, tex_text=bundle.full_tex, citations=bundle.citations)
    try:
        from ai_deep_research.graph_evolution import run_weekly_graph_evolution

        run_weekly_graph_evolution(
            session,
            trigger_source="ai_deep_read",
            focus_keys={artifact.canonical_key},
        )
    except Exception as exc:
        logger.warning("Incremental graph evolution after deep-read skipped: %s", exc)
    ensure_research_briefings(session)
    session.flush()
    return artifact, review

