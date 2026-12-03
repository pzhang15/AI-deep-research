from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ai_deep_research.llm import llm_client
from ai_deep_research.models import ResearchBriefing, TechArtifact

ARXIV_YM_RE = re.compile(r"^(\d{2})(\d{2})\.\d{4,5}")

# Canonical 12 Subtopics with strict ZH & EN labels
SUBTOPIC_CATALOG: list[dict[str, Any]] = [
    {
        "id": "test_time_memory",
        "pillar": "P1_architecture_extensions",
        "zh": "测试期记忆与快权重",
        "en": "Test-Time Memory & Fast Weights",
        "kws": ["test-time", "titans", "fast weight", "neural memory", "ttt", "memorize at test"],
    },
    {
        "id": "linear_sparse_attention",
        "pillar": "P1_architecture_extensions",
        "zh": "状态空间与稀疏线性注意力",
        "en": "State Spaces & Sparse/Linear Attention",
        "kws": ["mamba", "deltanet", "delta rule", "state space", "linear attention", "sparse attention", "nsa"],
    },
    {
        "id": "latent_recurrent_depth",
        "pillar": "P1_architecture_extensions",
        "zh": "潜空间推理与动态循环深度",
        "en": "Latent Reasoning & Recurrent Depth",
        "kws": ["coconut", "latent space", "recurrent depth", "looped", "byte latent", "blt", "patch"],
    },
    {
        "id": "mech_interp_dynamics",
        "pillar": "P1_architecture_extensions",
        "zh": "机制可解释性与顿悟相变",
        "en": "Mechanistic Interpretability & Grokking",
        "kws": ["grokking", "sparse autoencoder", "circuit", "superposition", "interpretability"],
    },
    {
        "id": "matrix_second_order_opt",
        "pillar": "P2_training_dynamics_and_rl",
        "zh": "矩阵正交与二阶优化器",
        "en": "Matrix Orthogonal & 2nd-Order Optimizers",
        "kws": ["muon", "soap", "shampoo", "newton-schulz", "second-order", "optimizer", "precondition"],
    },
    {
        "id": "scaling_parametrization",
        "pillar": "P2_training_dynamics_and_rl",
        "zh": "跨尺度参数化与缩放定律",
        "en": "Scaling Laws & Parametrization",
        "kws": ["maximal update", "mup", "tensor programs", "scaling law", "hyperparameter transfer"],
    },
    {
        "id": "verifiable_rl_exploration",
        "pillar": "P2_training_dynamics_and_rl",
        "zh": "可验证强化学习与探索动力学",
        "en": "Verifiable RL & Exploration Dynamics",
        "kws": ["deepseek-r1", "grpo", "dapo", "rlvr", "verifiable", "entropy collapse", "self-play", "reinforcement learning"],
    },
    {
        "id": "latent_world_models",
        "pillar": "P3_agentic_training_and_world_models",
        "zh": "潜空间预测与交互世界模型",
        "en": "Latent & Interactive World Models",
        "kws": ["dreamerv3", "jepa", "i-jepa", "v-jepa", "genie", "world model", "interactive environment"],
    },
    {
        "id": "long_horizon_agents",
        "pillar": "P3_agentic_training_and_world_models",
        "zh": "长程信用分配与端到端智能体",
        "en": "Long-Horizon End-to-End Agents",
        "kws": ["agentic rl", "credit assignment", "multi-turn", "swe-bench", "autonomous agent", "trajectory"],
    },
    {
        "id": "neural_plasticity",
        "pillar": "P4_continual_and_meta_learning",
        "zh": "神经可塑性恢复与持续学习",
        "en": "Neural Plasticity & Continual Learning",
        "kws": ["plasticity", "continual backprop", "dormant neuron", "forgetting", "continual learning", "non-stationary"],
    },
    {
        "id": "in_context_meta_learning",
        "pillar": "P4_continual_and_meta_learning",
        "zh": "上下文内强化学习与元优化",
        "en": "In-Context RL & Meta-Optimization",
        "kws": ["algorithm distillation", "in-context", "learned optimizer", "velo", "meta-learning", "bi-level"],
    },
    {
        "id": "open_ended_self_improvement",
        "pillar": "P5_rsi_and_open_endedness",
        "zh": "开放式程序演化与自修改系统",
        "en": "Open-Ended Evolution & Self-Modifying Agents",
        "kws": ["darwin gödel", "darwin godel", "funsearch", "alphaevolve", "self-improving", "self-modifying", "ai scientist", "arc-agi", "measure of intelligence", "open-ended"],
    },
]

SUBTOPIC_BY_ZH = {s["zh"]: s for s in SUBTOPIC_CATALOG}
SUBTOPIC_BY_ID = {s["id"]: s for s in SUBTOPIC_CATALOG}

DEFAULT_PILLAR_SUBTOPIC_ID: dict[str, str] = {
    "P1_architecture_extensions": "linear_sparse_attention",
    "P2_training_dynamics_and_rl": "verifiable_rl_exploration",
    "P3_agentic_training_and_world_models": "latent_world_models",
    "P4_continual_and_meta_learning": "neural_plasticity",
    "P5_rsi_and_open_endedness": "open_ended_self_improvement",
}

SHACKLE_BOTTLENECK_ZH: dict[str, str] = {
    "static_weights": "传统模型在推理期参数冻结，面对超长上下文或新分布规律时无法将新经验动态写入权重，受限于键值缓存线性膨胀。",
    "fixed_compute_depth": "标准自回归架构对每个词元施加恒定计算层数，且中间推理受离散词表带宽限制，难以按任务复杂度自适应扩展隐空间计算深度。",
    "human_data_wall": "人工标注监督语料与手写思维链已逼近规模上限，而常规后训练强化学习易出现策略熵坍缩与探索退化。",
    "plasticity_loss": "深度网络在长期非平稳持续学习中会累积休眠神经元并发生有效特征秩坍缩，逐步丧失拟合新规律的神经可塑性。",
}

SHACKLE_BOTTLENECK_EN: dict[str, str] = {
    "static_weights": "Standard models freeze weights during inference, preventing online consolidation of long-horizon context into parameters and forcing linear KV-cache growth.",
    "fixed_compute_depth": "Autoregressive Transformers spend uniform layer depth per token and bottleneck intermediate reasoning through discrete vocabulary sampling.",
    "human_data_wall": "Human-curated supervision and process annotations hit scaling ceilings, while naive RL post-training suffers from rapid policy entropy collapse.",
    "plasticity_loss": "Deep networks trained on non-stationary continual streams accumulate dormant units and suffer effective rank collapse, losing capacity to learn new structure.",
}

CONCEPT_GLOSSARY_ZH: list[tuple[str, str]] = [
    ("test-time", "测试期在线自适应训练"),
    ("fast weight", "快权重动态记忆"),
    ("linear attention", "线性复杂度注意力机制"),
    ("sparse attention", "硬件对齐稀疏注意力"),
    ("state space", "选择性状态空间序列建模"),
    ("latent", "连续潜空间表征推演"),
    ("recurrent", "循环深度计算扩展"),
    ("optimizer", "高阶或矩阵几何预条件优化"),
    ("orthogonal", "矩阵正交化更新"),
    ("reinforcement learning", "强化学习策略优化"),
    ("verifiable", "基于客观验证器奖励的自探索"),
    ("entropy", "策略熵维持与探索控制"),
    ("world model", "潜空间预测与交互世界模型"),
    ("plasticity", "持续学习神经可塑性修复"),
    ("continual", "非平稳流持续适应"),
    ("meta-learning", "跨任务元学习归纳"),
    ("evolution", "开放式程序进化搜索"),
    ("self-improving", "实证驱动的自我改进闭环"),
]


def has_cjk(text: str | None) -> bool:
    if not text:
        return False
    return any("\u4e00" <= ch <= "\u9fff" for ch in text)


_ENGLISH_CLAUSE_RE = re.compile(r"[A-Za-z]{2,}(?:[,;:]?\s+[A-Za-z-]{2,}){4,}")


def is_pure_zh_prose(text: str | None) -> bool:
    """True only when text contains Chinese characters and no spliced 5+ word English prose clauses."""
    if not text or not has_cjk(text):
        return False
    return _ENGLISH_CLAUSE_RE.search(text) is None


def _max_valid_arxiv_year() -> int:
    return max(datetime.now(timezone.utc).year, 2026) + 1


def is_valid_arxiv_ym(arxiv_id: str | None) -> bool:
    """Return True iff `arxiv_id` begins with a real modern arXiv YYMM prefix (2007..current+1, month 01..12)."""
    if not arxiv_id:
        return False
    m = ARXIV_YM_RE.match(arxiv_id.strip())
    if not m:
        return False
    yy, mm = int(m.group(1)), int(m.group(2))
    if mm < 1 or mm > 12:
        return False
    year = 2000 + yy
    return 2007 <= year <= _max_valid_arxiv_year()


def infer_published_at(arxiv_id: str | None, fallback: datetime | None = None) -> datetime | None:
    max_year = _max_valid_arxiv_year()
    if fallback is not None:
        fb = fallback if fallback.tzinfo else fallback.replace(tzinfo=timezone.utc)
        if 1990 <= fb.year <= max_year:
            return fb
    if not arxiv_id:
        return None
    m = ARXIV_YM_RE.match(arxiv_id.strip())
    if not m:
        return None
    yy, mm = int(m.group(1)), int(m.group(2))
    if mm < 1 or mm > 12:
        return None
    year = 2000 + yy
    if not (2007 <= year <= max_year):
        return None
    return datetime(year, mm, 15, tzinfo=timezone.utc)


def format_published_ym(dt: datetime | None, arxiv_id: str | None = None) -> str:
    resolved = infer_published_at(arxiv_id, fallback=dt)
    if not resolved:
        return "2025.01"
    return f"{resolved.year}.{resolved.month:02d}"


BASE_ERA_DEFINITIONS: list[dict[str, Any]] = [
    {"index": 0, "short": "≤2022", "label": "2019–2022 · 理论奠基", "label_en": "2019–2022 · Foundations"},
    {"index": 1, "short": "2023", "label": "2023 · 状态空间与世界模型", "label_en": "2023 · State Spaces & Worlds"},
    {"index": 2, "short": "2024 H1", "label": "2024 H1 · 交互环境演进", "label_en": "2024 H1 · Interactive Worlds"},
    {"index": 3, "short": "2024 H2", "label": "2024 H2 · 测试期记忆与潜空间", "label_en": "2024 H2 · Test-Time & Latent"},
    {"index": 4, "short": "2025 Q1", "label": "2025 Q1 · 神经记忆与可验证 RL", "label_en": "2025 Q1 · Neural Memory & RL"},
    {"index": 5, "short": "2025 Q2", "label": "2025 Q2 · 开放式自演化", "label_en": "2025 Q2 · Self-Evolution"},
]


def _max_allowed_era_index() -> int:
    now = datetime.now(timezone.utc)
    cap_year = max(now.year, 2026)
    return 7 + (cap_year - 2026) * 2 + (0 if now.month <= 6 else 1)


def _dynamic_era_meta(index: int) -> dict[str, Any]:
    if 0 <= index < len(BASE_ERA_DEFINITIONS):
        return BASE_ERA_DEFINITIONS[index]
    # index 6 => 2025 H2, index 7 => 2026 H1, index 8 => 2026 H2, ...
    offset = index - 6
    year = 2025 + (offset + 1) // 2
    half = "H2" if (offset % 2 == 0) else "H1"
    short = f"{year} {half}"
    return {
        "index": index,
        "short": short,
        "label": f"{short} · 前沿持续演化",
        "label_en": f"{short} · Continual Frontier",
    }


def build_dynamic_era_catalog(present_indices: set[int] | list[int] | None = None) -> list[dict[str, Any]]:
    cap_idx = _max_allowed_era_index()
    sanitized = [min(cap_idx, max(0, int(i))) for i in (present_indices or [])]
    max_idx = max([5, *sanitized])
    return [_dynamic_era_meta(i) for i in range(max_idx + 1)]


def classify_era_bucket(dt: datetime | None, arxiv_id: str | None = None) -> tuple[int, str, str, str]:
    """Return (era_index, era_short, label_zh, label_en) with dynamic chronological scaling and sanity clamping."""
    resolved = infer_published_at(arxiv_id, fallback=dt)
    if resolved is None:
        meta = _dynamic_era_meta(5)
        return (5, meta["short"], meta["label"], meta["label_en"])
    cap_year = max(datetime.now(timezone.utc).year, 2026)
    y = min(resolved.year, cap_year)
    m = max(1, min(12, resolved.month))
    if y <= 2022:
        idx = 0
    elif y == 2023:
        idx = 1
    elif y == 2024 and m <= 6:
        idx = 2
    elif y == 2024:
        idx = 3
    elif y == 2025 and m <= 2:
        idx = 4
    elif y == 2025 and m <= 6:
        idx = 5
    elif y == 2025:
        idx = 6
    else:
        idx = min(_max_allowed_era_index(), 7 + (y - 2026) * 2 + (0 if m <= 6 else 1))
    meta = _dynamic_era_meta(idx)
    return (idx, meta["short"], meta["label"], meta["label_en"])



def infer_moniker(title: str, explicit: str = "") -> str:
    if explicit.strip():
        return explicit.strip()
    paren = re.search(r"\(([A-Za-z0-9μ²\- ]{2,22})\)\s*$", title.strip())
    if paren:
        return paren.group(1).strip()
    if ":" in title:
        prefix = title.split(":", 1)[0].strip()
        if 2 <= len(prefix) <= 28:
            return prefix
    words = title.split()
    return " ".join(words[:3]) + ("…" if len(words) > 3 else "")


def resolve_subtopic_entry(title: str, summary: str, primary_pillar: str, explicit: str = "") -> dict[str, Any]:
    if explicit.strip():
        if explicit in SUBTOPIC_BY_ID:
            return SUBTOPIC_BY_ID[explicit]
        if explicit in SUBTOPIC_BY_ZH:
            return SUBTOPIC_BY_ZH[explicit]
        for s in SUBTOPIC_CATALOG:
            if s["en"].lower() == explicit.strip().lower():
                return s
    hay = f"{title} {summary}".lower()
    for s in SUBTOPIC_CATALOG:
        if any(kw in hay for kw in s["kws"]):
            return s
    fallback_id = DEFAULT_PILLAR_SUBTOPIC_ID.get(primary_pillar, "linear_sparse_attention")
    return SUBTOPIC_BY_ID[fallback_id]


def infer_subtopic(title: str, summary: str, primary_pillar: str, explicit: str = "") -> str:
    return resolve_subtopic_entry(title, summary, primary_pillar, explicit)["zh"]


def _split_clean_sentences(text: str) -> list[str]:
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return []
    return [s.strip() for s in re.split(r"(?<=[.!?。；])\s+", cleaned) if len(s.strip()) > 12]


def synthesize_pure_zh_thesis(
    title: str,
    summary_text: str,
    primary_pillar: str,
    subtopic_zh: str,
    github_repo: str | None = None,
) -> str:
    """Generate 100% pure Chinese thesis when no human/LLM translation exists yet (never splices English sentences)."""
    low = f"{title} {summary_text}".lower()
    matched_concepts = [zh_phrase for pat, zh_phrase in CONCEPT_GLOSSARY_ZH if pat in low][:3]
    concept_str = "、".join(matched_concepts) if matched_concepts else subtopic_zh
    code_tail = "，并配套开源实现供复现核验。" if github_repo else "，通过系统实验与消融验证了机制有效性。"
    return f"围绕「{subtopic_zh}」方向展开研究，重点探索{concept_str}相关的底层归纳偏置与训练/推理动力学改进{code_tail}"


PAPER_TAG_CATALOG: list[dict[str, Any]] = [
    {"id": "fast-weights", "zh": "快权重记忆", "en": "Fast-Weights", "kws": ["fast weight", "test-time", "ttt", "titans", "neural memory", "memorize at test"]},
    {"id": "ssm-linear", "zh": "状态空间/线性注意力", "en": "SSM & Linear-Attn", "kws": ["state space", "state-space", "mamba", "linear attention", "deltanet", "delta rule", "gla"]},
    {"id": "sparse-attn", "zh": "稀疏注意力", "en": "Sparse-Attn", "kws": ["sparse attention", "native sparse", "nsa", "kv-cache", "kv cache", "sliding window"]},
    {"id": "latent-cot", "zh": "连续潜空间推理", "en": "Latent-Reasoning", "kws": ["latent reasoning", "continuous thought", "coconut", "latent space", "byte latent"]},
    {"id": "recurrent-depth", "zh": "循环深度扩展", "en": "Recurrent-Depth", "kws": ["recurrent depth", "looped", "adaptive compute", "ponder", "halting"]},
    {"id": "matrix-opt", "zh": "矩阵几何优化", "en": "Matrix-Optimizer", "kws": ["muon", "shampoo", "newton-schulz", "orthogonal", "second-order", "precondition", "soap"]},
    {"id": "scaling-law", "zh": "尺度律与超参迁移", "en": "Scaling-Laws", "kws": ["maximal update", "mup", "zero-shot hyperparameter", "scaling law", "tensor programs"]},
    {"id": "verifiable-rl", "zh": "可验证强化学习", "en": "Verifiable-RL", "kws": ["grpo", "rlvr", "verifiable reward", "deepseek-r1", "outcome reward", "pure rl", "dapo"]},
    {"id": "entropy-explore", "zh": "策略熵与探索控制", "en": "Entropy-Control", "kws": ["entropy collapse", "clip-higher", "exploration", "pass@k", "kl divergence"]},
    {"id": "world-model", "zh": "潜空间世界模型", "en": "World-Model", "kws": ["world model", "dreamer", "genie", "interactive environment", "video world", "imagination"]},
    {"id": "jepa-repr", "zh": "预测表征学习", "en": "Predictive-Repr", "kws": ["jepa", "joint-embedding", "contrastive", "self-supervised representation"]},
    {"id": "plasticity", "zh": "持续可塑性维持", "en": "Plasticity", "kws": ["plasticity", "continual backprop", "dormant", "effective rank", "non-stationary", "catastrophic forgetting"]},
    {"id": "meta-icl", "zh": "元学习与上下文适应", "en": "Meta & ICL", "kws": ["meta-learning", "in-context", "algorithm distillation", "learned optimizer", "velo"]},
    {"id": "self-evolving", "zh": "代码自改写进化", "en": "Self-Evolving", "kws": ["self-improving", "self-modifying", "gödel", "godel", "open-ended", "evolutionary", "funsearch"]},
    {"id": "auto-science", "zh": "自动化科研发现", "en": "Auto-Discovery", "kws": ["ai scientist", "automated scientific", "hypothesis generation", "theorem proving"]},
    {"id": "moe-routing", "zh": "混合专家与路由", "en": "MoE-Routing", "kws": ["mixture-of-experts", "mixture of experts", "moe", "routing", "router"]},
    {"id": "grokking-theory", "zh": "泛化动力学理论", "en": "Generalization-Theory", "kws": ["grokking", "phase transition", "arc-agi", "measure of intelligence", "generalization beyond"]},
]

DEFAULT_PILLAR_TAG_ID: dict[str, str] = {
    "P1_architecture_extensions": "ssm-linear",
    "P2_training_dynamics_and_rl": "verifiable-rl",
    "P3_agentic_training_and_world_models": "world-model",
    "P4_continual_and_meta_learning": "plasticity",
    "P5_rsi_and_open_endedness": "self-evolving",
}


def extract_semantic_tags(
    title: str,
    summary_text: str,
    primary_pillar: str,
    shackles: list[str] | None = None,
) -> list[dict[str, str]]:
    """Return 1–3 high-precision bilingual mechanism tags for faceted filtering."""
    hay = f"{title} {summary_text}".lower()
    matched: list[dict[str, str]] = []
    for entry in PAPER_TAG_CATALOG:
        if any(kw in hay for kw in entry["kws"]):
            matched.append({"id": entry["id"], "zh": entry["zh"], "en": entry["en"]})
            if len(matched) >= 3:
                break

    if not matched:
        fallback_id = DEFAULT_PILLAR_TAG_ID.get(primary_pillar, "ssm-linear")
        fb = next((x for x in PAPER_TAG_CATALOG if x["id"] == fallback_id), PAPER_TAG_CATALOG[0])
        matched.append({"id": fb["id"], "zh": fb["zh"], "en": fb["en"]})
    return matched


HEADLINE_FOCUS_LEXICON_ZH: list[tuple[str, str]] = [
    ("test-time", "测试期在线自适应与记忆更新"),
    ("fast weight", "快权重动态记忆机制"),
    ("linear attention", "线性复杂度注意力架构"),
    ("sparse attention", "硬件对齐稀疏注意力路由"),
    ("state space", "选择性状态空间序列建模"),
    ("state-space", "状态空间序列与记忆路由"),
    ("latent", "连续潜空间高密度推理"),
    ("recurrent", "共享权重循环深度计算扩展"),
    ("muon", "矩阵正交化大规模预训练优化"),
    ("shampoo", "二阶矩阵预条件优化几何"),
    ("optimizer", "新型训练优化动力学与收敛稳定"),
    ("verifiable", "基于规则验证奖励的自涌现推理"),
    ("grpo", "无价值网络组相对策略强化学习"),
    ("reinforcement learning", "强化学习后训练探索与对齐"),
    ("world model", "潜空间可交互世界模型构建"),
    ("jepa", "联合嵌入空间预测表征学习"),
    ("plasticity", "非平稳流持续学习可塑性修复"),
    ("continual", "长周期持续学习抗遗忘与适应"),
    ("meta-learning", "跨任务元学习归纳偏置"),
    ("self-improving", "代码自改写与开放式进化智能体"),
    ("open-ended", "开放式种群归档与持续进化搜索"),
    ("mixture of experts", "稀疏混合专家条件计算路由"),
    ("diffusion", "连续流匹配与生成式建模"),
    ("benchmark", "系统能力边界评测与诊断分析"),
]


def synthesize_distilled_headlines(
    *,
    title: str,
    summary_text: str,
    primary_pillar: str,
    short_moniker: str = "",
    explicit_zh: str = "",
    explicit_en: str = "",
) -> tuple[str, str]:
    """
    Distill verbose raw academic titles into crisp, scannable conceptual headlines (ZH & EN)
    while preserving academic monikers (e.g. 'Darwin Gödel Machine · 自改写代码与谱系归档驱动的自进化智能体').
    """
    clean_title = " ".join((title or "").split())
    moniker = (short_moniker or infer_moniker(clean_title)).rstrip("…").strip()

    # 1. Chinese Distilled Headline
    if explicit_zh.strip() and is_pure_zh_prose(explicit_zh):
        zh_head = explicit_zh.strip()
    elif is_pure_zh_prose(clean_title):
        zh_head = clean_title
    else:
        sub_entry = resolve_subtopic_entry(clean_title, summary_text, primary_pillar)
        low = f"{clean_title} {summary_text}".lower()
        matched_focus = next(
            (phrase for pat, phrase in HEADLINE_FOCUS_LEXICON_ZH if pat in low),
            f"{sub_entry['zh']}机制演进",
        )
        # Keep crisp ASCII method prefix if short & iconic (e.g., Titans, Muon, Mamba, DGM)
        has_colon_method = ":" in clean_title and len(clean_title.split(":", 1)[0].split()) <= 4
        if has_colon_method and len(moniker) <= 24:
            zh_head = f"{moniker} · {matched_focus}"
        elif len(moniker) <= 16 and not moniker.lower().startswith(("the ", "a ", "on ", "towards ")):
            zh_head = f"{moniker} · {matched_focus}"
        else:
            zh_head = f"{sub_entry['zh']} · {matched_focus}"

    # 2. English Distilled Headline (condenses verbose 14+ word subtitles into punchy conceptual headline)
    if explicit_en.strip():
        en_head = explicit_en.strip()
    elif has_cjk(clean_title):
        sub_entry = resolve_subtopic_entry(clean_title, summary_text, primary_pillar)
        en_head = f"{sub_entry['en']} · Chinese Mathematical Derivation"
    elif ":" in clean_title:
        left, right = [p.strip() for p in clean_title.split(":", 1)]
        right_words = right.split()
        if len(right_words) > 8:
            trimmed = " ".join(right_words[:8]).rstrip(",;:-")
            en_head = f"{left} · {trimmed}"
        else:
            en_head = f"{left} · {right}"
    elif len(clean_title.split()) > 11:
        words = clean_title.split()
        en_head = " ".join(words[:10]).rstrip(",;:-")
    else:
        en_head = clean_title

    return zh_head, en_head


def build_bilingual_highlights(
    *,
    title: str,
    summary_text: str,
    tldr_zh: str = "",
    tldr_en: str = "",
    primary_pillar: str,
    shackles: list[str],
    github_repo: str | None = None,
    explicit_zh: dict[str, str] | None = None,
    explicit_en: dict[str, str] | None = None,
) -> tuple[str, str, dict[str, dict[str, str]]]:
    """
    Return (clean_tldr_zh, clean_tldr_en, {"zh": {...}, "en": {...}})
    guaranteeing ZERO mixed-language splicing in either locale.
    """
    sub_entry = resolve_subtopic_entry(title, summary_text, primary_pillar)
    sub_zh, sub_en = sub_entry["zh"], sub_entry["en"]
    first_shackle = shackles[0] if shackles else ""

    # 1. Pure English TLDR & Highlights
    en_sents = _split_clean_sentences(summary_text if not has_cjk(summary_text) else "")
    resolved_tldr_en = (tldr_en or "").strip()
    if not resolved_tldr_en or has_cjk(resolved_tldr_en):
        resolved_tldr_en = en_sents[0] if en_sents else f"Investigates {sub_en.lower()} mechanisms in {title}."

    if explicit_en and explicit_en.get("executive_summary"):
        hl_en = explicit_en
    else:
        exec_en = " ".join(en_sents[:2]) if en_sents else resolved_tldr_en
        mech_en = en_sents[1] if len(en_sents) >= 2 else resolved_tldr_en
        emp_base_en = en_sents[-1] if len(en_sents) >= 3 else "Validates the proposed mechanism across controlled benchmarks and ablations."
        if github_repo:
            emp_en = f"{emp_base_en} Includes public implementation at {github_repo} for reproducibility verification."
        else:
            emp_en = f"{emp_base_en} Warrants careful inspection of scaling and compute trade-offs in full-text ablations."
        hl_en = {
            "executive_summary": exec_en,
            "bottleneck": SHACKLE_BOTTLENECK_EN.get(
                first_shackle,
                f"Addresses structural scaling, expressivity, or optimization bottlenecks in {sub_en.lower()}.",
            ),
            "mechanism_delta": mech_en,
            "empirical_verdict": emp_en,
        }

    # 2. Pure Chinese TLDR & Highlights (strictly CJK-verified — never paste English sentences!)
    raw_zh = re.sub(r"^\[P\d\]\s*", "", (tldr_zh or "").strip())
    resolved_tldr_zh = raw_zh if is_pure_zh_prose(raw_zh) else synthesize_pure_zh_thesis(
        title, summary_text, primary_pillar, sub_zh, github_repo
    )

    if (
        explicit_zh
        and is_pure_zh_prose(explicit_zh.get("executive_summary"))
        and is_pure_zh_prose(explicit_zh.get("bottleneck"))
        and is_pure_zh_prose(explicit_zh.get("mechanism_delta"))
        and is_pure_zh_prose(explicit_zh.get("empirical_verdict"))
    ):
        hl_zh = dict(explicit_zh)
    else:
        low = f"{title} {summary_text}".lower()
        concepts = [zh_p for pat, zh_p in CONCEPT_GLOSSARY_ZH if pat in low][:3]
        c_desc = "、".join(concepts) if concepts else sub_zh
        verdict_zh = (
            f"在基准评测与对照消融中检验了有效性，并附开源代码库（{github_repo}）可直接核查模型与训练细节。"
            if github_repo
            else "通过对比实验验证了核心设想，建议进入深度精读室进一步核查其在不同规模与长序列下的计算开销边界。"
        )
        hl_zh = {
            "executive_summary": resolved_tldr_zh,
            "bottleneck": SHACKLE_BOTTLENECK_ZH.get(
                first_shackle,
                f"针对「{sub_zh}」方向现有方法在表达容量、训练稳定性或算力扩展效率上的结构性局限。",
            ),
            "mechanism_delta": f"聚焦{c_desc}，从架构归纳偏置或参数更新规则层面提出针对性改进方案（原文细节可展开下方摘要或进入精读室核验）。",
            "empirical_verdict": verdict_zh,
        }

    return resolved_tldr_zh, resolved_tldr_en, {"zh": hl_zh, "en": hl_en}


def normalize_highlights_payload(
    raw_json: str | None,
    *,
    title: str,
    summary_text: str,
    tldr_zh: str,
    tldr_en: str,
    primary_pillar: str,
    shackles: list[str],
    github_repo: str | None,
) -> tuple[str, str, dict[str, dict[str, str]]]:
    parsed: dict[str, Any] = {}
    if raw_json:
        try:
            parsed = json.loads(raw_json)
        except Exception:
            parsed = {}

    if "zh" in parsed and "en" in parsed and isinstance(parsed["zh"], dict) and isinstance(parsed["en"], dict):
        zh_clean, en_clean, built = build_bilingual_highlights(
            title=title,
            summary_text=summary_text,
            tldr_zh=tldr_zh,
            tldr_en=tldr_en,
            primary_pillar=primary_pillar,
            shackles=shackles,
            github_repo=github_repo,
            explicit_zh=parsed["zh"],
            explicit_en=parsed["en"],
        )
        return zh_clean, en_clean, built

    # Legacy single-dict highlights_json from v3: check whether its fields are clean Chinese or spliced Chinglish
    legacy_zh: dict[str, str] | None = None
    if (
        is_pure_zh_prose(str(parsed.get("executive_summary", "")))
        and is_pure_zh_prose(str(parsed.get("bottleneck", "")))
        and is_pure_zh_prose(str(parsed.get("mechanism_delta", "")))
        and is_pure_zh_prose(str(parsed.get("empirical_verdict", "")))
    ):
        legacy_zh = {
            "executive_summary": str(parsed.get("executive_summary", "")),
            "bottleneck": str(parsed.get("bottleneck", "")),
            "mechanism_delta": str(parsed.get("mechanism_delta", "")),
            "empirical_verdict": str(parsed.get("empirical_verdict", "")),
        }

    return build_bilingual_highlights(
        title=title,
        summary_text=summary_text,
        tldr_zh=tldr_zh,
        tldr_en=tldr_en,
        primary_pillar=primary_pillar,
        shackles=shackles,
        github_repo=github_repo,
        explicit_zh=legacy_zh,
        explicit_en=None,
    )


def shorten_delta_label(delta_summary: str, relation_type: str, explicit: str = "") -> str:
    if explicit.strip():
        return explicit.strip()
    if not delta_summary:
        return {
            "extends": "延续并深化机制",
            "unifies": "统一多条技术路径",
            "challenges": "提出替代路线与争鸣",
            "transfers_to": "跨脉络机制嫁接",
        }.get(relation_type, "机制演进")
    cleaned = re.sub(r"^《[^》]+》\s*", "", delta_summary.strip())
    clause = re.split(r"[，。；]", cleaned)[0].strip()
    return clause[:28] + ("…" if len(clause) > 28 else "")


def shorten_delta_label_en(delta_summary_en: str, relation_type: str, explicit_en: str = "") -> str:
    if explicit_en.strip():
        return explicit_en.strip()
    if delta_summary_en.strip():
        words = delta_summary_en.strip().split()
        return " ".join(words[:6]) + ("…" if len(words) > 6 else "")
    return {
        "extends": "Extends core mechanism",
        "unifies": "Unifies dual formulations",
        "challenges": "Challenges scaling premise",
        "transfers_to": "Cross-stream transfer",
    }.get(relation_type, "Mechanism evolution")


CURATED_BRIEFINGS_BILINGUAL: list[dict[str, Any]] = [
    {
        "scope": "global",
        "zh": {
            "period_label": "研究领域全景综述",
            "headline": "从静态词元自回归迈向「测试期可塑记忆、潜空间动态深度与自验证演化」的合流",
            "executive_summary": (
                "近期核心文献正在同时松动传统大语言模型的三大隐含前提："
                "在架构侧，序列建模正从固定容量的状态衰减走向测试期在线梯度记忆与连续潜空间循环思考；"
                "在优化与后训练侧，矩阵正交化预条件显著压缩了预训练样本复杂度，而可验证强化学习将算力重心推向测试期自主探索；"
                "更深层的信号在于，持续学习中的可塑性恢复开始与测试期快权重及自修改智能体发生跨界合流。"
            ),
            "threads": [
                {
                    "title": "测试期记忆与精确状态覆写的合流",
                    "synthesis": "线性序列模型不再止步于门控衰减：从选择性扫描出发，结合增量纠错覆写与惊奇度梯度动量，推理过程本身正演变为一场微型在线学习。",
                    "cited_keys": ["arxiv:2312.00752", "arxiv:2407.04620", "arxiv:2412.06464", "arxiv:2501.00663"],
                },
                {
                    "title": "摆脱离散词表束缚的潜空间与动态深度",
                    "synthesis": "无论是直接回传隐状态执行广度优先潜推理，还是预训练共享循环块在测试期按需展开深度，以及字节级动态熵分块，均指向按信息复杂度自适应分配算力。",
                    "cited_keys": ["arxiv:2412.06769", "arxiv:2502.05171", "arxiv:2412.09871", "arxiv:2502.11089"],
                },
                {
                    "title": "矩阵正交优化与抗熵坍缩强化学习",
                    "synthesis": "预训练侧通过五步多项式矩阵正交化突破对角自适应优化器效率上限；后训练侧在纯结果奖励涌现反思后，焦点迅速转向抑制策略熵坍缩。",
                    "cited_keys": ["arxiv:2203.03466", "arxiv:2409.11321", "arxiv:2502.16982", "arxiv:2501.12948", "arxiv:2503.14476"],
                },
                {
                    "title": "从神经可塑性修复到开放式代码自演化",
                    "synthesis": "对抗长期非平稳流中的神经元失活与秩坍缩，不仅支撑了测试期长程记忆，更与结合客观验证器的程序搜索与自修改智能体形成闭环呼应。",
                    "cited_keys": ["arxiv:2306.13812", "arxiv:2312.02096", "arxiv:2408.06292", "arxiv:2505.22954"],
                },
            ],
            "tensions": [
                {
                    "tension": "测试期在线梯度更新的硬件并行吞吐与记忆容量博弈",
                    "detail": "越复杂的深层非线性快权重表达力越强，但在超长上下文分块并行与多会话并发推理下的状态显存开销仍是核心约束。",
                    "cited_keys": ["arxiv:2407.04620", "arxiv:2501.00663", "arxiv:2412.06464"],
                },
                {
                    "tension": "可验证强化学习究竟在创造新算法电路还是重加权预训练先验",
                    "detail": "结果奖励极易因早期高回报路径锁定引发策略熵骤降，如何在维持收敛效率的同时实现真正的分布外程序归纳尚待突破。",
                    "cited_keys": ["arxiv:2501.12948", "arxiv:2503.14476", "arxiv:1911.01547"],
                },
            ],
        },
        "en": {
            "period_label": "Field-Wide Research Synthesis",
            "headline": "From Static Token Autoregression Toward Test-Time Plastic Memory, Latent Depth, and Verifiable Self-Evolution",
            "executive_summary": (
                "Across recent foundational works, three implicit assumptions of standard LLMs are giving way simultaneously: "
                "architectures are shifting from fixed-capacity state decay toward test-time gradient memory and continuous latent recurrence; "
                "matrix-orthogonal preconditioning is halving pretraining sample complexity while verifiable RL shifts compute to test-time exploration; "
                "and continual plasticity maintenance is actively converging with fast weights and self-modifying code agents."
            ),
            "threads": [
                {
                    "title": "Convergence of Test-Time Memory & Precise State Overwrite",
                    "synthesis": "Sequence models have moved beyond scalar decay: combining selective scans with Householder delta rules and surprise-driven momentum turns inference itself into online learning.",
                    "cited_keys": ["arxiv:2312.00752", "arxiv:2407.04620", "arxiv:2412.06464", "arxiv:2501.00663"],
                },
                {
                    "title": "Continuous Latent Reasoning & Adaptive Compute Depth",
                    "synthesis": "Feeding continuous hidden states back directly, looping shared recurrent blocks at test time, and grouping raw bytes by entropy all allocate FLOPs proportional to token complexity.",
                    "cited_keys": ["arxiv:2412.06769", "arxiv:2502.05171", "arxiv:2412.09871", "arxiv:2502.11089"],
                },
                {
                    "title": "Matrix-Orthogonal Optimization & Anti-Collapse Verifiable RL",
                    "synthesis": "Newton-Schulz orthogonalization scales cleanly to multi-billion MoE pretraining, while post-training RL focuses on asymmetric clipping and dynamic sampling to prevent entropy collapse.",
                    "cited_keys": ["arxiv:2203.03466", "arxiv:2409.11321", "arxiv:2502.16982", "arxiv:2501.12948", "arxiv:2503.14476"],
                },
                {
                    "title": "Neural Plasticity Repair Meets Open-Ended Code Evolution",
                    "synthesis": "Mitigating dormant neurons and effective rank loss under non-stationary streams directly informs both lifelong fast-weight memory and Darwinian self-modifying agents.",
                    "cited_keys": ["arxiv:2306.13812", "arxiv:2312.02096", "arxiv:2408.06292", "arxiv:2505.22954"],
                },
            ],
            "tensions": [
                {
                    "tension": "Hardware Chunkwise Parallelism vs. Deep Fast-Weight Expressivity",
                    "detail": "Deeper MLP memory modules improve long-horizon recall over linear states, yet per-session fast-weight state footprint and inter-chunk staleness remain active bottlenecks.",
                    "cited_keys": ["arxiv:2407.04620", "arxiv:2501.00663", "arxiv:2412.06464"],
                },
                {
                    "tension": "Does Verifiable RL Synthesize Novel Circuits or Amplify Base Priors?",
                    "detail": "Outcome-reward RL rapidly locks onto high-reward trajectories unless entropy collapse is actively counteracted; true out-of-distribution skill efficiency remains contested.",
                    "cited_keys": ["arxiv:2501.12948", "arxiv:2503.14476", "arxiv:1911.01547"],
                },
            ],
        },
    },
    {
        "scope": "P1_architecture_extensions",
        "zh": {
            "period_label": "架构与记忆方向综述",
            "headline": "序列架构双主线：可微测试期神经记忆与解耦词表的动态潜空间深度",
            "executive_summary": "本方向聚焦如何以常数/亚线性状态取代膨胀的键值缓存并保留精确联想检索，以及如何在词元切分和层深维度按信息熵动态分配计算。",
            "threads": [
                {
                    "title": "状态演化链：Mamba → Gated DeltaNet / TTT → Titans",
                    "synthesis": "从输入依赖门控，到键值精准擦写，再到带惊奇度动量与遗忘门的深层测试期神经记忆。",
                    "cited_keys": ["arxiv:2312.00752", "arxiv:2412.06464", "arxiv:2407.04620", "arxiv:2501.00663"],
                },
                {
                    "title": "动态算力链：Coconut · Recurrent Depth · BLT · NSA",
                    "synthesis": "在连续潜空间回传、共享循环块展开、无词表字节熵分块与硬件对齐原生稀疏注意力四个方向突破固定深度束缚。",
                    "cited_keys": ["arxiv:2412.06769", "arxiv:2502.05171", "arxiv:2412.09871", "arxiv:2502.11089"],
                },
            ],
            "tensions": [
                {
                    "tension": "纯神经记忆能否彻底替代局部精确注意力",
                    "detail": "精确拷贝与指代消解仍高度受益于混合滑窗或块选择稀疏注意力分支。",
                    "cited_keys": ["arxiv:2501.00663", "arxiv:2502.11089"],
                }
            ],
        },
        "en": {
            "period_label": "Architecture & Memory Synthesis",
            "headline": "Dual Frontier: Differentiable Test-Time Neural Memory and Tokenizer-Free Recurrent Depth",
            "executive_summary": "This stream targets sub-quadratic associative memory without KV-cache explosion alongside dynamic per-token compute allocation across depth and byte patches.",
            "threads": [
                {
                    "title": "State Evolution: Mamba → Gated DeltaNet / TTT → Titans",
                    "synthesis": "Progressing from selective gating to Householder delta overwrites and surprise-momentum deep test-time neural memory.",
                    "cited_keys": ["arxiv:2312.00752", "arxiv:2412.06464", "arxiv:2407.04620", "arxiv:2501.00663"],
                },
                {
                    "title": "Adaptive Compute: Coconut · Recurrent Depth · BLT · NSA",
                    "synthesis": "Decoupling reasoning FLOPs from static token counts via continuous latent thoughts, recurrent depth looping, entropy byte patches, and native sparse attention.",
                    "cited_keys": ["arxiv:2412.06769", "arxiv:2502.05171", "arxiv:2412.09871", "arxiv:2502.11089"],
                },
            ],
            "tensions": [
                {
                    "tension": "Can Pure Neural Memory Eliminate Exact Sparse/Window Attention?",
                    "detail": "Verbatim retrieval over multi-million-token spans still benefits substantially from hybrid exact attention branches.",
                    "cited_keys": ["arxiv:2501.00663", "arxiv:2502.11089"],
                }
            ],
        },
    },
    {
        "scope": "P2_training_dynamics_and_rl",
        "zh": {
            "period_label": "优化与强化学习综述",
            "headline": "矩阵几何预条件加速预训练，抗熵坍缩可验证强化学习重塑后训练",
            "executive_summary": "谱范数校准后的矩阵正交优化器在大规模语言模型上显著超越对角自适应方法；同时无评判器结果奖励强化学习正深入解决长链梯度稀释与探索坍缩。",
            "threads": [
                {
                    "title": "谱几何优化链：μP → SOAP → Muon",
                    "synthesis": "确立跨尺度更新不变量，统一特征基自适应更新，并以轻量多项式迭代实现大规模矩阵正交化。",
                    "cited_keys": ["arxiv:2203.03466", "arxiv:2409.11321", "arxiv:2502.16982"],
                },
                {
                    "title": "可验证强化学习链：DeepSeek-R1 → DAPO",
                    "synthesis": "纯可验证结果奖励激发自我验证，非对称高上界裁剪与动态有效组采样维持长周期探索熵。",
                    "cited_keys": ["arxiv:2501.12948", "arxiv:2503.14476"],
                },
            ],
            "tensions": [],
        },
        "en": {
            "period_label": "Optimization & RL Dynamics Synthesis",
            "headline": "Matrix-Geometric Preconditioning in Pretraining Meets Entropy-Preserving Verifiable RL",
            "executive_summary": "RMS-aligned matrix orthogonalization outperforms diagonal adaptive optimizers at scale, while critic-free outcome-reward RL tackles length bias and policy entropy collapse.",
            "threads": [
                {
                    "title": "Spectral Optimization: μP → SOAP → Muon",
                    "synthesis": "From width-invariant update scaling and eigenbasis Adam to stateless Newton-Schulz orthogonal updates.",
                    "cited_keys": ["arxiv:2203.03466", "arxiv:2409.11321", "arxiv:2502.16982"],
                },
                {
                    "title": "Verifiable RL Dynamics: DeepSeek-R1 → DAPO",
                    "synthesis": "Spontaneous self-verification under pure outcome rewards, stabilized over long horizons via decoupled upper clipping and dynamic group sampling.",
                    "cited_keys": ["arxiv:2501.12948", "arxiv:2503.14476"],
                },
            ],
            "tensions": [],
        },
    },
    {
        "scope": "P3_agentic_training_and_world_models",
        "zh": {
            "period_label": "世界模型与智能体综述",
            "headline": "告别像素级重建：抽象潜空间预测与无动作标注交互环境生成",
            "executive_summary": "通用智能体正依托紧凑潜空间动力学进行多步反事实想象规划，并从无标注互联网视频中自监督提取隐动作可控环境。",
            "threads": [
                {
                    "title": "潜空间世界模型链：DreamerV3 · I-JEPA → Genie",
                    "synthesis": "联合嵌入抽象表征预测与隐动作码本结合，将被动观测转化为无限可交互沙盒。",
                    "cited_keys": ["arxiv:2301.04104", "arxiv:2301.08243", "arxiv:2402.15391"],
                }
            ],
            "tensions": [],
        },
        "en": {
            "period_label": "World Models & Agentic Training Synthesis",
            "headline": "Beyond Pixel Reconstruction: Abstract Latent Prediction and Action-Controllable Generative Worlds",
            "executive_summary": "World models enable multi-step imagination policy learning and extract controllable latent action spaces directly from unlabeled video streams.",
            "threads": [
                {
                    "title": "Latent World Models: DreamerV3 · I-JEPA → Genie",
                    "synthesis": "Combining symlog latent dynamics and joint-embedding prediction with unsupervised latent action codebooks.",
                    "cited_keys": ["arxiv:2301.04104", "arxiv:2301.08243", "arxiv:2402.15391"],
                }
            ],
            "tensions": [],
        },
    },
    {
        "scope": "P4_continual_and_meta_learning",
        "zh": {
            "period_label": "持续学习与可塑性综述",
            "headline": "逆转非平稳流中的神经可塑性丧失，内化上下文学习与元优化规则",
            "executive_summary": "从神经元级持续重初始化到跨回合强化学习轨迹蒸馏，研究重心正转向赋予网络终身维持高有效特征秩与快速适应新规律的能力。",
            "threads": [
                {
                    "title": "可塑性与元规则链：VeLO · Algo Distillation · Continual Backprop",
                    "synthesis": "外环元训练优化器、前向上下文内强化学习与低效神经元动态再生三条路线互补推进。",
                    "cited_keys": ["arxiv:2209.11208", "arxiv:2210.14215", "arxiv:2306.13812"],
                }
            ],
            "tensions": [],
        },
        "en": {
            "period_label": "Continual Learning & Plasticity Synthesis",
            "headline": "Reversing Plasticity Loss Under Non-Stationarity and Internalizing Meta-Learned Update Rules",
            "executive_summary": "Selective neuron re-initialization, in-context RL trajectory distillation, and meta-learned optimizers tackle lifelong adaptability from complementary angles.",
            "threads": [
                {
                    "title": "Plasticity & Meta-Optimization: VeLO · Algo Distillation · Continual Backprop",
                    "synthesis": "Maintaining effective feature rank across thousands of task shifts while distilling improvement operators into forward activations.",
                    "cited_keys": ["arxiv:2209.11208", "arxiv:2210.14215", "arxiv:2306.13812"],
                }
            ],
            "tensions": [],
        },
    },
    {
        "scope": "P5_rsi_and_open_endedness",
        "zh": {
            "period_label": "开放演化与自改进综述",
            "headline": "达尔文质量多样性档案与客观验证器闭环驱动的程序搜索与自修改智能体",
            "executive_summary": "当大模型变异算子与自动评测沙盒及多元祖先树结合时，系统实现了从发现新数学构造到自主改写进化智能体自身源码的跨越。",
            "threads": [
                {
                    "title": "开放自演化链：ARC-AGI · FunSearch · AI Scientist → Darwin Gödel",
                    "synthesis": "以未知任务技能获取效率为标尺，通过保留跳板变体的开放种群持续改进算法与代码本体。",
                    "cited_keys": ["arxiv:1911.01547", "arxiv:2312.02096", "arxiv:2408.06292", "arxiv:2505.22954"],
                }
            ],
            "tensions": [],
        },
        "en": {
            "period_label": "Open-Endedness & Self-Improvement Synthesis",
            "headline": "Program Evolution and Self-Modifying Agents Grounded in Open-Ended Archives and Verifiers",
            "executive_summary": "Pairing LLM code mutation with formal evaluators and stepping-stone archives scales from mathematical discovery to agents that rewrite and validate their own source code.",
            "threads": [
                {
                    "title": "Self-Evolution Lineage: ARC-AGI · FunSearch · AI Scientist → Darwin Gödel",
                    "synthesis": "Measuring skill-acquisition efficiency while evolving both external algorithms and the researcher agent's own scaffolding.",
                    "cited_keys": ["arxiv:1911.01547", "arxiv:2312.02096", "arxiv:2408.06292", "arxiv:2505.22954"],
                }
            ],
            "tensions": [],
        },
    },
]


def ensure_research_briefings(session: Session, *, refresh_dynamic: bool = False) -> list[ResearchBriefing]:
    """Seed or update strictly separated zh and en ResearchBriefing rows for all scopes."""
    kept_non_seeds = session.scalars(
        select(TechArtifact)
        .where(TechArtifact.is_filtered_out.is_(False), TechArtifact.is_seed_lineage.is_(False))
        .order_by(desc(TechArtifact.published_at), desc(TechArtifact.discovered_at))
        .limit(8)
    ).all()

    results: list[ResearchBriefing] = []
    for item in CURATED_BRIEFINGS_BILINGUAL:
        scope = item["scope"]
        scoped_fresh = [a for a in kept_non_seeds if scope == "global" or a.primary_pillar == scope][:4]

        for lang in ("zh", "en"):
            spec = item[lang]
            threads = list(spec["threads"])
            if scoped_fresh:
                names = [infer_moniker(a.title, a.short_moniker) for a in scoped_fresh[:3]]
                if lang == "zh":
                    threads = [
                        {
                            "title": "近期新采集入库研究",
                            "synthesis": f"近期多源通道新收录 {len(scoped_fresh)} 篇相关工作（包括 {'、'.join(names)} 等），已自动归入对应子课题并生成纯中文重点拆解。",
                            "cited_keys": [a.canonical_key for a in scoped_fresh],
                        },
                        *threads,
                    ]
                else:
                    threads = [
                        {
                            "title": "Recent Multi-Source Arrivals",
                            "synthesis": f"Newly ingested {len(scoped_fresh)} works across active feeds (including {', '.join(names)}), categorized with structured takeaways.",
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

            existing = session.scalar(
                select(ResearchBriefing).where(
                    ResearchBriefing.scope == scope,
                    ResearchBriefing.lang == lang,
                )
            )
            exec_summary = spec["executive_summary"]
            if refresh_dynamic and llm_client.is_vertex_ready and scope == "global":
                prompt_lang = (
                    "请以资深 AI 研究员视角，用 3 句纯正中文总结近期核心论文的底层技术合流趋势（严禁夹杂英文句子或任何打分词）：\n"
                    if lang == "zh"
                    else "As a principal AI researcher, summarize the converging fundamental research shifts across these works in 3 crisp English sentences (no pipeline scores):\n"
                )
                sample_papers = session.scalars(
                    select(TechArtifact)
                    .where(TechArtifact.is_filtered_out.is_(False))
                    .order_by(desc(TechArtifact.published_at), desc(TechArtifact.discovered_at))
                    .limit(14)
                ).all()
                digest_in = "\n".join(f"- {a.title}: {a.summary_text[:160]}" for a in sample_papers)
                gen = llm_client.generate(prompt_lang + digest_in, role="triage")
                if gen and len(gen.strip()) > 35:
                    exec_summary = gen.strip()

            if existing is None:
                row = ResearchBriefing(
                    scope=scope,
                    lang=lang,
                    period_label=spec["period_label"],
                    headline=spec["headline"],
                    executive_summary=exec_summary,
                    threads_json=json.dumps(threads, ensure_ascii=False),
                    tensions_json=json.dumps(spec.get("tensions", []), ensure_ascii=False),
                    cited_keys_json=json.dumps(all_cited, ensure_ascii=False),
                )
                session.add(row)
                results.append(row)
            else:
                existing.period_label = spec["period_label"]
                existing.headline = spec["headline"]
                existing.executive_summary = exec_summary
                existing.threads_json = json.dumps(threads, ensure_ascii=False)
                existing.tensions_json = json.dumps(spec.get("tensions", []), ensure_ascii=False)
                existing.cited_keys_json = json.dumps(all_cited, ensure_ascii=False)
                results.append(existing)

    session.flush()
    return results
