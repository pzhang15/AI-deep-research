from __future__ import annotations

import json
import logging
from typing import Any, Callable

from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.briefing import (
    build_bilingual_highlights,
    ensure_research_briefings,
    infer_moniker,
    infer_published_at,
    infer_subtopic,
    resolve_subtopic_entry,
)
from ai_deep_research.extractors.github import extract_github_training_code
from ai_deep_research.extractors.latex import LatexBundle, extract_arxiv_latex
from ai_deep_research.ingestors.radar import extract_arxiv_id, fetch_arxiv_metadata
from ai_deep_research.lineage import recall_and_link_lineage
from ai_deep_research.llm import llm_client
from ai_deep_research.models import DeepReview, ResearchHypothesis, TechArtifact
from ai_deep_research.storage import storage
from ai_deep_research.taxonomy import classify_and_score, load_taxonomy

logger = logging.getLogger(__name__)

ProgressCallback = Callable[[str, str], None]


def _render_editorial_deconstruction_zh(
    artifact: TechArtifact,
    bundle: LatexBundle,
    code_snippets: list[dict[str, Any]],
) -> str:
    lines = [
        "## 第一性原理与核心命题",
        "",
        artifact.tldr_zh,
        "",
        "### 原文英文摘要对照",
        f"> {artifact.summary_text}",
        "",
    ]
    if bundle.sections:
        lines.append("## 论文论证脉络（提取自 `.tex` 章节）")
        for idx, sec in enumerate(bundle.sections[:12], start=1):
            lines.append(f"{idx}. {sec}")
        lines.append("")

    if bundle.equations:
        lines.append("## 核心数学方程推导")
        for idx, eq in enumerate(bundle.equations[:8], start=1):
            lbl = f" · `{eq['label']}`" if eq.get("label") else ""
            lines.append(f"### 方程 {idx}{lbl}")
            lines.append("")
            lines.append("$$")
            lines.append(eq["latex"])
            lines.append("$$")
            lines.append("")
    else:
        lines.append("## 核心数学机制")
        lines.append("_该文未在标准编号环境中单独列出公式，请结合正文与下方代码实现交叉核验。_")
        lines.append("")

    if code_snippets:
        lines.append("## 开源训练与核心模块核验")
        for sn in code_snippets:
            lines.append(f"### `{sn['repo']}/{sn['path']}`")
            lines.append(f"```{sn.get('language', 'python')}")
            lines.append(sn["code"])
            lines.append("```")
            lines.append("")
    return "\n".join(lines)


def _render_editorial_deconstruction_en(
    artifact: TechArtifact,
    bundle: LatexBundle,
    code_snippets: list[dict[str, Any]],
) -> str:
    lines = [
        "## First-Principles Thesis",
        "",
        artifact.tldr_en or artifact.summary_text,
        "",
        "### Abstract",
        f"> {artifact.summary_text}",
        "",
    ]
    if bundle.sections:
        lines.append("## Manuscript Structure (Extracted from `.tex`)")
        for idx, sec in enumerate(bundle.sections[:12], start=1):
            lines.append(f"{idx}. {sec}")
        lines.append("")

    if bundle.equations:
        lines.append("## Core Mathematical Formulations")
        for idx, eq in enumerate(bundle.equations[:8], start=1):
            lbl = f" · `{eq['label']}`" if eq.get("label") else ""
            lines.append(f"### Equation {idx}{lbl}")
            lines.append("")
            lines.append("$$")
            lines.append(eq["latex"])
            lines.append("$$")
            lines.append("")
    else:
        lines.append("## Mathematical Formulation")
        lines.append("_No standalone numbered equation environments were detected in the e-print archive._")
        lines.append("")

    if code_snippets:
        lines.append("## Open-Source Implementation Grounding")
        for sn in code_snippets:
            lines.append(f"### `{sn['repo']}/{sn['path']}`")
            lines.append(f"```{sn.get('language', 'python')}")
            lines.append(sn["code"])
            lines.append("```")
            lines.append("")
    return "\n".join(lines)


def _render_editorial_critique_zh(artifact: TechArtifact, bundle: LatexBundle) -> str:
    enrichment = json.loads(artifact.enrichment_json or "{}")
    scholar = enrichment.get("scholar") or {}
    openreview = (enrichment.get("discussions") or {}).get("openreview") or {}
    gh = (enrichment.get("repro") or {}).get("github") or {}

    lines = [
        "## 学术共同体与复现证据",
        f"- **学术引用与机构**：引用 `{scholar.get('citation_count', 0)}` | 高影响力引用 `{scholar.get('influential_citation_count', 0)}` | 研究机构 `{', '.join(scholar.get('labs') or ['待补充'])}`",
        f"- **代码复现信号**：GitHub 星标 `{gh.get('stars', 0)}` | 训练源码验证 `{'已包含训练实现' if gh.get('has_training_code') else '以仓库内容为准'}`",
    ]
    if openreview.get("venue") or openreview.get("ratings"):
        lines.append(
            f"- **同行评审记录**：`{openreview.get('venue') or 'OpenReview'}` · 评分 `{', '.join(openreview.get('ratings') or ['暂无'])}`"
        )
    lines.append("")

    if openreview.get("weaknesses"):
        lines.append("### 同行评审关键质疑摘录")
        for idx, w in enumerate(openreview["weaknesses"], start=1):
            lines.append(f"{idx}. {w}")
        lines.append("")

    lines.extend(
        [
            "## 规模化边界与隐含假设审视",
            "- **分布式并行与访存瓶颈**：核查状态递推或动态路由在跨卡张量并行与长序列并行下的同步通信及显存带宽压力。",
            "- **长周期动力学稳定性**：若涉及快权重更新或强化学习裁剪，需排查超长步数下的梯度漂移、熵坍缩或表征有效秩退化。",
            "- **同算力基线公平性**：核验消融实验是否在同等算力预算与经尺度迁移精调的强基线下成立。",
            "",
            "## 原文主实验与消融表索引",
        ]
    )
    if bundle.tables:
        for idx, tbl in enumerate(bundle.tables[:6], start=1):
            tag = " · 消融重点" if tbl.get("is_ablation") == "true" else ""
            lines.append(f"### 表 {idx}{tag}：{tbl['caption']}")
            lines.append("```latex")
            lines.append(tbl["raw_excerpt"][:700])
            lines.append("```")
            lines.append("")
    else:
        lines.append("_未在主文件中检出浮动表格环境，建议参阅原论文附录实验曲线。_")
    return "\n".join(lines)


def _render_editorial_critique_en(artifact: TechArtifact, bundle: LatexBundle) -> str:
    enrichment = json.loads(artifact.enrichment_json or "{}")
    scholar = enrichment.get("scholar") or {}
    openreview = (enrichment.get("discussions") or {}).get("openreview") or {}
    gh = (enrichment.get("repro") or {}).get("github") or {}

    lines = [
        "## Community & Reproducibility Signals",
        f"- **Academic Impact**: Citations `{scholar.get('citation_count', 0)}` | Influential `{scholar.get('influential_citation_count', 0)}` | Labs `{', '.join(scholar.get('labs') or ['Unspecified'])}`",
        f"- **Code Reproducibility**: GitHub Stars `{gh.get('stars', 0)}` | Training Code `{'Verified' if gh.get('has_training_code') else 'Pending manual check'}`",
    ]
    if openreview.get("venue") or openreview.get("ratings"):
        lines.append(
            f"- **OpenReview Forum**: `{openreview.get('venue') or 'OpenReview'}` · Ratings `{', '.join(openreview.get('ratings') or ['N/A'])}`"
        )
    lines.append("")

    if openreview.get("weaknesses"):
        lines.append("### Peer Reviewer Critique Excerpts (OpenReview)")
        for idx, w in enumerate(openreview["weaknesses"], start=1):
            lines.append(f"{idx}. {w}")
        lines.append("")

    lines.extend(
        [
            "## Scaling Boundaries & Implicit Assumptions",
            "- **Distributed Parallelism & Bandwidth**: Audit inter-device synchronization and HBM bandwidth under Tensor and Context Parallelism.",
            "- **Long-Horizon Stability**: Inspect gradient norm drift, entropy collapse, or effective rank degradation across extended training/inference horizons.",
            "- **Iso-FLOP Baseline Fairness**: Verify whether competing baselines were tuned at matched FLOPs and data throughput.",
            "",
            "## Extracted Experimental & Ablation Tables",
        ]
    )
    if bundle.tables:
        for idx, tbl in enumerate(bundle.tables[:6], start=1):
            tag = " [Ablation]" if tbl.get("is_ablation") == "true" else ""
            lines.append(f"### Table {idx}{tag}: {tbl['caption']}")
            lines.append("```latex")
            lines.append(tbl["raw_excerpt"][:700])
            lines.append("```")
            lines.append("")
    else:
        lines.append("_No standalone `table` environments were extracted from the primary `.tex` source._")
    return "\n".join(lines)


def _generate_structural_hypotheses(artifact: TechArtifact) -> list[dict[str, Any]]:
    primary = artifact.primary_pillar
    secondary = json.loads(artifact.secondary_pillars_json or "[]")
    bridge_target = secondary[0] if secondary else (
        "P4_continual_and_meta_learning" if primary != "P4_continual_and_meta_learning" else "P2_training_dynamics_and_rl"
    )
    second_target = "P5_rsi_and_open_endedness" if primary != "P5_rsi_and_open_endedness" else "P3_agentic_training_and_world_models"
    short_title = artifact.short_moniker or infer_moniker(artifact.title)
    sub_entry = resolve_subtopic_entry(artifact.title, artifact.summary_text, primary, artifact.subtopic)

    return [
        {
            "title": f"将 {short_title} 的核心更新机制引入长程非平稳可塑性维持",
            "title_en": f"Coupling {short_title} Mechanics with Long-Horizon Non-Stationary Plasticity Maintenance",
            "bridged_pillars": [primary, bridge_target],
            "core_claim": f"在非平稳长序列分布漂移下，将 {short_title} 在「{sub_entry['zh']}」上的归纳偏置与神经元再生或矩阵正交约束耦合，可显著延缓后期有效特征秩坍缩。",
            "core_claim_en": f"Under non-stationary distribution shifts, combining {short_title}'s {sub_entry['en']} inductive bias with selective neuron resets or spectral orthogonalization delays late-stage effective rank collapse.",
            "toy_experiment_design": "在单张 24GB GPU 上构造 100M 参数对照模型，采用 5 阶段非平稳算法流对比基线与耦合组的适应损失与稳定秩（总耗时 < 6 小时）。",
            "toy_experiment_design_en": "Train a 100M control model on a single 24GB GPU across a 5-stage non-stationary synthetic stream, measuring adaptation loss and stable rank (< 6 hours).",
            "falsification_criterion": "若经历连续 5 轮分布切换后，改进组泛化准确率提升不足 2.0% 或有效秩衰减斜率与基线无显著差异，则证伪该假说。",
            "falsification_criterion_en": "Falsified if final-stage generalization accuracy improves by < 2.0% or effective rank decay slope matches baseline (p > 0.05).",
        },
        {
            "title": f"在可验证进化闭环中搜索超越手工设计的 {short_title} 算子变体",
            "title_en": f"Discovering Superior {short_title} Operator Variants via Verifiable Evolutionary Search",
            "bridged_pillars": [primary, second_target],
            "core_claim": f"将 {short_title} 中的门控/更新方程抽象为紧凑可变异算子骨架，嵌入质量多样性档案与客观验证器闭环，可自动演化出更优变体。",
            "core_claim_en": f"Abstracting {short_title}'s core update rule into a compact mutable Python kernel inside a quality-diversity evaluator loop uncovers variants outperforming the hand-crafted baseline.",
            "toy_experiment_design": "搭建 24 小时单卡进化沙盒（12 代 × 每代 8 个候选变体），在微型符号归纳基准上以独立留出集通过率作为适应度。",
            "toy_experiment_design_en": "Run a 24h single-GPU evolutionary sandbox (12 generations × 8 candidates) evaluated on held-out symbolic induction accuracy.",
            "falsification_criterion": "若 12 代演化后最优变体在独立留出集上未能超越原论文基线至少 3%，则证伪该假说。",
            "falsification_criterion_en": "Falsified if the best evolved kernel after 12 generations fails to beat the original formula by at least 3% on held-out tasks.",
        },
    ]


def _render_editorial_synthesis_zh(artifact: TechArtifact, hypotheses: list[dict[str, Any]]) -> str:
    tax = load_taxonomy()
    shackle_map = {s["id"]: s["name"].split("(")[0].strip() for s in tax.get("shackles", [])}
    shackles = json.loads(artifact.shackles_json or "[]")
    shackle_names = [shackle_map.get(s, s) for s in shackles]

    lines = [
        "## 回应的核心理论瓶颈",
        *([f"- **{name}**" for name in shackle_names] or ["- **底层表达力与训练扩展效率边界**"]),
        "",
        "## 跨领域合流推演",
        "将本工作的核心归纳偏置置于演化谱系中考察：当局部架构/优化改进与「持续神经可塑性维持」及「可验证环境自我改进闭环」结合时，静态预训练模型便向测试期持续自适应系统迈进了一步。",
    ]
    return "\n".join(lines)


def _render_editorial_synthesis_en(artifact: TechArtifact, hypotheses: list[dict[str, Any]]) -> str:
    shackle_en_map = {
        "static_weights": "Static Weights at Inference",
        "fixed_compute_depth": "Fixed Compute Depth per Token",
        "human_data_wall": "Human Supervision Wall & Entropy Collapse",
        "plasticity_loss": "Loss of Plasticity under Continual Shifts",
    }
    shackles = json.loads(artifact.shackles_json or "[]")
    shackle_names = [shackle_en_map.get(s, s) for s in shackles]

    lines = [
        "## Targeted Fundamental Bottlenecks",
        *([f"- **{name}**" for name in shackle_names] or ["- **Expressivity & Compute Scaling Efficiency**"]),
        "",
        "## Cross-Stream Synthesis",
        "Placed within the broader lineage, coupling this inductive bias with continual plasticity maintenance and verifiable evolutionary loops moves static pretrained models closer to adaptive test-time learners.",
    ]
    return "\n".join(lines)


def _export_vault_note(artifact: TechArtifact, review: DeepReview) -> str:
    safe_key = artifact.canonical_key.replace(":", "_").replace("/", "_")
    frontmatter = [
        "---",
        f'canonical_key: "{artifact.canonical_key}"',
        f'title: "{artifact.title.replace(chr(34), chr(39))}"',
        f'subtopic: "{artifact.subtopic}"',
        f'primary_pillar: "{artifact.primary_pillar}"',
        "---",
        "",
    ]
    body = "\n\n---\n\n".join([review.deconstruction_md, review.critique_md, review.synthesis_md])
    path = storage.save_vault_note(f"{safe_key}.md", "\n".join(frontmatter) + body)
    return str(path)


def run_deep_dive(
    session: Session,
    target_key_or_arxiv: str,
    *,
    progress_cb: ProgressCallback | None = None,
) -> tuple[TechArtifact, DeepReview]:
    """Execute bilingual source-level Deep Reading manuscript generation."""

    def _emit(step: str, msg: str) -> None:
        if progress_cb:
            progress_cb(step, msg)

    raw = target_key_or_arxiv.strip()
    aid = extract_arxiv_id(raw)
    canonical_key = raw if (raw.startswith(("arxiv:", "repo:", "url:"))) else (f"arxiv:{aid}" if aid else raw)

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

    _emit("2/4 LaTeX Source", f"Unpacking arXiv e-print ({artifact.arxiv_id or artifact.canonical_key})...")
    if artifact.arxiv_id:
        bundle = extract_arxiv_latex(artifact.arxiv_id, fallback_summary=artifact.summary_text)
    else:
        bundle = LatexBundle(arxiv_id=artifact.canonical_key, extraction_mode="abstract_only", full_tex=artifact.summary_text)

    _emit("3/4 Code & Signals", f"Checking code ({artifact.github_repo or 'none'}) & peer reviews...")
    code_snippets = extract_github_training_code(artifact.github_repo)
    try:
        from ai_deep_research.enrichers.pipeline import enrich_artifact

        enrich_artifact(session, artifact)
    except Exception as exc:
        logger.warning("Multi-dimensional enrichment skipped for %s: %s", artifact.canonical_key, exc)

    _emit("4/4 Synthesis", "Composing bilingual Deep Reading monograph...")
    hypotheses = _generate_structural_hypotheses(artifact)
    review_mode = "structural_dossier"

    deconstruction_en_md = _render_editorial_deconstruction_en(artifact, bundle, code_snippets)
    critique_en_md = _render_editorial_critique_en(artifact, bundle)
    synthesis_en_md = _render_editorial_synthesis_en(artifact, hypotheses)

    if llm_client.is_vertex_ready:
        tex_sample = bundle.full_tex[:55000]
        p1 = llm_client.generate(
            f"请作为资深 AI 研究员，用纯正中文对论文《{artifact.title}》撰写第一部分深度精读手稿「第一性原理与核心数学机制推导」（保留关键 LaTeX $$公式$$，严禁夹杂英文管线术语）：\n\n{tex_sample}",
            role="pass1",
        )
        p2 = llm_client.generate(
            f"请作为资深审稿人，用纯正中文对论文《{artifact.title}》撰写第二部分深度精读手稿「实验消融证据链与规模化边界批判」：\n\n{tex_sample[:35000]}",
            role="pass2",
        )
        p3 = llm_client.generate(
            f"请用纯正中文对论文《{artifact.title}》撰写第三部分深度精读手稿「跨研究脉络合流推演」：\n\n{tex_sample[:25000]}",
            role="pass3",
        )
        if p1 and p2 and p3:
            review_mode = "llm"
            deconstruction_md, critique_md, synthesis_md = p1, p2, p3
        else:
            deconstruction_md = _render_editorial_deconstruction_zh(artifact, bundle, code_snippets)
            critique_md = _render_editorial_critique_zh(artifact, bundle)
            synthesis_md = _render_editorial_synthesis_zh(artifact, hypotheses)
    else:
        deconstruction_md = _render_editorial_deconstruction_zh(artifact, bundle, code_snippets)
        critique_md = _render_editorial_critique_zh(artifact, bundle)
        synthesis_md = _render_editorial_synthesis_zh(artifact, hypotheses)

    review = DeepReview(
        artifact_id=artifact.id,
        extraction_mode=bundle.extraction_mode,
        review_mode=review_mode,
        deconstruction_md=deconstruction_md,
        critique_md=critique_md,
        synthesis_md=synthesis_md,
        deconstruction_en_md=deconstruction_en_md,
        critique_en_md=critique_en_md,
        synthesis_en_md=synthesis_en_md,
        hypotheses_json=json.dumps(hypotheses, ensure_ascii=False),
        extracted_equations_json=json.dumps(bundle.equations, ensure_ascii=False),
        extracted_code_json=json.dumps(code_snippets, ensure_ascii=False),
    )
    session.add(review)
    session.flush()

    review.vault_path = _export_vault_note(artifact, review)

    existing_h_titles = set(
        session.scalars(
            select(ResearchHypothesis.title).where(ResearchHypothesis.source_canonical_key == artifact.canonical_key)
        ).all()
    )
    for h in hypotheses:
        if h["title"] not in existing_h_titles:
            session.add(
                ResearchHypothesis(
                    source_canonical_key=artifact.canonical_key,
                    title=h["title"],
                    title_en=h.get("title_en", ""),
                    bridged_pillars_json=json.dumps(h["bridged_pillars"], ensure_ascii=False),
                    core_claim=h["core_claim"],
                    core_claim_en=h.get("core_claim_en", ""),
                    toy_experiment_design=h["toy_experiment_design"],
                    toy_experiment_design_en=h.get("toy_experiment_design_en", ""),
                    falsification_criterion=h["falsification_criterion"],
                    falsification_criterion_en=h.get("falsification_criterion_en", ""),
                    status="proposed",
                )
            )

    recall_and_link_lineage(session, artifact, tex_text=bundle.full_tex, citations=bundle.citations)
    ensure_research_briefings(session)
    session.flush()
    return artifact, review
