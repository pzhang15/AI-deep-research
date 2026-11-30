from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

import yaml
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ai_deep_research.briefing import (
    build_bilingual_highlights,
    ensure_research_briefings,
    infer_moniker,
    infer_published_at,
    infer_subtopic,
    normalize_highlights_payload,
    shorten_delta_label,
    shorten_delta_label_en,
    synthesize_distilled_headlines,
)
from ai_deep_research.config import settings
from ai_deep_research.models import DeepReview, LineageEdge, ResearchHypothesis, ResearchNote, TechArtifact


def _parse_dt(val: str | None, arxiv_id: str | None) -> datetime | None:
    if val:
        try:
            return datetime.fromisoformat(str(val).replace("Z", "+00:00"))
        except Exception:
            pass
    return infer_published_at(arxiv_id)


SEED_TITLE_ZH: dict[str, str] = {
    "arxiv:2407.04620": "TTT · 把隐藏状态升级为推理期梯度更新的快权重网络",
    "arxiv:2501.00663": "Titans · 惊奇度动量与遗忘门驱动的测试期长期神经记忆",
    "arxiv:2412.06464": "Gated DeltaNet · 融合门控衰减与 Delta 纠错擦写的线性记忆",
    "arxiv:2312.00752": "Mamba · 输入依赖选择性状态空间的线性序列建模",
    "arxiv:2412.06769": "Coconut · 绕过离散词表在连续隐状态空间直接推演思维链",
    "arxiv:2502.05171": "Recurrent Depth · 权重共享循环深度扩展潜空间测试期算力",
    "arxiv:2412.09871": "BLT · 用信息熵动态字节分块取代静态词表分词",
    "arxiv:2502.11089": "NSA · 硬件对齐且端到端可训练的原生分层稀疏注意力",
    "arxiv:2201.02177": "Grokking · 过拟合很久后突然涌现泛化的相变动力学",
    "arxiv:2502.16982": "Muon · 矩阵谱正交化更新实现百亿参数高效稳定预训练",
    "arxiv:2409.11321": "SOAP · 在二阶特征旋转基底上运行对角自适应更新",
    "arxiv:2203.03466": "μP · 跨宽度规模零样本直接迁移最优学习率的参数化律",
    "arxiv:2501.12948": "DeepSeek-R1 · 仅靠客观结果奖励自发涌现长推理与反思",
    "arxiv:2503.14476": "DAPO · 解耦上下裁剪防止大规模推理强化学习熵坍缩",
    "arxiv:2301.04104": "DreamerV3 · 单一潜空间世界模型跨异构环境通用控制",
    "arxiv:2301.08243": "I-JEPA · 在抽象表征空间而非像素空间做自监督预测",
    "arxiv:2402.15391": "Genie · 从无动作标注视频自监督涌现可交互生成式世界",
    "arxiv:2306.13812": "Continual Backprop · 选择性重置休眠神经元修复持续学习可塑性丧失",
    "arxiv:2210.14215": "Algorithm Distillation · 跨回合轨迹压缩实现上下文内强化学习",
    "arxiv:2209.11208": "VeLO · 元演化训练通用神经网络优化器取代手工学习率调度",
    "arxiv:2505.22954": "Darwin Gödel Machine · 代码自改写与种群归档驱动的自进化智能体",
    "arxiv:2408.06292": "AI Scientist · 从构思、编码实验到撰稿审稿的端到端科研闭环",
    "arxiv:2312.02096": "FunSearch · 大模型程序变异结合确定性评估发现全新数学构造",
    "arxiv:1911.01547": "ARC · 以极少样本抽象程序归纳效率重新定义通用智能度量",
}

SEED_HEADLINE_EN: dict[str, str] = {
    "arxiv:2407.04620": "TTT · Hidden States as Self-Supervised Fast-Weight Networks",
    "arxiv:2501.00663": "Titans · Surprise-Momentum Neural Long-Term Memory at Test Time",
    "arxiv:2412.06464": "Gated DeltaNet · Scalar Decay Meets Surgical Delta-Rule Memory",
    "arxiv:2312.00752": "Mamba · Input-Selective Linear-Time State Space Sequence Modeling",
    "arxiv:2412.06769": "Coconut · Multi-Branch Reasoning in Continuous Latent Space",
    "arxiv:2502.05171": "Recurrent Depth · Test-Time Compute via Weight-Tied Latent Loops",
    "arxiv:2412.09871": "Byte Latent Transformer · Entropy-Driven Dynamic Patching Over Tokens",
    "arxiv:2502.11089": "Native Sparse Attention · Hardware-Aligned Trainable Hierarchical Sparsity",
    "arxiv:2201.02177": "Grokking · Delayed Generalization Phase Transitions Past Overfitting",
    "arxiv:2502.16982": "Muon · Newton-Schulz Orthogonalized Updates for Frontier LLM Scaling",
    "arxiv:2409.11321": "SOAP · Running Adam in Shampoo's Eigenbasis for Fast Pretraining",
    "arxiv:2203.03466": "μP · Zero-Shot Hyperparameter Transfer Across Model Widths",
    "arxiv:2501.12948": "DeepSeek-R1 · Emergent Self-Verification via Pure Outcome RL",
    "arxiv:2503.14476": "DAPO · Asymmetric Clipping Against Policy Entropy Collapse in RLVR",
    "arxiv:2301.04104": "DreamerV3 · Mastering Diverse Domains via Latent World Imagination",
    "arxiv:2301.08243": "I-JEPA · Self-Supervised Prediction in Abstract Representation Space",
    "arxiv:2402.15391": "Genie · Action-Controllable Worlds Learned from Unlabeled Video",
    "arxiv:2306.13812": "Continual Backprop · Curing Plasticity Loss via Selective Unit Reset",
    "arxiv:2210.14215": "Algorithm Distillation · In-Context RL from Training Histories",
    "arxiv:2209.11208": "VeLO · Meta-Evolved Learned Optimizers Without Schedule Tuning",
    "arxiv:2505.22954": "Darwin Gödel Machine · Archive-Driven Self-Rewriting Coding Agents",
    "arxiv:2408.06292": "The AI Scientist · End-to-End Automated Hypothesis, Code & Paper Loop",
    "arxiv:2312.02096": "FunSearch · Mathematical Discovery via LLM Program Evolution",
    "arxiv:1911.01547": "Measure of Intelligence · Skill-Acquisition Efficiency & ARC",
}

EDGE_EN_TRANSLATIONS: dict[tuple[str, str], tuple[str, str]] = {
    ("arxiv:2210.14215", "arxiv:2407.04620"): (
        "Implicit in-context RL → explicit fast-weight gradient",
        "TTT turns Algorithm Distillation's implicit in-context adaptation into explicit self-supervised gradient descent on hidden-state weights.",
    ),
    ("arxiv:2306.13812", "arxiv:2407.04620"): (
        "Continual plasticity internalized into single-sequence inference",
        "Non-stationary plasticity constraints identified by Continual Backprop govern long-horizon online fast-weight updates inside TTT.",
    ),
    ("arxiv:2312.00752", "arxiv:2407.04620"): (
        "Replaces fixed linear state with trainable neural network",
        "TTT overcomes Mamba's fixed-dimension linear state bottleneck over long contexts by upgrading the state into a trainable MLP.",
    ),
    ("arxiv:2312.00752", "arxiv:2412.06464"): (
        "+ Householder Delta Rule for surgical key-value overwrite",
        "Gated DeltaNet pairs Mamba's scalar gating decay with Delta Rule key-value updates for precise associative recall.",
    ),
    ("arxiv:2407.04620", "arxiv:2501.00663"): (
        "+ Surprise-driven momentum & adaptive weight-decay gate",
        "Titans extends TTT with momentum over past surprise and an input-dependent forgetting gate in deep long-term memory.",
    ),
    ("arxiv:2412.06464", "arxiv:2501.00663"): (
        "Generalizes gated forgetting to deep nonlinear neural memory",
        "Titans unifies adaptive gating decay from Gated DeltaNet with multi-layer test-time gradient memory and window attention.",
    ),
    ("arxiv:2306.13812", "arxiv:2501.00663"): (
        "Adaptive weight decay prevents fast-weight saturation",
        "Insights on plasticity loss directly motivate Titans' adaptive forgetting gate across multi-million-token test-time streams.",
    ),
    ("arxiv:2412.06464", "arxiv:2502.11089"): (
        "Hardware-aligned native sparse exact attention vs. linear state",
        "NSA counters linear-state recall loss via end-to-end trainable compressed, selected, and sliding-window sparse attention.",
    ),
    ("arxiv:2201.02177", "arxiv:2412.06769"): (
        "Emergent internal circuits → explicit continuous latent thoughts",
        "Building on Grokking's internal algorithmic representations, Coconut removes discrete token bottlenecks during reasoning.",
    ),
    ("arxiv:2412.06769", "arxiv:2502.05171"): (
        "Finetuned latent CoT → pretrained arbitrary-step recurrent depth",
        "Recurrent Depth brings continuous latent iteration into pretraining via input-anchored shared recurrent core blocks.",
    ),
    ("arxiv:2412.09871", "arxiv:2502.05171"): (
        "Entropy-based dynamic patches × adaptive recurrent depth",
        "BLT adapts horizontal compute via byte entropy patches while Recurrent Depth scales vertical compute per token.",
    ),
    ("arxiv:2203.03466", "arxiv:2409.11321"): (
        "Spectral conditioning → rotated eigenbasis Adam",
        "Following μP's spectral view of weight updates, SOAP runs elementwise Adam inside Shampoo's rotated eigenbasis.",
    ),
    ("arxiv:2203.03466", "arxiv:2502.16982"): (
        "+ 0.2√max(A,B) shape-aware update RMS preservation",
        "Muon applies μP-inspired RMS update matching across heterogeneous matrix shapes to transfer AdamW hyperparameters directly.",
    ),
    ("arxiv:2409.11321", "arxiv:2502.16982"): (
        "Stateless 5-step Newton-Schulz replaces eigenbasis state",
        "Muon achieves ~2x pretraining efficiency using stateless polynomial orthogonalization without storing Kronecker factors.",
    ),
    ("arxiv:2209.11208", "arxiv:2502.16982"): (
        "Meta-learned non-diagonal updates → analytical orthogonal rule",
        "Muon realizes hardware-friendly analytical matrix updates aligned with the non-diagonal behaviors sought by VeLO.",
    ),
    ("arxiv:1911.01547", "arxiv:2501.12948"): (
        "Fluid skill efficiency → pure outcome-RL emergent reflection",
        "ARC-AGI's test-time skill acquisition framing serves as the north star for verifiable-reward reasoning models.",
    ),
    ("arxiv:2501.12948", "arxiv:2503.14476"): (
        "+ Clip-Higher asymmetric bounds prevent entropy collapse",
        "DAPO diagnoses mid-training entropy collapse in GRPO and stabilizes long-CoT RL via asymmetric clipping and dynamic sampling.",
    ),
    ("arxiv:2301.04104", "arxiv:2402.15391"): (
        "Action-labeled RL worlds → unlabeled video latent-action worlds",
        "Genie extends DreamerV3's latent imagination paradigm to raw internet videos via an unsupervised latent action codebook.",
    ),
    ("arxiv:2301.08243", "arxiv:2402.15391"): (
        "Abstract latent prediction informs compact world dynamics",
        "I-JEPA's non-pixel representation prediction directly shapes modern controllable latent world models.",
    ),
    ("arxiv:2312.02096", "arxiv:2408.06292"): (
        "Single heuristic evolution → end-to-end automated research loop",
        "AI Scientist expands FunSearch from isolated function search to full hypothesis, experiment execution, and peer review.",
    ),
    ("arxiv:2312.02096", "arxiv:2505.22954"): (
        "Evolving external programs → open-ended agent self-modification",
        "Darwin Gödel Machine applies quality-diversity evolutionary archives to rewrite the coding agent's own source codebase.",
    ),
    ("arxiv:2408.06292", "arxiv:2505.22954"): (
        "Generating external papers → recursively evolving the agent itself",
        "DGM moves beyond modifying external task templates to empirically validated self-improvement of the agent architecture.",
    ),
}


EXEMPLAR_DEEP_READS: dict[str, dict[str, Any]] = {
    "arxiv:2501.00663": {
        "equations": [
            {
                "env": "align",
                "label": "eq:surprise_momentum",
                "latex": r"S_t = \eta_t S_{t-1} - \theta_t \nabla_{\mathcal{M}_{t-1}} \ell(\mathcal{M}_{t-1}; x_t), \qquad \mathcal{M}_t = (1 - \alpha_t)\mathcal{M}_{t-1} + S_t",
            },
            {
                "env": "equation",
                "label": "eq:associative_loss",
                "latex": r"\ell(\mathcal{M}_{t-1}; x_t) = \left\| \mathcal{M}_{t-1}(k_t) - v_t \right\|_2^2, \quad k_t = x_t W_K,\; v_t = x_t W_V",
            },
            {
                "env": "equation",
                "label": "eq:mac_forward",
                "latex": r"h_t = \mathcal{M}_{t-1}(q_t), \qquad \tilde{x}_t = \big[ p_1, \dots, p_{N_p} \,\|\, h_t \,\|\, x_t \big], \qquad y_t = \mathrm{Attn}(\tilde{x}_t)",
            },
        ],
        "code": [
            {
                "repo": "lucidrains/titans-pytorch",
                "path": "titans_pytorch/neural_memory.py",
                "url": "https://github.com/lucidrains/titans-pytorch/blob/main/titans_pytorch/neural_memory.py",
                "language": "python",
                "code": (
                    "def update_neural_memory(memory_mlp, x_chunk, prev_surprise, alpha_gate, eta_gate, theta_lr):\n"
                    "    keys, values = proj_k(x_chunk), proj_v(x_chunk)\n"
                    "    def assoc_loss(params):\n"
                    "        pred_v = functional_call(memory_mlp, params, (keys,))\n"
                    "        return F.mse_loss(pred_v, values)\n\n"
                    "    grads = grad(assoc_loss)(memory_mlp.parameters_dict())\n"
                    "    surprise = {k: eta_gate * prev_surprise[k] - theta_lr * g for k, g in grads.items()}\n"
                    "    next_params = {k: (1.0 - alpha_gate) * p + surprise[k] for k, p in memory_mlp.parameters_dict().items()}\n"
                    "    return next_params, surprise"
                ),
            }
        ],
        "deconstruction_md": (
            "## 问题本质：为什么注意力与线性状态空间各自只拼对了一半？\n\n"
            "生物认知从不用单一存储介质处理全部时间尺度：短期工作记忆依赖高分辨率但容量有限的瞬时聚焦，而长期情景记忆则通过突触可塑性将反常或重要事件压缩进神经网络权重。"
            "标准自注意力相当于无限膨胀的工作记忆（受限于二次方计算与键值缓存墙），而线性状态空间模型将全部历史压入固定维度的线性矩阵，跨越百万词元时不可避免发生容量饱和。\n\n"
            "Titans 将长期记忆显式建模为**测试期通过在线梯度下降持续更新权重的深层多层感知机 $\\mathcal{M}_t$**，并补齐纯测试期训练所缺失的两项关键动力学：**惊奇度持续动量**与**自适应主动遗忘**。\n\n"
            "## 核心数学机制推导\n\n"
            "给定输入 $x_t$，记忆模块以键值联想误差范数作为测试期自监督损失。剧烈的预测误差代表高惊奇事件，触发显著的快权重写入：\n\n"
            "$$\n"
            "S_t = \\eta_t S_{t-1} - \\theta_t \\nabla_{\\mathcal{M}_{t-1}} \\left\\| \\mathcal{M}_{t-1}(k_t) - v_t \\right\\|_2^2, \\qquad \\mathcal{M}_t = (1 - \\alpha_t)\\mathcal{M}_{t-1} + S_t\n"
            "$$\n\n"
            "- **瞬时惊奇与持续惊奇动量**：门控系数 $\\eta_t$ 控制重大语义转折在后续词元内的持续写入惯性，避免单步梯度噪声淹没关键线索。\n"
            "- **自适应遗忘门**：当话题切换时，$\\alpha_t \\to 1$ 平滑擦除陈旧快权重，避免长期在线写入导致参数饱和。\n"
            "- **分块张量化并行**：将长序列切分为块，块内梯度合并为稠密矩阵乘，兼顾非线性深层记忆表达力与硬件张量核吞吐。"
        ),
        "deconstruction_en_md": (
            "## First Principles: Why Attention and Linear RNNs Each Solve Half the Memory Problem\n\n"
            "Biological cognition separates high-resolution, bounded-capacity working memory from synaptic long-term memory consolidated via surprise. "
            "Full self-attention acts like unbounded working memory with quadratic cost, whereas linear state-space models compress arbitrary histories into fixed-size linear matrices that saturate over million-token horizons.\n\n"
            "Titans models long-term memory explicitly as a **deep multilayer perceptron $\\mathcal{M}_t$ updated online during inference via gradient descent**, adding two essential dynamics missing in vanilla TTT: **surprise momentum** and **adaptive weight-decay forgetting**.\n\n"
            "## Mathematical Formulation\n\n"
            "Given token $x_t$, the memory minimizes associative key-value prediction error at test time:\n\n"
            "$$\n"
            "S_t = \\eta_t S_{t-1} - \\theta_t \\nabla_{\\mathcal{M}_{t-1}} \\left\\| \\mathcal{M}_{t-1}(k_t) - v_t \\right\\|_2^2, \\qquad \\mathcal{M}_t = (1 - \\alpha_t)\\mathcal{M}_{t-1} + S_t\n"
            "$$\n\n"
            "- **Momentary vs. Past Surprise**: Gate $\\eta_t \\in [0,1]$ sustains gradient momentum across narrative shifts.\n"
            "- **Adaptive Weight Decay**: Gate $\\alpha_t$ clears stale fast weights on context boundaries, preventing parameter saturation.\n"
            "- **Chunkwise Tensor Parallelism**: Computing intra-chunk gradients with respect to chunk-start weights converts online MLP updates into high-arithmetic-intensity MatMuls."
        ),
        "critique_md": (
            "## 关键消融对比与工程边界批判\n\n"
            "| 耦合架构 | 记忆与注意力协作方式 | 超长推理表现 | 工程权衡 |\n"
            "| :--- | :--- | :--- | :--- |\n"
            "| **上下文记忆型 (MAC)** | 从历史 $\\mathcal{M}_{t-1}$ 检索向量拼入局部滑窗注意力 | 2M 大海捞针与多跳推理最优 | 分块间存在串行状态依赖 |\n"
            "| **门控融合型 (MAG)** | 滑窗注意力分支与深层神经记忆分支并行门控融合 | 通用语言建模与长程检索均衡 | 结构对称简洁 |\n"
            "| **层间堆叠型 (MAL)** | 将神经记忆层与注意力层顺序交替堆叠 | 训练吞吐最高 | 深层传播时早期精确细节易损耗 |\n\n"
            "1. **深层快权重的多并发状态显存压力**：虽然 $2\\sim 4$ 层记忆网络一致优于线性记忆，但高并发服务场景下每个用户长会话均需驻留一份独立快权重参数与动量张量。\n"
            "2. **分块陈旧梯度偏差**：块跨度过大时，块末词元无法即时读取块首刚刚写入的新实体绑定关系。"
        ),
        "critique_en_md": (
            "## Ablation Evidence & Scaling Boundaries\n\n"
            "| Variant | Coupling Topology | Long-Horizon Recall | Systems Trade-off |\n"
            "| :--- | :--- | :--- | :--- |\n"
            "| **MAC (Memory as Context)** | Queries $\\mathcal{M}_{t-1}$ and prepends retrieved tokens to local attention | Strongest at 2M+ needle & multi-hop | Sequential inter-chunk state dependency |\n"
            "| **MAG (Memory as Gate)** | Parallel sliding-window attention and neural memory fused via gating | Balanced language modeling & recall | Clean dual-branch parallelism |\n"
            "| **MAL (Memory as Layer)** | Interleaves memory and attention layers sequentially | Highest raw throughput | Bottlenecks fine-grained recall in deep stacks |\n\n"
            "1. **Per-Session Fast-Weight Memory Footprint**: Multi-layer memory ($L_M \\ge 2$) beats linear memory consistently, but concurrent multi-tenant serving must store per-request fast-weight tensors.\n"
            "2. **Intra-Chunk Gradient Staleness**: Large chunk sizes trade immediate within-chunk entity binding for higher MatMul throughput."
        ),
        "synthesis_md": (
            "## 跨研究脉络合流推演\n\n"
            "Titans 将 **序列架构（架构与记忆脉络）** 与 **持续学习可塑性（持续可塑性脉络）** 直接合二为一：两百万词元的单次推理即是一场持续非平稳在线学习。将快权重动量与谱正交归一化或休眠单元再生结合，有望彻底消除超长序列后段的记忆秩退化。"
        ),
        "synthesis_en_md": (
            "## Cross-Stream Synthesis\n\n"
            "Titans bridges **Sequence Architecture** and **Continual Plasticity**: a two-million-token inference pass is literally a non-stationary continual learning stream. Coupling fast-weight momentum with spectral orthogonalization or selective neuron regeneration could prevent late-horizon rank collapse."
        ),
        "hypotheses": [
            {
                "title": "对 Titans 惊奇度动量施加三步多项式正交化以延缓长程快权重秩坍缩",
                "title_en": "Orthogonalizing Titans Surprise Momentum via 3-Step Newton-Schulz to Prevent Long-Horizon Fast-Weight Rank Collapse",
                "bridged_pillars": ["P1_architecture_extensions", "P2_training_dynamics_and_rl"],
                "core_claim": "在超过 512K 词元的连续写入中，惊奇度动量易被高频模式主导；对其施加轻量正交归一化可显著提升早期长尾稀有键值的晚期召回率。",
                "core_claim_en": "Over 512K+ token test-time streams, surprise momentum becomes dominated by top singular directions; applying 3-step Newton-Schulz orthogonalization preserves rare key-value recall.",
                "toy_experiment_design": "在单张 24GB GPU 上训练 120M 参数模型，在含 200 组稀有键值覆写的 128K 流式检索任务上对比欧氏动量与正交化动量（约 5 小时）。",
                "toy_experiment_design_en": "Train a 120M Titans-MAG model on a single 24GB GPU and evaluate recall of 200 rare key-value pairs planted in the first 10% of a 128K stream (~5 hours).",
                "falsification_criterion": "若长尾键值晚期召回率提升不足 2%，或分块并行延迟增加超过 25%，则证伪其实用价值。",
                "falsification_criterion_en": "Falsified if tail key-value recall improves by < 2% or chunkwise latency overhead exceeds 25%.",
            }
        ],
    },
    "arxiv:2502.16982": {
        "equations": [
            {
                "env": "align",
                "label": "eq:muon_update",
                "latex": r"M_t = \mu M_{t-1} + G_t, \qquad O_t = \mathrm{NewtonSchulz}_5(M_t), \qquad W_t = (1 - \eta \lambda) W_{t-1} - \eta \cdot 0.2\sqrt{\max(A, B)}\, O_t",
            },
            {
                "env": "equation",
                "label": "eq:ns_iteration",
                "latex": r"X_k = a X_{k-1} + b (X_{k-1} X_{k-1}^\top) X_{k-1} + c (X_{k-1} X_{k-1}^\top)^2 X_{k-1}, \quad (a,b,c)=(3.4445, -4.7750, 2.0315)",
            },
        ],
        "code": [
            {
                "repo": "KellerJordan/Muon",
                "path": "muon.py",
                "url": "https://github.com/KellerJordan/Muon/blob/master/muon.py",
                "language": "python",
                "code": (
                    "def zeropower_via_newtonschulz5(G: torch.Tensor, steps: int = 5) -> torch.Tensor:\n"
                    "    a, b, c = (3.4445, -4.7750, 2.0315)\n"
                    "    X = G.bfloat16()\n"
                    "    if G.size(-2) > G.size(-1):\n"
                    "        X = X.mT\n"
                    "    X = X / (X.norm(dim=(-2, -1), keepdim=True) + 1e-7)\n"
                    "    for _ in range(steps):\n"
                    "        A = X @ X.mT\n"
                    "        B = b * A + c * A @ A\n"
                    "        X = a * X + B @ X\n"
                    "    return X.mT if G.size(-2) > G.size(-1) else X"
                ),
            }
        ],
        "deconstruction_md": (
            "## 问题本质：逐元素对角优化器为何低估了稀有奇异方向？\n\n"
            "神经网络中间层梯度矩阵往往高度低秩——少数主导奇异方向占据绝大部分能量，而承载细粒度知识的尾部奇异方向信号微弱。"
            "理想正交更新 $U V^\\top$ 将所有非零奇异值拉平至同一量级。本文解决了 Muon 从小规模试验走向百亿参数长周期预训练的两大稳定性障碍：\n\n"
            "$$\n"
            "W_t = (1 - \\eta \\lambda) W_{t-1} - \\eta \\cdot 0.2\\sqrt{\\max(A, B)}\\, \\mathrm{NewtonSchulz}_5(M_t)\n"
            "$$\n\n"
            "1. **显式解耦权重衰减**：抑制恒定谱范数步长引发的后期权重无界增长与注意力饱和。\n"
            "2. **跨形状元素均方根对齐**：乘以 $0.2\\sqrt{\\max(A,B)}$ 使任意形状矩阵更新幅度与成熟 AdamW 超参严格对齐。"
        ),
        "deconstruction_en_md": (
            "## First Principles: Why Elementwise Diagonal Optimizers Starve Tail Singular Directions\n\n"
            "Hidden-layer gradient matrices in LLMs are heavily low-rank: a few dominant singular vectors carry most of the energy while rare reasoning directions receive tiny updates. "
            "Orthogonalizing momentum ($U V^\\top$) equalizes step sizes across all active singular directions. Scaling Muon to multi-billion-token LLM pretraining required two critical fixes:\n\n"
            "$$\n"
            "W_t = (1 - \\eta \\lambda) W_{t-1} - \\eta \\cdot 0.2\\sqrt{\\max(A, B)}\\, \\mathrm{NewtonSchulz}_5(M_t)\n"
            "$$\n\n"
            "1. **Decoupled Weight Decay**: Prevents unbounded spectral norm growth and late-training attention logit explosion.\n"
            "2. **Shape-Aware RMS Matching**: Scaling by $0.2\\sqrt{\\max(A,B)}$ aligns elementwise update RMS across attention, FFN, and MoE projections."
        ),
        "critique_md": (
            "## 实验证据与边界条件审视\n\n"
            "- **算力曲线平移**：在 16B 混合专家模型高达 5.7T 词元训练上稳定实现约 **2 倍样本效率提升**。\n"
            "- **适用边界**：词嵌入层与输出词表头属于稀疏查表结构，仍须保留一阶自适应优化器处理，不可强套矩阵正交化。"
        ),
        "critique_en_md": (
            "## Empirical Audit & Operational Boundaries\n\n"
            "- **Compute Pareto Shift**: Achieves ~2x compute efficiency over tuned AdamW up to a 16B MoE trained on 5.7T tokens.\n"
            "- **Embedding Boundary**: Token embeddings and output heads perform sparse row lookups rather than dense linear maps and must remain on AdamW."
        ),
        "synthesis_md": (
            "## 跨领域迁移潜力\n\n"
            "无状态五步多项式正交算子比维护二阶预条件矩阵更契合现代加速器显存带宽约束，可直接迁移用于抑制持续学习中的特征秩退化。"
        ),
        "synthesis_en_md": (
            "## Cross-Stream Synthesis\n\n"
            "Stateless quintic polynomial orthogonalization aligns with high-FLOP/byte accelerators far better than Kronecker preconditioners and transfers naturally to continual plasticity maintenance."
        ),
        "hypotheses": [
            {
                "title": "利用 Muon 满谱正交更新延缓非平稳持续微调中的有效特征秩坍缩",
                "title_en": "Mitigating Effective Rank Collapse in Continual Finetuning via Muon Spectral Updates",
                "bridged_pillars": ["P2_training_dynamics_and_rl", "P4_continual_and_meta_learning"],
                "core_claim": "每步强制注入满谱正交增量天然抑制权重奇异值向低维坍缩，可在无需重初始化神经元的前提下保持长期多阶段任务可塑性。",
                "core_claim_en": "Full-spectrum orthogonal updates counteract singular-value collapse across sequential distribution shifts without random neuron resets.",
                "toy_experiment_design": "在 20 阶段顺序分布漂移基准上对比对角自适应优化器与矩阵正交更新的稳定秩演化曲线。",
                "toy_experiment_design_en": "Compare activation stable rank and new-task convergence across 20 sequential distribution shifts under AdamW vs. Muon.",
                "falsification_criterion": "若第 20 阶段稳定秩与收敛速度较基线提升不足 3%，则证伪该假说。",
                "falsification_criterion_en": "Falsified if stage-20 stable rank and adaptation loss improve by < 3% over tuned AdamW + weight decay.",
            }
        ],
    },
    "arxiv:2501.12948": {
        "equations": [
            {
                "env": "align",
                "label": "eq:grpo_objective",
                "latex": r"\mathcal{J}_{\mathrm{GRPO}}(\theta) = \mathbb{E}_{q, \{o_i\}_{i=1}^G \sim \pi_{\theta_{\mathrm{old}}}} \left[ \frac{1}{G}\sum_{i=1}^G \min\!\left(\rho_i(\theta) A_i,\, \mathrm{clip}(\rho_i(\theta), 1-\varepsilon, 1+\varepsilon) A_i\right) - \beta \mathbb{D}_{\mathrm{KL}}(\pi_\theta \,\|\, \pi_{\mathrm{ref}}) \right]",
            },
            {
                "env": "equation",
                "label": "eq:group_advantage",
                "latex": r"A_i = \frac{r_i - \mathrm{mean}(\{r_1, \dots, r_G\})}{\mathrm{std}(\{r_1, \dots, r_G\}) + \delta}",
            },
        ],
        "code": [
            {
                "repo": "BytedTsinghua-SIA/DAPO",
                "path": "verl/trainer/ppo/core_algos.py",
                "url": "https://github.com/deepseek-ai/DeepSeek-R1",
                "language": "python",
                "code": (
                    "def compute_grpo_outcome_advantage(token_level_rewards: torch.Tensor, group_ids: torch.Tensor):\n"
                    "    scores = token_level_rewards.sum(dim=-1)\n"
                    "    advantages = torch.zeros_like(scores)\n"
                    "    for gid in torch.unique(group_ids):\n"
                    "        mask = (group_ids == gid)\n"
                    "        grp = scores[mask]\n"
                    "        advantages[mask] = (grp - grp.mean()) / (grp.std() + 1e-6)\n"
                    "    return advantages.unsqueeze(-1)"
                ),
            }
        ],
        "deconstruction_md": (
            "## 问题本质：复杂推理应当被手把手模仿，还是由客观结果奖励自主涌现？\n\n"
            "跳过人工监督微调与脆弱的过程奖励模型，直接对基座模型施加规则可验证结果奖励，利用组内相对优势替代价值评判网络：\n\n"
            "$$\n"
            "A_i = \\frac{r_i - \\mathrm{mean}(\\{r_1, \\dots, r_G\\})}{\\mathrm{std}(\\{r_1, \\dots, r_G\\}) + \\delta}\n"
            "$$\n\n"
            "在单纯优化最终正确率的压力下，模型自发延长思考步数并涌现停顿验算与自我纠错行为。"
        ),
        "deconstruction_en_md": (
            "## First Principles: Incentivizing Reasoning Without Step-Level Human Supervision\n\n"
            "Skipping supervised CoT warm-up and brittle neural process reward models, DeepSeek-R1-Zero applies rule-verifiable outcome rewards directly to the base model via Group Relative Policy Optimization:\n\n"
            "$$\n"
            "A_i = \\frac{r_i - \\mathrm{mean}(\\{r_1, \\dots, r_G\\})}{\\mathrm{std}(\\{r_1, \\dots, r_G\\}) + \\delta}\n"
            "$$\n\n"
            "Driven solely by outcome accuracy, response length scales organically as self-verification and backtracking emerge."
        ),
        "critique_md": (
            "## 负向实验结论与边界批判\n\n"
            "- **神经过程奖励模型易被钻空子**：大规模强化学习会迅速利用神经打分器的漏洞导致奖励黑客崩溃。\n"
            "- **小参数基座的探索瓶颈**：中小型模型直接跑纯强化学习远不如从大模型涌现轨迹蒸馏高效。\n"
            "- **对称裁剪引发的后期熵坍缩**：标准上界裁剪压制了低概率探索词元的抬升空间。"
        ),
        "critique_en_md": (
            "## Negative Results & Scaling Caveats\n\n"
            "- **Neural PRM Reward Hacking**: Learned step-level reward models succumb to exploitation under large-scale RL.\n"
            "- **Small-Model Exploration Gap**: Distilling emergent long-CoT traces into smaller dense models outperforms running pure RL on small bases from scratch.\n"
            "- **Entropy Collapse Risk**: Symmetric PPO clipping suppresses low-probability exploratory tokens over long runs."
        ),
        "synthesis_md": (
            "## 范式延伸\n\n"
            "任何具备低成本确定性验证器的领域（形式化数学证明、代码执行沙盒、电路仿真）均可复刻这一脱离人类标注语料的自我提升飞轮。"
        ),
        "synthesis_en_md": (
            "## Paradigm Synthesis\n\n"
            "Any domain equipped with fast deterministic verifiers—formal theorem proving, executable code sandboxes, physical simulation—can sustain autonomous post-training scaling beyond human demonstrations."
        ),
        "hypotheses": [
            {
                "title": "结合循环深度潜推理与组内相对策略优化压缩显式思维链长度",
                "title_en": "Coupling Recurrent-Depth Latent Loops with GRPO to Compress Explicit CoT Token Overhead",
                "bridged_pillars": ["P2_training_dynamics_and_rl", "P1_architecture_extensions"],
                "core_claim": "将结果奖励同时回传至自适应潜循环步数门控，可在缩短一半显式输出词元的同时维持同等数学推理通过率。",
                "core_claim_en": "Reinforcing adaptive recurrent-depth halting gates alongside token generation can halve explicit CoT token length at iso-accuracy.",
                "toy_experiment_design": "在数学推理基准上对比纯词元展开与潜循环块混合展开的同算力准确率曲线。",
                "toy_experiment_design_en": "Compare iso-FLOP accuracy on GSM8K/MATH-500 between token-only GRPO and hybrid latent-loop GRPO.",
                "falsification_criterion": "若同算力下混合策略准确率落后纯显式词元基线超过 2%，则证伪该假设。",
                "falsification_criterion_en": "Falsified if iso-FLOP accuracy trails token-only GRPO by > 2%.",
            }
        ],
    },
    "arxiv:2407.04620": {
        "equations": [],
        "code": [],
        "deconstruction_md": (
            "## 问题本质：把序列隐藏状态升级为在线学习的模型权重\n\n"
            "循环神经网络或线性注意力的真正短板并非计算复杂度，而是固定维度的向量状态容量有限。**TTT（Test-Time Training）** 的洞察极具穿透力：既然隐藏状态负责压缩历史上下文，不如直接将隐藏状态定义为一个微型神经网络的权重矩阵 $W_t$，并让每一个新词元触发一次自监督梯度下降：\n\n"
            "$$\n"
            "W_t = W_{t-1} - \\eta \\nabla_W \\ell(W_{t-1}; x_t), \\quad \\ell(W; x_t) = \\| f(x_t \\theta_K; W) - x_t \\theta_V \\|_2^2\n"
            "$$\n\n"
            "当内部模型 $f$ 取线性层时，其对偶形式恰好退化为线性注意力；而当 $f$ 升级为双层非线性 MLP（`TTT-MLP`）时，测试期隐藏状态的表征容量突破线性上界。为了兼顾 GPU 张量核利用率，作者按小批量（如 16 个词元一个 mini-batch）并行累积内循环梯度。"
        ),
        "deconstruction_en_md": (
            "## First Principles: Elevating Hidden State into Trainable Fast Weights\n\n"
            "Linear RNNs and linear attention fail on long contexts not because of $O(N)$ compute, but because a fixed-size vector state compresses history poorly. **TTT** replaces the vector state with the weights $W_t$ of an inner neural model updated online via self-supervised gradient descent:\n\n"
            "$$\n"
            "W_t = W_{t-1} - \\eta \\nabla_W \\ell(W_{t-1}; x_t), \\quad \\ell(W; x_t) = \\| f(x_t \\theta_K; W) - x_t \\theta_V \\|_2^2\n"
            "$$\n\n"
            "When $f$ is linear, the dual form recovers linear attention; when $f$ is a two-layer `TTT-MLP`, state capacity scales nonlinearly while mini-batch gradient accumulation preserves GPU Tensor Core throughput."
        ),
        "critique_md": (
            "## 关键实证与边界审视\n\n"
            "- **超长上下文困惑度单调下降**：在 32k 上下文窗口下，`TTT-MLP` 克服了 Mamba 在后期趋平的瓶颈，随着上下文增长持续降低困惑度。\n"
            "- **核函数与显存吞吐权衡**：双层 MLP 内循环需要在寄存器/SRAM 中驻留激活梯度，当内模型宽度继续放大时极易触及片上 SRAM 容量墙。\n"
            "- **缺乏自适应遗忘与动量**：纯单步 SGD 对局部噪声敏感且难以主动擦除过期状态——这一缺陷直接催生了后续 `Titans` 的惊奇度动量与遗忘门。"
        ),
        "critique_en_md": (
            "## Empirical Verdict & Hardware Boundaries\n\n"
            "- **Monotonic PPL Gains up to 32k**: `TTT-MLP` continues improving perplexity past 16k–32k tokens where Mamba plateaus.\n"
            "- **On-Chip SRAM Ceiling**: Storing inner-MLP forward activations and backward gradients inside SRAM constrains inner hidden width.\n"
            "- **Vanilla Inner SGD Fragility**: Without momentum or an explicit forgetting gate, pure inner-loop SGD accumulates stale context—directly motivating `Titans`."
        ),
        "synthesis_md": (
            "## 谱系定位与研究启示\n\n"
            "TTT 打通了「序列建模」与「元学习快权重」之间的桥梁：预训练优化外循环投影矩阵 $(\\theta_K, \\theta_V)$，推理执行内循环自适应更新。后续值得关注将二阶正交化更新（如 Muon 思路）引入内循环快权重以提升单步记忆效率。"
        ),
        "synthesis_en_md": (
            "## Lineage Position & Research Takeaways\n\n"
            "TTT unifies sequence modeling and meta-learned fast weights: outer-loop pretraining shapes $(\\theta_K, \\theta_V)$ while inference runs inner-loop adaptation. A natural next step is preconditioning the inner fast-weight step with spectral orthogonalization."
        ),
        "hypotheses": [],
    },
    "arxiv:2412.06464": {
        "equations": [],
        "code": [],
        "deconstruction_md": (
            "## 问题本质：用指数遗忘门补齐精准联想擦写的动力学拼图\n\n"
            "Mamba-2 的标量全局衰减 $\\alpha_t S_{t-1}$ 擅长快速清空一整段过期上下文，却无法单独针对某个特定键精确改写旧值；而经典 DeltaNet 的误差纠错项 $(v_t - S_{t-1} k_t) k_t^\\top$ 擅长定向擦写，却在面临突发话题切换时缺乏批量遗忘能力。**Gated DeltaNet** 将两种机制正交融合为统一矩阵状态更新律：\n\n"
            "$$\n"
            "S_t = S_{t-1} \\bigl( \\alpha_t (I - \\beta_t k_t k_t^\\top) \\bigr) + \\beta_t v_t k_t^\\top\n"
            "$$\n\n"
            "通过构造基于 WY 表示的分块硬件并行算法（Chunkwise Parallel Form），该非对称门控-纠错转移依然能在现代 GPU 张量核上以矩阵乘法高效并行训练。"
        ),
        "deconstruction_en_md": (
            "## First Principles: Unifying Scalar Decay and Targeted Associative Erasure\n\n"
            "Mamba-2's uniform decay $\\alpha_t S_{t-1}$ clears entire stale contexts rapidly but cannot surgically overwrite an individual key, whereas DeltaNet's Householder-like update $(v_t - S_{t-1} k_t) k_t^\\top$ performs targeted key-value edits yet struggles with abrupt topic shifts. **Gated DeltaNet** fuses both mechanisms orthogonally:\n\n"
            "$$\n"
            "S_t = S_{t-1} \\bigl( \\alpha_t (I - \\beta_t k_t k_t^\\top) \\bigr) + \\beta_t v_t k_t^\\top\n"
            "$$\n\n"
            "Using an extended WY representation for chunkwise parallelization, Gated DeltaNet preserves high Tensor Core utilization while strictly dominating both Mamba-2 and vanilla DeltaNet on needle-in-a-haystack associative recall."
        ),
        "critique_md": (
            "## 关键实证与架构边界\n\n"
            "- **联想召回与长文本双优**：在多查询联想召回（MQAR）、代码补全与长文档理解任务上全面超越同参数规模 Mamba-2 与纯 DeltaNet。\n"
            "- **固定阶数矩阵状态仍存信息论上限**：尽管擦写效率大幅提升，状态容量仍受限于 $d_k \\times d_v$ 线性外积空间；对于需要精确逐字拷贝超长密文的极端场景，仍需与稀疏滑动窗口注意力混合部署。"
        ),
        "critique_en_md": (
            "## Empirical Verdict & Capacity Boundaries\n\n"
            "- **Dominates Pure Decay & Pure Delta**: Consistently outperforms iso-parameter Mamba-2 and DeltaNet across associative recall, code, and long-context benchmarks.\n"
            "- **Fixed Matrix Rank Ceiling**: State capacity remains bounded by $O(d_k d_v)$; exact verbatim copying over very high-entropy spans still benefits from hybridizing with sparse sliding-window attention."
        ),
        "synthesis_md": (
            "## 谱系定位与研究启示\n\n"
            "Gated DeltaNet 标志着线性复杂度序列模型完成了「1960 年代 Widrow-Hoff 纠错律」与「现代选择性状态空间遗忘门」的工程合流，现已成为新一代混合线性架构（如 Qwen3-Next 等混合层设计）的标准循环记忆算子。"
        ),
        "synthesis_en_md": (
            "## Lineage Position & Research Takeaways\n\n"
            "Gated DeltaNet completes the synthesis of 1960s Widrow-Hoff associative error correction with modern hardware-aware state-space gating, establishing the default linear-memory block for modern hybrid architectures."
        ),
        "hypotheses": [],
    },
    "arxiv:2412.06769": {
        "equations": [],
        "code": [],
        "deconstruction_md": (
            "## 问题本质：自然语言词表并非思维推演的最优基底\n\n"
            "显式思维链（CoT）迫使模型每走一步都把高维隐表示投影回离散词表采样——大量算力消耗在语法连接词上，且一旦采样选错分支就难以并行保留多种假设。**Coconut（连续思维链）** 在潜推理模式下直接将最后一层隐状态 $h_t \\in \\mathbb{R}^d$ 绕过词表解码器，原封不动送回下一时刻输入嵌入：\n\n"
            "$$\n"
            "e_{t+1} = h_t \\quad (\\text{连续潜思考区间}), \\qquad p(y \\mid h_{t+k}) = \\mathrm{Softmax}(W_{\\text{vocab}} h_{t+k})\n"
            "$$\n\n"
            "由于 $h_t$ 未经离散塌缩，单个连续思想向量可同时编码多条候选搜索分支的叠加态，在图规划与逻辑回溯任务中涌现出类似广度优先搜索（BFS）的推理动力学。"
        ),
        "deconstruction_en_md": (
            "## First Principles: Escaping the Discrete Vocabulary Bottleneck\n\n"
            "Explicit Chain-of-Thought forces high-dimensional hidden states through discrete token sampling at every step, wasting FLOPs on syntactic glue and collapsing multi-path uncertainty prematurely. **Coconut** feeds the final hidden state $h_t \\in \\mathbb{R}^d$ directly back as the next input embedding during latent thought steps:\n\n"
            "$$\n"
            "e_{t+1} = h_t \\quad (\\text{latent mode}), \\qquad p(y \\mid h_{t+k}) = \\mathrm{Softmax}(W_{\\text{vocab}} h_{t+k})\n"
            "$$\n\n"
            "Preserving continuous superposition allows a compact chain of latent vectors to track multiple candidate branches simultaneously, inducing emergent BFS-like graph search."
        ),
        "critique_md": (
            "## 关键实证与训练难点\n\n"
            "- **规划任务显著省词元且提准**：在多跳图可达性（ProsQA）任务上，Coconut 以不到显式 CoT 三分之一的推理步数取得更高准确率。\n"
            "- **依赖分阶段课程替换**：直接从头训练连续潜状态极易退化；论文必须逐阶段把显式推理句子替换为连续向量并重置优化器状态，在大规模无标注预训练中尚难直接扩展。"
        ),
        "critique_en_md": (
            "## Empirical Verdict & Training Friction\n\n"
            "- **Superior Multi-Hop Planning Efficiency**: On ProsQA graph reachability, Coconut beats explicit CoT accuracy while using less than one-third the reasoning steps.\n"
            "- **Multi-Stage Curriculum Dependency**: Training requires progressively replacing explicit CoT spans with latent thoughts stage by stage, limiting zero-supervision scaling unless paired with outcome RL."
        ),
        "synthesis_md": (
            "## 谱系定位与研究启示\n\n"
            "Coconut 证明了测试期计算扩展不必等同于「吐出更多人类可读文字」。将其与循环深度共享层（Recurrent Depth）和纯结果奖励强化学习（RLVR）结合，是迈向高密度潜空间推理的核心路线。"
        ),
        "synthesis_en_md": (
            "## Lineage Position & Research Takeaways\n\n"
            "Coconut proves test-time compute scaling need not mean emitting verbose text tokens. Coupling continuous latent rollouts with recurrent-depth blocks and verifiable outcome RL defines a compelling path toward dense latent reasoning."
        ),
        "hypotheses": [],
    },
    "arxiv:2505.22954": {
        "equations": [],
        "code": [],
        "deconstruction_md": (
            "## 问题本质：放弃难以企及的形式化自证，转向经验主义开放进化\n\n"
            "经典哥德尔机要求智能体在修改自身源码前先完成「改写严格优于现状」的数学证明，在复杂随机系统中几乎无法落地。**达尔文哥德尔机（DGM）** 将「自我重写智能体代码库」与「达尔文谱系种群归档」结合：智能体直接阅读并编辑自身 Python 工具链、提示流与校验逻辑，并以真实软件工程基准通过率作为实证适应度：\n\n"
            "$$\n"
            "\\mathcal{A}_{t+1} = \\mathcal{A}_t \\cup \\bigl\\{ \\mathrm{Mutate}(a) \\;\\big|\\; a \\sim P_{\\text{archive}}(\\mathcal{A}_t),\\; \\text{Verify}(a') > \\tau \\bigr\\}\n"
            "$$\n\n"
            "最关键的机制在于**不实行贪心单点替换**，而是保留多样性历史分支谱系：某些短期得分略低但引入了新调试工具的子代，往往在数代之后孵化出跃迁式的最优智能体。"
        ),
        "deconstruction_en_md": (
            "## First Principles: Empirical Open-Ended Evolution Over Formal Self-Proof\n\n"
            "Classical Gödel Machines demand formal mathematical proof before self-modification—intractable in stochastic real-world environments. **Darwin Gödel Machine (DGM)** replaces formal proof with empirical coding benchmarks and an open-ended lineage archive where agents inspect and rewrite their own Python codebase:\n\n"
            "$$\n"
            "\\mathcal{A}_{t+1} = \\mathcal{A}_t \\cup \\bigl\\{ \\mathrm{Mutate}(a) \\;\\big|\\; a \\sim P_{\\text{archive}}(\\mathcal{A}_t),\\; \\text{Verify}(a') > \\tau \\bigr\\}\n"
            "$$\n\n"
            "Crucially, maintaining a branching evolutionary archive rather than greedy hill-climbing preserves stepping-stone mutations that unlock compounding capability jumps generations later."
        ),
        "critique_md": (
            "## 实证跃迁与安全边界\n\n"
            "- **真实代码工程能力翻倍**：在 SWE-bench（由 20.0% 跃升至 50.0%）与 Polyglot（由 14.2% 跃升至 30.7%）上实现了纯靠自改写驱动的跨代跃升。\n"
            "- **冻结权重与高昂评估成本**：当前自改进仅发生在智能体脚手架与工作流代码层，底层基座模型权重仍保持冻结；且每代基准回归测试消耗大量沙盒算力与防作弊审计成本。"
        ),
        "critique_en_md": (
            "## Empirical Gains & Safety Caveats\n\n"
            "- **Substantial Autonomous Gains**: Improves SWE-bench from 20.0% to 50.0% and Polyglot from 14.2% to 30.7% purely via self-authored scaffolding mutations.\n"
            "- **Frozen Base Weights & Sandbox Cost**: Self-modification currently operates on agentic Python code rather than base model weights, and requires strict sandboxed evaluation to prevent benchmark reward hacking."
        ),
        "synthesis_md": (
            "## 谱系定位与研究启示\n\n"
            "DGM 把开放式进化（Open-Endedness）正式带入可执行软件智能体循环。下一步前沿在于将外层代码自改写与内层参数级在线适应（快权重 / RLVR）闭合为统一双环系统。"
        ),
        "synthesis_en_md": (
            "## Lineage Position & Research Takeaways\n\n"
            "DGM brings quality-diversity open-endedness into executable self-modifying agents. Closing the loop between code-level self-rewriting and weight-level online adaptation marks the next frontier."
        ),
        "hypotheses": [],
    },
}

EXEMPLAR_NOTES: list[dict[str, Any]] = [
    {
        "canonical_key": "arxiv:2501.00663",
        "section_key": "first_principles",
        "anchor_quote": "利用惊奇度动量 S_t 与自适应遗忘门 α_t 在推理期将长程上下文写入 MLP 快权重",
        "title": "Titans vs TTT：内循环动量与遗忘门为何是关键分水岭",
        "content_md": (
            "对比 `TTT-MLP` 与 `Titans` 的快权重更新方程可以发现：\n\n"
            "1. **瞬时梯度 vs 惊奇度动量**：TTT 仅做单步 $-\\eta \\nabla \\ell$，容易被单个异常 token 扰动；Titans 引入动量状态 $S_t = \\eta_t S_{t-1} - \\theta_t \\nabla \\ell$，使连续相关的长事件形成持续记忆写入。\n"
            "2. **显式擦除机制**：容量有限的 MLP 记忆若无 $(1 - \\alpha_t)\\mathcal{M}_{t-1}$ 衰减门，超过数万词元后必然发生新旧记忆叠加干扰。\n\n"
            "**待深挖问题**：如果把内循环更新替换为类似 `Muon` 的正交化步，能否用更窄的 MLP 宽度支撑同等记忆容量？"
        ),
        "tags": ["快权重记忆", "Titans", "机制对比"],
        "is_pinned": True,
    },
    {
        "canonical_key": "arxiv:2502.16982",
        "section_key": "critique",
        "anchor_quote": "通过 MaxLogit 谱范数裁剪抑制大规模混合专家训练中的注意力对数爆炸",
        "title": "Muon 扩展至百亿参数时为何必须配齐权重衰减与 QK-Clip",
        "content_md": (
            "早期社区尝试在小模型跑 Muon 时往往忽略权重衰减，但在长周期大模型预训练中：\n\n"
            "- Newton-Schulz 正交化步 $\\mathrm{NS}_5(G_t)$ 具有恒定谱范数尺度，若不施加解耦权重衰减，参数矩阵范数会随步数缓慢单调膨胀，最终触发 $QK^\\top$ 注意力分数溢出。\n"
            "- **工程复现要点**：对内部二维隐藏投影层使用 Muon，但词嵌入层（Embedding）与输出头（LM Head）仍须保留 AdamW。"
        ),
        "tags": ["优化器几何", "Muon", "训练稳定性"],
        "is_pinned": True,
    },
    {
        "canonical_key": "arxiv:2501.12948",
        "section_key": "synthesis",
        "anchor_quote": "跳过人工监督微调与过程奖励模型，直接对基座模型施加规则可验证结果奖励",
        "title": "RLVR 与连续潜空间推理（Coconut）结合的可能性",
        "content_md": (
            "DeepSeek-R1 证明了只要最终答案可被低成本规则验证，模型就能自己演化出长推理轨迹；但显式自然语言思维链在简单算术与搜索分支上词元冗余极高。\n\n"
            "若将 `Coconut` 的连续隐状态循环嵌入 `GRPO` 采样：对同一问题采样 $G$ 条带噪声扰动的潜轨迹，仅对最终解码答案计算组内相对优势 $A_i$，或许能绕开 Coconut 繁琐的多阶段人工课程训练。"
        ),
        "tags": ["可验证强化学习", "潜空间推理", "研究灵感"],
        "is_pinned": False,
    },
    {
        "canonical_key": None,
        "section_key": "general",
        "anchor_quote": "",
        "title": "2025–2026 底层演进主线备忘：从「静态函数逼近」走向「双环在线适应」",
        "content_md": (
            "梳理近期五条研究脉络后，一条清晰的收敛主线正在浮现：\n\n"
            "- **内环（毫秒级，推理期）**：以 `TTT` / `Titans` / `Coconut` 为代表，突破冻结权重与离散词表限制，在测试期动态分配计算深度并写入快权重记忆。\n"
            "- **外环（小时至天级，自演化）**：以 `RLVR` / `Darwin Gödel Machine` 为代表，依靠确定性验证器与谱系归档摆脱人工标注天花板。\n"
            "- **稳定器**：以 `Muon` 谱正交约束与持续可塑性重置防止长程分布漂移下的有效秩坍缩。"
        ),
        "tags": ["全局综述", "周度复盘"],
        "is_pinned": True,
    },
]


def seed_lineage_data(session: Session, seed_path: Path | None = None) -> tuple[int, int]:
    """Idempotently load seed papers, sanitize bilingual fields across entire DB, link edges, and seed briefings."""
    target = seed_path or (settings.config_dir / "seed_lineage.yaml")
    with target.open("r", encoding="utf-8") as fh:
        payload = yaml.safe_load(fh)

    created_artifacts = 0
    for item in payload.get("seeds", []):
        key = item["canonical_key"]
        existing = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == key))
        p_score = float(item.get("paradigm_score", 92.0))
        r_score = float(item.get("rigor_score", 90.0))
        res_score = float(item.get("resonance_score", 92.0))
        total = round(p_score * 0.45 + r_score * 0.35 + res_score * 0.20, 1)

        pub_dt = _parse_dt(item.get("published_at"), item.get("arxiv_id"))
        moniker = infer_moniker(item["title"], item.get("short_moniker", ""))
        subtopic = infer_subtopic(
            item["title"], item.get("summary_text", ""), item["primary_pillar"], item.get("subtopic", "")
        )
        role = item.get("lineage_role", "foundational")
        title_zh = item.get("title_zh") or SEED_TITLE_ZH.get(key, "")

        tldr_zh, tldr_en, bi_highlights = build_bilingual_highlights(
            title=item["title"],
            summary_text=item.get("summary_text", ""),
            tldr_zh=item.get("tldr_zh", ""),
            tldr_en=item.get("summary_text", ""),
            primary_pillar=item["primary_pillar"],
            shackles=item.get("shackles", []),
            github_repo=item.get("github_repo") or None,
            explicit_zh=item.get("highlights"),
            explicit_en=item.get("highlights_en"),
        )

        if existing is None:
            en_mentions = [{"source": "arXiv", "url": item["primary_url"], "label": f"arXiv:{item.get('arxiv_id', '')}"}]
            if item.get("github_repo"):
                en_mentions.append(
                    {
                        "source": "GitHub",
                        "url": f"https://github.com/{item['github_repo']}",
                        "label": item["github_repo"],
                    }
                )
            artifact = TechArtifact(
                canonical_key=key,
                artifact_type="paper",
                title=item["title"],
                title_zh=title_zh,
                short_moniker=moniker,
                authors=item.get("authors", ""),
                primary_url=item["primary_url"],
                arxiv_id=item.get("arxiv_id"),
                github_repo=item.get("github_repo") or None,
                is_seed_lineage=True,
                primary_pillar=item["primary_pillar"],
                secondary_pillars_json=json.dumps(item.get("secondary_pillars", []), ensure_ascii=False),
                shackles_json=json.dumps(item.get("shackles", []), ensure_ascii=False),
                subtopic=subtopic,
                lineage_role=role,
                paradigm_score=p_score,
                rigor_score=r_score,
                resonance_score=res_score,
                total_score=total,
                tier="seed",
                is_filtered_out=False,
                summary_text=item.get("summary_text", ""),
                tldr_zh=tldr_zh,
                tldr_en=tldr_en,
                highlights_json=json.dumps(bi_highlights, ensure_ascii=False),
                en_mentions_json=json.dumps(en_mentions, ensure_ascii=False),
                zh_mentions_json=json.dumps([], ensure_ascii=False),
                published_at=pub_dt,
            )
            session.add(artifact)
            created_artifacts += 1
        else:
            existing.is_seed_lineage = True
            existing.title_zh = title_zh or existing.title_zh
            existing.short_moniker = moniker
            existing.subtopic = subtopic
            existing.lineage_role = role
            if pub_dt and existing.published_at is None:
                existing.published_at = pub_dt
            existing.tldr_zh = tldr_zh
            existing.tldr_en = tldr_en
            existing.highlights_json = json.dumps(bi_highlights, ensure_ascii=False)

    session.flush()

    # Remove obsolete v2 reverse-time edges if present
    session.execute(
        delete(LineageEdge).where(
            LineageEdge.from_key == "arxiv:2407.04620",
            LineageEdge.to_key == "arxiv:2306.13812",
        )
    )
    session.execute(
        delete(LineageEdge).where(
            LineageEdge.from_key == "arxiv:2501.00663",
            LineageEdge.to_key == "arxiv:2306.13812",
        )
    )

    created_edges = 0
    for edge in payload.get("edges", []):
        pair = (edge["from_key"], edge["to_key"])
        en_short_map, en_full_map = EDGE_EN_TRANSLATIONS.get(pair, ("", ""))
        short_zh = shorten_delta_label(
            edge.get("delta_summary", ""),
            edge["relation_type"],
            edge.get("mechanism_delta_short", ""),
        )
        short_en = shorten_delta_label_en(
            edge.get("delta_summary_en", en_full_map),
            edge["relation_type"],
            edge.get("mechanism_delta_short_en", en_short_map),
        )
        full_en = edge.get("delta_summary_en") or en_full_map or short_en

        exists = session.scalar(
            select(LineageEdge).where(
                LineageEdge.from_key == edge["from_key"],
                LineageEdge.to_key == edge["to_key"],
                LineageEdge.relation_type == edge["relation_type"],
            )
        )
        if exists is None:
            session.add(
                LineageEdge(
                    from_key=edge["from_key"],
                    to_key=edge["to_key"],
                    relation_type=edge["relation_type"],
                    mechanism_delta_short=short_zh,
                    mechanism_delta_short_en=short_en,
                    delta_summary=edge.get("delta_summary", ""),
                    delta_summary_en=full_en,
                )
            )
            created_edges += 1
        else:
            exists.mechanism_delta_short = short_zh
            exists.mechanism_delta_short_en = short_en
            if edge.get("delta_summary"):
                exists.delta_summary = edge["delta_summary"]
            exists.delta_summary_en = full_en

    session.flush()

    # Sanitize & backfill ALL papers in DB (cleaning any mixed-language radar entries & distilling headlines!)
    all_papers = session.scalars(select(TechArtifact)).all()
    for p in all_papers:
        if p.published_at is None and p.arxiv_id:
            p.published_at = infer_published_at(p.arxiv_id)
        if not p.short_moniker:
            p.short_moniker = infer_moniker(p.title)
        p.subtopic = infer_subtopic(p.title, p.summary_text, p.primary_pillar, p.subtopic)

        zh_head, en_head = synthesize_distilled_headlines(
            title=p.title,
            summary_text=p.summary_text,
            primary_pillar=p.primary_pillar,
            short_moniker=p.short_moniker,
            explicit_zh=SEED_TITLE_ZH.get(p.canonical_key, p.title_zh or ""),
            explicit_en=SEED_HEADLINE_EN.get(p.canonical_key, getattr(p, "headline_en", "") or ""),
        )
        p.title_zh = zh_head
        p.headline_en = en_head

        shackles = json.loads(p.shackles_json or "[]")
        clean_zh, clean_en, bi_hl = normalize_highlights_payload(
            p.highlights_json,
            title=p.title,
            summary_text=p.summary_text,
            tldr_zh=p.tldr_zh,
            tldr_en=p.tldr_en,
            primary_pillar=p.primary_pillar,
            shackles=shackles,
            github_repo=p.github_repo,
        )
        p.tldr_zh = clean_zh
        p.tldr_en = clean_en
        p.highlights_json = json.dumps(bi_hl, ensure_ascii=False)

    # Seed or upgrade bilingual exemplar Deep Reading Studio monographs
    for key, spec in EXEMPLAR_DEEP_READS.items():
        art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == key))
        if art is None:
            continue
        existing_rev = session.scalar(select(DeepReview).where(DeepReview.artifact_id == art.id))
        if existing_rev is None:
            session.add(
                DeepReview(
                    artifact_id=art.id,
                    extraction_mode="latex_eprint",
                    review_mode="curated_monograph",
                    deconstruction_md=spec["deconstruction_md"],
                    critique_md=spec["critique_md"],
                    synthesis_md=spec["synthesis_md"],
                    deconstruction_en_md=spec["deconstruction_en_md"],
                    critique_en_md=spec["critique_en_md"],
                    synthesis_en_md=spec["synthesis_en_md"],
                    hypotheses_json=json.dumps(spec["hypotheses"], ensure_ascii=False),
                    extracted_equations_json=json.dumps(spec["equations"], ensure_ascii=False),
                    extracted_code_json=json.dumps(spec["code"], ensure_ascii=False),
                )
            )
        elif existing_rev.review_mode == "curated_monograph":
            existing_rev.deconstruction_md = spec["deconstruction_md"]
            existing_rev.critique_md = spec["critique_md"]
            existing_rev.synthesis_md = spec["synthesis_md"]
            existing_rev.deconstruction_en_md = spec["deconstruction_en_md"]
            existing_rev.critique_en_md = spec["critique_en_md"]
            existing_rev.synthesis_en_md = spec["synthesis_en_md"]

        existing_hyps = {
            h.title: h
            for h in session.scalars(
                select(ResearchHypothesis).where(ResearchHypothesis.source_canonical_key == key)
            ).all()
        }
        for h in spec["hypotheses"]:
            if h["title"] not in existing_hyps:
                session.add(
                    ResearchHypothesis(
                        source_canonical_key=key,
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
            else:
                row = existing_hyps[h["title"]]
                row.title_en = h.get("title_en", row.title_en)
                row.core_claim_en = h.get("core_claim_en", row.core_claim_en)
                row.toy_experiment_design_en = h.get("toy_experiment_design_en", row.toy_experiment_design_en)
                row.falsification_criterion_en = h.get("falsification_criterion_en", row.falsification_criterion_en)

    note_count = session.scalar(select(func.count(ResearchNote.id))) or 0
    if note_count == 0:
        for n in EXEMPLAR_NOTES:
            session.add(
                ResearchNote(
                    canonical_key=n["canonical_key"],
                    section_key=n["section_key"],
                    anchor_quote=n["anchor_quote"],
                    title=n["title"],
                    content_md=n["content_md"],
                    tags_json=json.dumps(n["tags"], ensure_ascii=False),
                    is_pinned=bool(n["is_pinned"]),
                )
            )

    ensure_research_briefings(session)
    session.flush()
    return created_artifacts, created_edges
