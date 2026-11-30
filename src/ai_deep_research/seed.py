from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

import yaml
from sqlalchemy import delete, select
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
)
from ai_deep_research.config import settings
from ai_deep_research.models import DeepReview, LineageEdge, ResearchHypothesis, TechArtifact


def _parse_dt(val: str | None, arxiv_id: str | None) -> datetime | None:
    if val:
        try:
            return datetime.fromisoformat(str(val).replace("Z", "+00:00"))
        except Exception:
            pass
    return infer_published_at(arxiv_id)


SEED_TITLE_ZH: dict[str, str] = {
    "arxiv:2407.04620": "测试期学习：具备高表达力神经网络隐状态的循环架构",
    "arxiv:2501.00663": "Titans：在测试期学习长期神经记忆",
    "arxiv:2412.06464": "门控增量网络：用 Delta 规则改进 Mamba2",
    "arxiv:2312.00752": "Mamba：基于选择性状态空间的线性时间序列建模",
    "arxiv:2412.06769": "Coconut：训练大语言模型在连续潜空间中推理",
    "arxiv:2502.05171": "基于循环深度的潜空间推理测试期计算扩展",
    "arxiv:2412.09871": "字节潜空间 Transformer：动态熵分块优于静态词元",
    "arxiv:2502.11089": "原生稀疏注意力：硬件对齐且端到端可训练的稀疏注意力",
    "arxiv:2201.02177": "顿悟现象：小规模算法数据集上超越过拟合的延迟泛化",
    "arxiv:2502.16982": "Muon 优化器在大规模语言模型预训练中的可扩展性",
    "arxiv:2409.11321": "SOAP：在 Shampoo 旋转特征基上运行稳定 Adam",
    "arxiv:2203.03466": "张量程序 V：基于最大更新参数化的大网络零样本超参迁移",
    "arxiv:2501.12948": "DeepSeek-R1：通过纯强化学习激发语言模型推理能力",
    "arxiv:2503.14476": "DAPO：面向大规模推理模型的开源强化学习系统与熵控制",
    "arxiv:2301.04104": "DreamerV3：通过通用潜空间世界模型掌握异构领域",
    "arxiv:2301.08243": "I-JEPA：基于联合嵌入预测架构的抽象表征自监督学习",
    "arxiv:2402.15391": "Genie：从无标注互联网视频学习生成式可交互环境",
    "arxiv:2306.13812": "深度持续学习中的可塑性丧失与持续反向传播修复",
    "arxiv:2210.14215": "基于算法蒸馏的上下文内强化学习",
    "arxiv:2209.11208": "VeLO：通过大规模元演化训练通用可学习优化器",
    "arxiv:2505.22954": "达尔文哥德尔机：自修改智能体的开放式演化",
    "arxiv:2408.06292": "AI Scientist：迈向全流程自动化的开放科学发现",
    "arxiv:2312.02096": "FunSearch：利用大模型程序进化搜索实现新数学发现",
    "arxiv:1911.01547": "论智能的度量：技能获取效率与抽象推理语料库",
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
}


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

    # Sanitize & backfill ALL papers in DB (cleaning any mixed-language radar entries in existing DBs!)
    all_papers = session.scalars(select(TechArtifact)).all()
    for p in all_papers:
        if p.published_at is None and p.arxiv_id:
            p.published_at = infer_published_at(p.arxiv_id)
        if not p.short_moniker:
            p.short_moniker = infer_moniker(p.title)
        p.subtopic = infer_subtopic(p.title, p.summary_text, p.primary_pillar, p.subtopic)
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

    ensure_research_briefings(session)
    session.flush()
    return created_artifacts, created_edges
