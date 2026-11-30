from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ai_deep_research.llm import llm_client
from ai_deep_research.models import LineageEdge, ResearchBriefing, TechArtifact
from ai_deep_research.taxonomy import load_taxonomy

ARXIV_YM_RE = re.compile(r"^(\d{2})(\d{2})\.\d{4,5}")

SUBTOPIC_RULES: list[tuple[str, str, list[str]]] = [
    ("P1_architecture_extensions", "测试期记忆与快权重", ["test-time", "titans", "fast weight", "neural memory", "ttt"]),
    ("P1_architecture_extensions", "状态空间与线性注意力", ["mamba", "deltanet", "delta rule", "state space", "linear attention", "sparse attention", "nsa"]),
    ("P1_architecture_extensions", "隐空间循环深度与无词表", ["coconut", "latent space", "recurrent depth", "looped", "byte latent", "blt"]),
    ("P1_architecture_extensions", "机制可解释性与相变", ["grokking", "sparse autoencoder", "circuit", "superposition"]),
    ("P2_training_dynamics_and_rl", "矩阵正交与二阶优化", ["muon", "soap", "shampoo", "newton-schulz", "second-order", "optimizer"]),
    ("P2_training_dynamics_and_rl", "跨尺度参数化与 Scaling", ["maximal update", "mup", "tensor programs", "scaling law"]),
    ("P2_training_dynamics_and_rl", "可验证强化学习与探索动力学", ["deepseek-r1", "grpo", "dapo", "rlvr", "verifiable", "entropy collapse", "self-play"]),
    ("P3_agentic_training_and_world_models", "隐空间世界模型", ["dreamerv3", "jepa", "i-jepa", "genie", "world model", "interactive environment"]),
    ("P3_agentic_training_and_world_models", "长程端到端 Agent 训练", ["agentic rl", "credit assignment", "multi-turn", "swe-bench"]),
    ("P4_continual_and_meta_learning", "神经可塑性与抗遗忘", ["plasticity", "continual backprop", "dormant neuron", "forgetting"]),
    ("P4_continual_and_meta_learning", "上下文内学习与元优化", ["algorithm distillation", "in-context", "learned optimizer", "velo", "meta-learning"]),
    ("P5_rsi_and_open_endedness", "自修改代码与开放演化", ["darwin gödel", "darwin godel", "funsearch", "alphaevolve", "self-improving", "self-modifying"]),
    ("P5_rsi_and_open_endedness", "自动化科研与流体智能度量", ["ai scientist", "arc-agi", "measure of intelligence", "scientific discovery"]),
]

DEFAULT_PILLAR_SUBTOPIC: dict[str, str] = {
    "P1_architecture_extensions": "架构表达力拓展",
    "P2_training_dynamics_and_rl": "训练与优化动力学",
    "P3_agentic_training_and_world_models": "世界模型与智能体",
    "P4_continual_and_meta_learning": "持续学习与元适应",
    "P5_rsi_and_open_endedness": "开放演化与自改进",
}

SHACKLE_BOTTLENECK_PROSE: dict[str, str] = {
    "static_weights": "传统模型在推理期参数完全冻结，面对超长上下文或新分布规律时无法像生物大脑一样将新经验写入权重，只能依赖高昂且易饱和的键值缓存。",
    "fixed_compute_depth": "标准自回归架构对每个词元施加恒定层数的计算，且被迫将中间思维压扁为离散自然语言词表，限制了复杂组合推理的隐空间并行深度。",
    "human_data_wall": "监督微调与人工思维链标注触及高质量人类语料上限，而朴素强化学习在大规模后训练中极易遭遇策略熵坍缩与探索退化。",
    "plasticity_loss": "深度网络在非平稳持续学习流中会逐渐积累休眠神经元并发生有效特征秩坍缩，导致后期丧失学习新规律的神经可塑性。",
}


def infer_published_at(arxiv_id: str | None, fallback: datetime | None = None) -> datetime | None:
    """Infer publication year-month from standard YYMM.NNNNN arXiv identifier if explicit date is absent."""
    if fallback is not None:
        return fallback if fallback.tzinfo else fallback.replace(tzinfo=timezone.utc)
    if not arxiv_id:
        return None
    m = ARXIV_YM_RE.match(arxiv_id.strip())
    if not m:
        return None
    yy, mm = int(m.group(1)), int(m.group(2))
    year = 2000 + yy if yy < 90 else 1900 + yy
    month = max(1, min(12, mm))
    # Use day 15 as neutral mid-month anchor when only YYMM is encoded
    return datetime(year, month, 15, tzinfo=timezone.utc)


def format_published_ym(dt: datetime | None, arxiv_id: str | None = None) -> str:
    resolved = dt or infer_published_at(arxiv_id)
    if not resolved:
        return "近期收录"
    return f"{resolved.year}.{resolved.month:02d}"


def classify_era_bucket(dt: datetime | None, arxiv_id: str | None = None) -> tuple[int, str, str]:
    """Map publication date into chronological strata for both the Paper Stream and Lineage Metro Map."""
    resolved = dt or infer_published_at(arxiv_id)
    if resolved is None:
        return (5, "2025+", "近期前沿演进")
    y, m = resolved.year, resolved.month
    if y <= 2022:
        return (0, "≤2022", "2019 – 2022 · 理论奠基与早期原点")
    if y == 2023:
        return (1, "2023", "2023 · 状态空间、世界模型与可塑性觉醒")
    if y == 2024 and m <= 6:
        return (2, "2024 H1", "2024 上半年 · 交互环境与测试期适应")
    if y == 2024:
        return (3, "2024 H2", "2024 下半年 · 隐空间推理与新型架构分化")
    if y == 2025 and m <= 2:
        return (4, "2025 Q1", "2025 初 · 神经记忆、矩阵正交与可验证强化学习爆发")
    return (5, "2025 Q2+", "2025 至今 · 开放演化与后训练深水区")


def infer_moniker(title: str, explicit: str = "") -> str:
    if explicit.strip():
        return explicit.strip()
    # Check trailing parenthetical acronym like "... (TTT)" or "... (Coconut)"
    paren = re.search(r"\(([A-Za-z0-9μ²\- ]{2,22})\)\s*$", title.strip())
    if paren:
        return paren.group(1).strip()
    if ":" in title:
        prefix = title.split(":", 1)[0].strip()
        if 2 <= len(prefix) <= 28:
            return prefix
    words = title.split()
    return " ".join(words[:3]) + ("…" if len(words) > 3 else "")


def infer_subtopic(title: str, summary: str, primary_pillar: str, explicit: str = "") -> str:
    if explicit.strip():
        return explicit.strip()
    hay = f"{title} {summary}".lower()
    for pillar, label, kws in SUBTOPIC_RULES:
        if any(kw in hay for kw in kws):
            return label
    return DEFAULT_PILLAR_SUBTOPIC.get(primary_pillar, "前沿基础研究")


def build_default_highlights(
    *,
    title: str,
    summary_text: str,
    tldr_zh: str,
    primary_pillar: str,
    shackles: list[str],
    github_repo: str | None = None,
    predecessor_Summary: str = "",
) -> dict[str, str]:
    """Construct crisp, structured 3-part Paper Highlights (重点) distinct from long-form Deep Reading."""
    clean_tldr = re.sub(r"^\[P\d\]\s*", "", (tldr_zh or "").strip())
    exec_sum = clean_tldr or summary_text[:240].strip()

    first_shackle = shackles[0] if shackles else ""
    bottleneck = SHACKLE_BOTTLENECK_PROSE.get(
        first_shackle,
        "现有主流架构与训练范式在计算扩展效率、长程状态保持或分布外泛化上存在结构性瓶颈。",
    )

    # Extract mechanism sentence from summary_text / tldr
    sentences = [s.strip() for s in re.split(r"(?<=[.!?。；])\s+", summary_text.strip()) if s.strip()]
    mech = clean_tldr if clean_tldr else (sentences[0] if sentences else title)
    if predecessor_Summary:
        mech = f"{predecessor_Summary} {mech}"

    empirical = sentences[-1] if len(sentences) >= 2 else "在核心基准与对照消融中验证了机制有效性。"
    if github_repo:
        verdict = f"{empirical} 论文配套开源仓库（{github_repo}），具备直接核验训练细节与复现实验的条件。"
    else:
        verdict = f"{empirical} 当前建议结合论文消融实验重点审视其在大规模与长序列场景下的算力边界。"

    return {
        "executive_summary": exec_sum,
        "bottleneck": bottleneck,
        "mechanism_delta": mech,
        "empirical_verdict": verdict,
        "reading_worth": "适合关注底层归纳偏置与训练动力学演进时精读核心公式与消融章节。",
    }


def shorten_delta_label(delta_summary: str, relation_type: str, explicit: str = "") -> str:
    if explicit.strip():
        return explicit.strip()
    if not delta_summary:
        return {
            "extends": "延续并深化机制",
            "unifies": "统一多条技术路径",
            "challenges": "提出替代路线与质疑",
            "transfers_to": "跨领域机制迁移",
        }.get(relation_type, "机制演化")
    # Distill concise clause
    cleaned = re.sub(r"^《[^》]+》\s*", "", delta_summary.strip())
    clause = re.split(r"[，。；]", cleaned)[0].strip()
    return clause[:28] + ("…" if len(clause) > 28 else "")


CURATED_BRIEFINGS: list[dict[str, Any]] = [
    {
        "scope": "global",
        "period_label": "领域全景综述 · Paradigm Synthesis",
        "headline": "从静态词元自回归迈向「测试期可塑记忆、隐空间自适应深度与自验证演化」的合流",
        "executive_summary": (
            "纵观近期核心文献，底层研究正在同时松动传统大模型的三大隐含前提："
            "在架构侧，序列建模正从固定容量的线性状态衰减走向测试期在线梯度记忆与连续隐空间循环思考；"
            "在优化与后训练侧，矩阵正交化预条件显著压缩了预训练样本复杂度，而可验证强化学习（RLVR）将算力重心推向测试期自主探索；"
            "更深层的信号在于，持续学习中的「可塑性保持」开始与测试期快权重及代码级自修改智能体发生跨界合流。"
        ),
        "threads": [
            {
                "title": "测试期记忆与精确状态覆写的合流",
                "synthesis": "线性注意力不再止步于门控遗忘：从选择性扫描出发，结合 Delta Rule 精确覆写与惊奇度梯度动量，推理过程本身正在变成一场微型在线学习。",
                "cited_keys": ["arxiv:2312.00752", "arxiv:2407.04620", "arxiv:2412.06464", "arxiv:2501.00663"],
            },
            {
                "title": "摆脱离散语言瓶颈的连续隐空间与动态深度",
                "synthesis": "无论是直接回传隐状态进行广度优先隐式推理，还是预训练共享循环块在测试期按需展开深度，以及字节级动态熵分块，均指向「按信息复杂度自适应分配算力」。",
                "cited_keys": ["arxiv:2412.06769", "arxiv:2502.05171", "arxiv:2412.09871", "arxiv:2502.11089"],
            },
            {
                "title": "训练动力学革新：矩阵正交优化与抗熵坍缩强化学习",
                "synthesis": "预训练侧通过 Newton-Schulz 矩阵正交化突破 AdamW 效率上限；后训练侧在纯 RL 涌现反思能力后，焦点迅速转向抑制策略熵坍缩与长程信用分配。",
                "cited_keys": ["arxiv:2203.03466", "arxiv:2409.11321", "arxiv:2502.16982", "arxiv:2501.12948", "arxiv:2503.14476"],
            },
            {
                "title": "从神经可塑性修复到开放式代码自演化",
                "synthesis": "对抗长期非平稳流中的神经元失活与秩坍缩，不仅支撑了测试期长程记忆，更与结合形式验证器/基准反馈的程序搜索与自修改智能体形成外环呼应。",
                "cited_keys": ["arxiv:2306.13812", "arxiv:2312.02096", "arxiv:2408.06292", "arxiv:2505.22954"],
            },
        ],
        "tensions": [
            {
                "tension": "测试期在线梯度更新的硬件并行效率 vs. 表达力上限",
                "detail": "越复杂的非线性神经记忆（如深层 MLP 快权重）表达力越强，但在超长上下文分块并行（Chunkwise Parallel）与多卡张量切分下的吞吐折损仍是核心工程博弈。",
                "cited_keys": ["arxiv:2407.04620", "arxiv:2501.00663", "arxiv:2412.06464"],
            },
            {
                "tension": "强化学习后训练究竟是在创造新能力，还是放大预训练潜在分布？",
                "detail": "可验证奖励强化学习极易因早期高回报路径锁定而发生熵坍缩；如何在不牺牲收敛速度的前提下维持开放式分布外探索仍无定论。",
                "cited_keys": ["arxiv:2501.12948", "arxiv:2503.14476", "arxiv:1911.01547"],
            },
        ],
    },
    {
        "scope": "P1_architecture_extensions",
        "period_label": "架构与记忆综述 · Stream P1",
        "headline": "序列架构演进主线：从「KV 缓存堆叠」走向「可微神经记忆」与「隐空间循环深度」",
        "executive_summary": (
            "本脉络围绕两个核心问题展开：第一，如何用常数或亚线性状态替代随序列线性膨胀的 KV Cache，同时保留精确联想召回能力；"
            "第二，如何解除「每生成一个词元只能经过固定层数」的算力束缚。两条分支分别演化出了测试期梯度记忆家族与连续隐空间循环推理家族。"
        ),
        "threads": [
            {
                "title": "状态演化支线：Mamba → Gated DeltaNet / TTT → Titans",
                "synthesis": "选择性门控解决了输入依赖过滤，Delta 更新律补齐了键值精确擦写，而 TTT 与 Titans 进一步将状态本身升格为测试期通过自监督惊奇度实时更新的深层网络。",
                "cited_keys": ["arxiv:2312.00752", "arxiv:2412.06464", "arxiv:2407.04620", "arxiv:2501.00663"],
            },
            {
                "title": "自适应算力支线：Coconut · Recurrent Depth · BLT · NSA",
                "synthesis": "在词表边界、注意力稀疏度与层间循环三个正交维度上重塑算力分配，让高熵突变位置与复杂逻辑节点获得远超普通词元的隐状态迭代步数。",
                "cited_keys": ["arxiv:2412.06769", "arxiv:2502.05171", "arxiv:2412.09871", "arxiv:2502.11089"],
            },
        ],
        "tensions": [
            {
                "tension": "混合注意力与纯神经记忆的配比边界",
                "detail": "精确大海捞针拷贝仍高度依赖局部或稀疏精确注意力分支（如 Titans MAC 与 NSA 滑窗），完全抛弃精确注意力是否不可避免有损精确检索？",
                "cited_keys": ["arxiv:2501.00663", "arxiv:2502.11089"],
            }
        ],
    },
    {
        "scope": "P2_training_dynamics_and_rl",
        "period_label": "优化与强化学习综述 · Stream P2",
        "headline": "超越对角一阶优化器与人工监督链：矩阵几何预条件与可验证强化学习的双重突破",
        "executive_summary": (
            "在预训练优化侧，研究者重新审视权重矩阵的谱结构，证明了经过尺度校准的矩阵正交更新（Muon）与特征基旋转（SOAP）可在十亿至百亿参数规模显著击败 AdamW；"
            "在后训练侧，以结果可验证奖励驱动的大规模强化学习成为激发长程反思与测试期算力扩展的标准范式。"
        ),
        "threads": [
            {
                "title": "谱范数与矩阵级优化器：μP → SOAP → Muon",
                "synthesis": "从 μP 确立跨宽度更新尺度不变量，到 SOAP 揭示 Shampoo 特征基上的 Adam 等价性，再到 Muon 用五步 Newton-Schulz 迭代实现轻量级正交化。",
                "cited_keys": ["arxiv:2203.03466", "arxiv:2409.11321", "arxiv:2502.16982"],
            },
            {
                "title": "可验证奖励强化学习动力学：DeepSeek-R1 → DAPO",
                "synthesis": "移除脆弱的过程奖励模型后，纯结果奖励驱动涌现出自我纠错行为；后续开源研究进一步拆解了非对称裁剪对抑制熵坍缩的决定性作用。",
                "cited_keys": ["arxiv:2501.12948", "arxiv:2503.14476"],
            },
        ],
        "tensions": [
            {
                "tension": "大规模分布式并行下矩阵正交化的通信开销",
                "detail": "当模型切分到高维张量并行与专家并行时，跨设备聚合完整矩阵做正交迭代的通信延迟需要与优化步数收益精细权衡。",
                "cited_keys": ["arxiv:2502.16982", "arxiv:2409.11321"],
            }
        ],
    },
    {
        "scope": "P3_agentic_training_and_world_models",
        "period_label": "世界模型与 Agent 综述 · Stream P3",
        "headline": "从像素重建走向抽象潜空间预测与无标注交互世界生成",
        "executive_summary": (
            "智能体脱离静态文本语料的关键在于拥有可反事实推演的内部世界模型。本脉络呈现出两条清晰路径："
            "一是以潜空间动力学支持纯想象策略学习的通用模型强化学习；二是从无动作标注视频中自监督提取抽象表征与隐动作空间。"
        ),
        "threads": [
            {
                "title": "潜空间预测与生成交互沙盒：DreamerV3 · I-JEPA → Genie",
                "synthesis": "摒弃高噪声像素级自回归，在紧凑语义状态或隐动作控制下构建可交互世界模拟器，为长程多步规划提供无限交互环境。",
                "cited_keys": ["arxiv:2301.04104", "arxiv:2301.08243", "arxiv:2402.15391"],
            }
        ],
        "tensions": [
            {
                "tension": "长时程想象推演中的复合误差累积",
                "detail": "多步自回归世界模型在数十步交互后仍易偏离真实物理或代码执行语义，如何引入离散锚点与可验证锚定是关键难题。",
                "cited_keys": ["arxiv:2301.04104", "arxiv:2402.15391"],
            }
        ],
    },
    {
        "scope": "P4_continual_and_meta_learning",
        "period_label": "持续学习与可塑性综述 · Stream P4",
        "headline": "诊断并逆转深度网络的「可塑性丧失」，打通上下文内适应与元学习更新律",
        "executive_summary": (
            "长期以来深度网络默认只做一次性平稳分布训练。本脉络从实验与理论上证实了持续非平稳训练会导致神经元大面积休眠与有效秩退化，"
            "并从选择性神经元再生、上下文轨迹蒸馏与元学习通用优化器三个层面给出了修复方案。"
        ),
        "threads": [
            {
                "title": "可塑性维持与元学习规则：VeLO · Algo Distillation · Continual Backprop",
                "synthesis": "一方面通过持续注入微小随机重初始化维持网络有效秩；另一方面将学习算法本身内化进前向序列上下文或元训练参数中。",
                "cited_keys": ["arxiv:2209.11208", "arxiv:2210.14215", "arxiv:2306.13812"],
            }
        ],
        "tensions": [
            {
                "tension": "保持高可塑性（快速写入新知）与防止灾难性遗忘（守住旧知）的双重困境",
                "detail": "重初始化休眠单元能恢复新任务拟合能力，但在缺乏显式记忆固化机制时仍可能冲刷早期关键稀疏电路。",
                "cited_keys": ["arxiv:2306.13812", "arxiv:2501.00663"],
            }
        ],
    },
    {
        "scope": "P5_rsi_and_open_endedness",
        "period_label": "自演化与开放探索综述 · Stream P5",
        "headline": "可验证环境闭环下的程序进化与实证自修改智能体",
        "executive_summary": (
            "当语言模型与代码执行器、形式化验证器及达尔文式质量-多样性档案库结合时，系统开始越过静态训练分布边界："
            "从搜索全新数学构造，到全流程自动化实验探索，直至智能体直接改写并验证自身的代码架构。"
        ),
        "threads": [
            {
                "title": "进化搜索与自我改写：ARC-AGI · FunSearch · AI Scientist → Darwin Gödel Machine",
                "synthesis": "保留多样化次优跳板（Stepping Stones）的开放式种群演化，配合客观基准测试作为选择压，实现了无需人类手把手设计的持续能力跃迁。",
                "cited_keys": ["arxiv:1911.01547", "arxiv:2312.02096", "arxiv:2408.06292", "arxiv:2505.22954"],
            }
        ],
        "tensions": [
            {
                "tension": "针对评测基准的指标黑客（Reward Hacking）与真正的新算法涌现",
                "detail": "自修改智能体在封闭测试集上演化时存在过拟合评测分布的风险，必须依赖严格的留出集与跨领域泛化检验。",
                "cited_keys": ["arxiv:2505.22954", "arxiv:2408.06292", "arxiv:1911.01547"],
            }
        ],
    },
]


def ensure_research_briefings(session: Session, *, refresh_dynamic: bool = False) -> list[ResearchBriefing]:
    """Seed or refresh AI Field Briefings, weaving in any newly ingested non-seed papers."""
    tax = load_taxonomy()
    kept_non_seeds = session.scalars(
        select(TechArtifact)
        .where(TechArtifact.is_filtered_out.is_(False), TechArtifact.is_seed_lineage.is_(False))
        .order_by(desc(TechArtifact.published_at), desc(TechArtifact.discovered_at))
        .limit(8)
    ).all()

    results: list[ResearchBriefing] = []
    for spec in CURATED_BRIEFINGS:
        scope = spec["scope"]
        threads = list(spec["threads"])

        # Dynamically append newly ingested frontier arrivals thread if radar fetched fresh papers
        scoped_fresh = [
            a for a in kept_non_seeds if scope == "global" or a.primary_pillar == scope
        ][:4]
        if scoped_fresh:
            titles_preview = "、".join(infer_moniker(a.title, a.short_moniker) for a in scoped_fresh[:3])
            threads = [
                {
                    "title": "最新采集入库动态（Recent Arrivals）",
                    "synthesis": f"近期信源新收录 {len(scoped_fresh)} 篇相关研究（含 {titles_preview} 等），已自动归入对应技术脉络并提炼重点速览。",
                    "cited_keys": [a.canonical_key for a in scoped_fresh],
                },
                *threads,
            ]

        all_cited: list[str] = []
        for th in threads:
            for k in th.get("cited_keys", []):
                if k not in all_cited:
                    all_cited.append(k)
        for tn in spec.get("tensions", []):
            for k in tn.get("cited_keys", []):
                if k not in all_cited:
                    all_cited.append(k)

        existing = session.scalar(select(ResearchBriefing).where(ResearchBriefing.scope == scope))
        exec_summary = spec["executive_summary"]
        headline = spec["headline"]

        # Optional live LLM synthesis when explicitly requested and Vertex AI credentials are active
        if refresh_dynamic and llm_client.is_vertex_ready and scope == "global":
            sample_papers = session.scalars(
                select(TechArtifact)
                .where(TechArtifact.is_filtered_out.is_(False))
                .order_by(desc(TechArtifact.published_at), desc(TechArtifact.discovered_at))
                .limit(18)
            ).all()
            digest_input = "\n".join(
                f"- [{a.canonical_key}] {a.title}: {a.tldr_zh or a.summary_text[:180]}" for a in sample_papers
            )
            generated = llm_client.generate(
                "请以资深 AI 研究员视角，用 3-4 句凝练中文总结以下近期核心论文反映出的底层技术合流趋势（严禁提及任何打分或管线词）：\n"
                + digest_input,
                role="fast",
            )
            if generated and len(generated.strip()) > 40:
                exec_summary = generated.strip()

        if existing is None:
            row = ResearchBriefing(
                scope=scope,
                period_label=spec["period_label"],
                headline=headline,
                executive_summary=exec_summary,
                threads_json=json.dumps(threads, ensure_ascii=False),
                tensions_json=json.dumps(spec.get("tensions", []), ensure_ascii=False),
                cited_keys_json=json.dumps(all_cited, ensure_ascii=False),
            )
            session.add(row)
            results.append(row)
        else:
            existing.period_label = spec["period_label"]
            existing.headline = headline
            existing.executive_summary = exec_summary
            existing.threads_json = json.dumps(threads, ensure_ascii=False)
            existing.tensions_json = json.dumps(spec.get("tensions", []), ensure_ascii=False)
            existing.cited_keys_json = json.dumps(all_cited, ensure_ascii=False)
            results.append(existing)

    session.flush()
    return results
