from __future__ import annotations

import json
import logging
from typing import Any, Callable

from sqlalchemy import select
from sqlalchemy.orm import Session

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


def _render_structural_pass1(
    artifact: TechArtifact,
    bundle: LatexBundle,
    code_snippets: list[dict[str, Any]],
) -> str:
    lines = [
        f"# Pass 1 · 第一性原理与源码级数学拆解：{artifact.title}",
        "",
        f"- **Canonical Key**: `{artifact.canonical_key}` | **主支柱**: `{artifact.primary_pillar}`",
        f"- **提取模式**: `{bundle.extraction_mode}`（解析 `.tex` 文件数：`{bundle.file_count}`，提取公式：`{len(bundle.equations)}`，消融/实验表：`{len(bundle.tables)}`）",
        "",
        "## 1. 核心第一性原理抽象",
        artifact.tldr_zh or artifact.summary_text,
        "",
        "### 原始摘要 (Abstract)",
        f"> {artifact.summary_text}",
        "",
    ]
    if bundle.sections:
        lines.append("## 2. 论文结构骨架（从 `.tex` 提取）")
        for idx, sec in enumerate(bundle.sections[:12], start=1):
            lines.append(f"{idx}. {sec}")
        lines.append("")

    if bundle.equations:
        lines.append("## 3. 核心数学机制与原始 LaTeX 公式（直接提取自 arXiv e-print）")
        for idx, eq in enumerate(bundle.equations[:8], start=1):
            lbl = f" · `{eq['label']}`" if eq.get("label") else ""
            lines.append(f"### 公式 {idx}（`{eq['env']}`{lbl}）")
            lines.append("")
            lines.append("$$")
            lines.append(eq["latex"])
            lines.append("$$")
            lines.append("")
    else:
        lines.append("## 3. 核心数学机制")
        lines.append("_未能从 e-print 提取到标准 `equation`/`align` 环境，当前基于摘要模式进行结构化拆解。_")
        lines.append("")

    if code_snippets:
        lines.append("## 4. 训练/架构源码核验（GitHub 提取）")
        for sn in code_snippets:
            lines.append(f"### `{sn['repo']}/{sn['path']}`")
            lines.append(f"```{sn.get('language', 'python')}")
            lines.append(sn["code"])
            lines.append("```")
            lines.append("")
    return "\n".join(lines)


def _render_structural_pass2(artifact: TechArtifact, bundle: LatexBundle) -> str:
    enrichment = json.loads(artifact.enrichment_json or "{}")
    scholar = enrichment.get("scholar") or {}
    openreview = (enrichment.get("discussions") or {}).get("openreview") or {}
    gh = (enrichment.get("repro") or {}).get("github") or {}

    lines = [
        f"# Pass 2 · 毒舌审稿挑刺、同行争议与消融盲区审计",
        "",
        "## 1. 多维信号与同行评议档案",
        f"- **学术影响力**：总引用 `{scholar.get('citation_count', 0)}` | 高影响力引用 `{scholar.get('influential_citation_count', 0)}` | 机构/实验室 `{', '.join(scholar.get('labs') or ['未标注'])}`",
        f"- **工程复现信号**：GitHub Stars `{gh.get('stars', 0)}` | 含训练源码验证 `{'是' if gh.get('has_training_code') else '待人工核验'}`",
    ]
    if openreview.get("venue") or openreview.get("ratings"):
        lines.append(
            f"- **OpenReview 评议**：Venue `{openreview.get('venue') or 'OpenReview Forum'}` | 评分 `{', '.join(openreview.get('ratings') or ['N/A'])}`"
        )
    lines.append("")

    if openreview.get("weaknesses"):
        lines.append("### 真实同行审稿意见摘录（OpenReview Weaknesses）")
        for idx, w in enumerate(openreview["weaknesses"], start=1):
            lines.append(f"{idx}. {w}")
        lines.append("")

    lines.extend(
        [
            "## 2. Scale 边界与隐含假设风险",
            "- **超长序列与硬件利用率边界**：检查测试期更新/状态递推在多卡并行（Tensor / Context Parallel）下的通信同步开销与显存带宽瓶颈。",
            "- **稳定性与梯度/可塑性退化**：若涉及在线快权重更新或强化学习探索，需重点核验长程运行后的梯度爆炸、熵坍缩或表征秩下降风险。",
            "- **公平基线对比**：确认对比基线（Transformer++ / Mamba2 / GRPO 等）是否在同等 FLOPs 与同等数据吞吐下调优超参（如 $\\mu$P 迁移）。",
            "",
            "## 3. 提取出的消融与主实验表格索引",
        ]
    )
    if bundle.tables:
        for idx, tbl in enumerate(bundle.tables[:6], start=1):
            tag = " [消融/对比重点]" if tbl.get("is_ablation") == "true" else ""
            lines.append(f"### Table {idx}{tag}: {tbl['caption']}")
            lines.append("```latex")
            lines.append(tbl["raw_excerpt"][:700])
            lines.append("```")
            lines.append("")
    else:
        lines.append("_未在 `.tex` 中检测到标准 `table` 环境，建议重点人工核查 PDF 附录消融曲线。_")
    return "\n".join(lines)


def _generate_structural_hypotheses(artifact: TechArtifact) -> list[dict[str, Any]]:
    primary = artifact.primary_pillar
    secondary = json.loads(artifact.secondary_pillars_json or "[]")
    bridge_target = secondary[0] if secondary else (
        "P4_continual_and_meta_learning" if primary != "P4_continual_and_meta_learning" else "P2_training_dynamics_and_rl"
    )
    second_target = "P5_rsi_and_open_endedness" if primary != "P5_rsi_and_open_endedness" else "P3_agentic_training_and_world_models"

    short_title = artifact.title.split(":")[0][:48]
    return [
        {
            "title": f"将 {short_title} 的核心更新机制引入跨支柱持续可塑性控制",
            "bridged_pillars": [primary, bridge_target],
            "core_claim": f"在非平稳长序列或多轮环境演化中，将 {short_title} 的核心表征/更新律与选择性神经元再生（Continual Backprop）或矩阵正交约束（Muon）耦合，可显著延缓后期有效秩坍缩。",
            "toy_experiment_design": "在单张 24GB GPU 上构造 100M 参数对照模型，采用 5 阶段非平稳合成算法任务流（Stateful Parity + Needle-in-Haystack），对比原始基线与加入跨支柱正则/再生项后的测试期适应损失与有效特征秩（Effective Rank），总训练耗时 < 6 小时。",
            "falsification_criterion": "若在连续 5 个分布漂移阶段后，改进组在最终阶段的泛化精度提升 < 2.0% 或有效特征秩下降斜率与基线无显著差异（p > 0.05），则证伪该假说。",
        },
        {
            "title": f"面向开放式自我改进闭环的 {short_title} 元演化探索",
            "bridged_pillars": [primary, second_target],
            "core_claim": f"将 {short_title} 中的关键超参/更新规则作为可演化程序基因，嵌入类似 Darwin Gödel Machine / FunSearch 的验证器闭环，能在受控代码或数学推理基准上自动发现超越手工设计的变体。",
            "toy_experiment_design": "搭建 24 小时单卡进化沙盒（12 代 × 每代 8 个候选变体），在小型可验证推理基准（如微型 ARC 规则归纳或 GSM-Symbolic 子集）上用精确执行通过率作为适应度函数。",
            "falsification_criterion": "若经过 12 代演化后，最优演化变体在留出集（Hold-out）上的通过率未能超过原始论文公式基线至少 3%，或全部提升均源于过拟合验证集，则证伪该假说。",
        },
    ]


def _render_structural_pass3(artifact: TechArtifact, hypotheses: list[dict[str, Any]]) -> str:
    tax = load_taxonomy()
    shackle_map = {s["id"]: s["name"] for s in tax.get("shackles", [])}
    shackles = json.loads(artifact.shackles_json or "[]")
    shackle_names = [shackle_map.get(s, s) for s in shackles]

    lines = [
        "# Pass 3 · ASI 跨支柱范式推演与可证伪假说",
        "",
        "## 1. 冲击的四大根本枷锁",
        *[f"- **{name}**" for name in shackle_names],
        "",
        "## 2. 跨支柱融合推演",
        f"本工作立足 `{artifact.primary_pillar}`，其机制若与持续学习（P4）的神经可塑性维持、以及可验证强化学习/开放式演化（P2/P5）耦合，有望把单次前向推理推进为可持续演化的测试期认知过程。",
        "",
        "## 3. 生成的可证伪研究假说（已写入实验看板）",
    ]
    for idx, h in enumerate(hypotheses, start=1):
        lines.extend(
            [
                f"### 假说 {idx}：{h['title']}",
                f"- **桥接支柱**：`{' × '.join(h['bridged_pillars'])}`",
                f"- **核心主张**：{h['core_claim']}",
                f"- **24h 单卡 Toy 实验**：{h['toy_experiment_design']}",
                f"- **证伪判据**：{h['falsification_criterion']}",
                "",
            ]
        )
    return "\n".join(lines)


def _export_vault_note(artifact: TechArtifact, review: DeepReview) -> str:
    safe_key = artifact.canonical_key.replace(":", "_").replace("/", "_")
    frontmatter = [
        "---",
        f'canonical_key: "{artifact.canonical_key}"',
        f'title: "{artifact.title.replace(chr(34), chr(39))}"',
        f'primary_pillar: "{artifact.primary_pillar}"',
        f"total_score: {artifact.total_score}",
        f'extraction_mode: "{review.extraction_mode}"',
        f'review_mode: "{review.review_mode}"',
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
    """Execute the 4-stage source-level deep-dive pipeline for an arXiv ID or canonical_key."""

    def _emit(step: str, msg: str) -> None:
        if progress_cb:
            progress_cb(step, msg)

    raw = target_key_or_arxiv.strip()
    aid = extract_arxiv_id(raw)
    canonical_key = raw if (raw.startswith(("arxiv:", "repo:", "url:"))) else (f"arxiv:{aid}" if aid else raw)

    _emit("1/4 Metadata", f"Resolving metadata for {canonical_key}...")
    artifact = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == canonical_key))
    if artifact is None and aid:
        cand = fetch_arxiv_metadata(aid)
        if cand is None:
            raise ValueError(f"Could not fetch arXiv metadata for {aid}")
        cls = classify_and_score(
            cand.title,
            cand.summary_text,
            has_github=bool(cand.github_repo),
            en_mentions=cand.en_mentions,
        )
        artifact = TechArtifact(
            canonical_key=cand.canonical_key,
            artifact_type="paper",
            title=cand.title,
            authors=cand.authors,
            primary_url=cand.primary_url,
            arxiv_id=cand.arxiv_id,
            github_repo=cand.github_repo,
            primary_pillar=cls.primary_pillar,
            secondary_pillars_json=json.dumps(cls.secondary_pillars, ensure_ascii=False),
            shackles_json=json.dumps(cls.shackles, ensure_ascii=False),
            paradigm_score=cls.paradigm_score,
            rigor_score=cls.rigor_score,
            resonance_score=cls.resonance_score,
            total_score=cls.total_score,
            tier="deep_dive",
            is_filtered_out=False,
            summary_text=cand.summary_text,
            tldr_zh=cand.summary_text[:240],
            en_mentions_json=json.dumps(cand.en_mentions, ensure_ascii=False),
            zh_mentions_json="[]",
            published_at=cand.published_at,
        )
        session.add(artifact)
        session.flush()
    elif artifact is None:
        raise ValueError(f"Artifact not found: {target_key_or_arxiv}")

    # Step 2: Unpack arXiv .tar.gz LaTeX
    _emit("2/4 Unpacking .tar.gz LaTeX", f"Downloading & parsing arXiv e-print for {artifact.arxiv_id or artifact.canonical_key}...")
    if artifact.arxiv_id:
        bundle = extract_arxiv_latex(artifact.arxiv_id, fallback_summary=artifact.summary_text)
    else:
        bundle = LatexBundle(arxiv_id=artifact.canonical_key, extraction_mode="abstract_only", full_tex=artifact.summary_text)

    # Step 3: Extract GitHub Training Code & Multi-Dimensional Enrichment
    _emit("3/4 Extracting Code & Multi-Dim Signals", f"Inspecting GitHub ({artifact.github_repo or 'None'}), Scholar, OpenAlex & OpenReview...")
    code_snippets = extract_github_training_code(artifact.github_repo)
    try:
        from ai_deep_research.enrichers.pipeline import enrich_artifact

        enrich_artifact(session, artifact)
    except Exception as exc:
        logger.warning("Multi-dimensional enrichment skipped for %s: %s", artifact.canonical_key, exc)

    # Step 4: 3-Pass Synthesis (Vertex AI if configured, otherwise high-fidelity structural_dossier)
    _emit("4/4 Vertex AI 3-Pass Synthesis", "Synthesizing Pass 1 Deconstruction, Pass 2 Critique & Pass 3 ASI Hypotheses...")
    hypotheses = _generate_structural_hypotheses(artifact)
    review_mode = "structural_dossier"

    if llm_client.is_vertex_ready:
        tex_sample = bundle.full_tex[:55000]
        p1 = llm_client.generate(
            f"请作为 ASI 架构专家对论文《{artifact.title}》进行 Pass 1 源码级数学与代码拆解（保留关键 LaTeX $$公式$$）：\n\n{tex_sample}",
            role="pass1",
        )
        p2 = llm_client.generate(
            f"请作为顶会毒舌审稿人对论文《{artifact.title}》进行 Pass 2 消融盲区与 Scale 边界挑刺：\n\n{tex_sample[:35000]}",
            role="pass2",
        )
        p3 = llm_client.generate(
            f"请对论文《{artifact.title}》进行 Pass 3 ASI 跨支柱范式推演，并提出 2 个可证伪的 24h 单卡实验假说：\n\n{tex_sample[:25000]}",
            role="pass3",
        )
        if p1 and p2 and p3:
            review_mode = "llm"
            deconstruction_md, critique_md, synthesis_md = p1, p2, p3
        else:
            deconstruction_md = _render_structural_pass1(artifact, bundle, code_snippets)
            critique_md = _render_structural_pass2(artifact, bundle)
            synthesis_md = _render_structural_pass3(artifact, hypotheses)
    else:
        deconstruction_md = _render_structural_pass1(artifact, bundle, code_snippets)
        critique_md = _render_structural_pass2(artifact, bundle)
        synthesis_md = _render_structural_pass3(artifact, hypotheses)

    review = DeepReview(
        artifact_id=artifact.id,
        extraction_mode=bundle.extraction_mode,
        review_mode=review_mode,
        deconstruction_md=deconstruction_md,
        critique_md=critique_md,
        synthesis_md=synthesis_md,
        hypotheses_json=json.dumps(hypotheses, ensure_ascii=False),
        extracted_equations_json=json.dumps(bundle.equations, ensure_ascii=False),
        extracted_code_json=json.dumps(code_snippets, ensure_ascii=False),
    )
    session.add(review)
    session.flush()

    review.vault_path = _export_vault_note(artifact, review)

    # Persist hypotheses if not already present for this artifact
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
                    bridged_pillars_json=json.dumps(h["bridged_pillars"], ensure_ascii=False),
                    core_claim=h["core_claim"],
                    toy_experiment_design=h["toy_experiment_design"],
                    falsification_criterion=h["falsification_criterion"],
                    status="proposed",
                )
            )

    # Recall and link lineage edges
    recall_and_link_lineage(session, artifact, tex_text=bundle.full_tex, citations=bundle.citations)
    session.flush()
    return artifact, review
