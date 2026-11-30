from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

import yaml
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ai_deep_research.briefing import (
    build_default_highlights,
    ensure_research_briefings,
    infer_moniker,
    infer_published_at,
    infer_subtopic,
    shorten_delta_label,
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
                "latex": r"\ell(\mathcal{M}_{t-1}; x_t) = \left\| \mathcal{M}_{t-1}(k_t) - v_t \right\|_2^2, \quad \text{where } k_t = x_t W_K,\; v_t = x_t W_V",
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
                    "    # Project keys & values for associative test-time objective\n"
                    "    keys, values = proj_k(x_chunk), proj_v(x_chunk)\n"
                    "    def assoc_loss(params):\n"
                    "        pred_v = functional_call(memory_mlp, params, (keys,))\n"
                    "        return F.mse_loss(pred_v, values)\n\n"
                    "    grads = grad(assoc_loss)(memory_mlp.parameters_dict())\n"
                    "    # Surprise momentum S_t with input-dependent decay (1 - alpha_t)\n"
                    "    surprise = {k: eta_gate * prev_surprise[k] - theta_lr * g for k, g in grads.items()}\n"
                    "    next_params = {k: (1.0 - alpha_gate) * p + surprise[k] for k, p in memory_mlp.parameters_dict().items()}\n"
                    "    return next_params, surprise"
                ),
            }
        ],
        "deconstruction_md": (
            "## 问题本质：为什么注意力与线性状态空间各自只拼对了一半？\n\n"
            "人类认知系统从未试图用单一存储介质处理所有时间尺度的信息：短期工作记忆依赖高分辨率但容量有限的瞬时聚焦，而长期情景记忆则通过突触可塑性将高频或反常事件压缩进神经网络权重本身。"
            "反观现有序列模型，标准自注意力相当于**无限膨胀的工作记忆**（精确却受制于 $O(T^2)$ 计算与线性显存墙），而 Mamba2 / Gated DeltaNet 等线性循环模型则将全部历史强行压入固定维度的线性矩阵状态，一旦序列跨越百万词元便不可避免发生状态过载。\n\n"
            "Titans 的第一性原理切入点在于：**将长期记忆显式建模为一个在测试期通过梯度下降持续改写权重的深层多层感知机 $\\mathcal{M}_t$**，并为其补齐纯 TTT 所缺失的两项心理学动力学机制——**惊奇度持续动量（Past Surprise）**与**自适应主动遗忘（Adaptive Forgetting）**。\n\n"
            "## 核心数学机制推导\n\n"
            "给定当前输入 $x_t$，长期记忆模块希望在权重空间记住键值联想映射 $k_t \\mapsto v_t$。若某处输入与当前记忆预测高度一致，梯度 $\\nabla \\ell(\\mathcal{M}_{t-1}; x_t) \\approx 0$，无需浪费记忆容量；反之，剧烈的预测误差代表「高惊奇事件」，触发显著的参数写入：\n\n"
            "$$\n"
            "S_t = \\eta_t S_{t-1} - \\theta_t \\nabla_{\\mathcal{M}_{t-1}} \\left\\| \\mathcal{M}_{t-1}(k_t) - v_t \\right\\|_2^2, \\qquad \\mathcal{M}_t = (1 - \\alpha_t)\\mathcal{M}_{t-1} + S_t\n"
            "$$\n\n"
            "- **瞬时惊奇 vs. 持续惊奇动量**：门控系数 $\\eta_t \\in [0,1]$ 控制重大上下文转折在随后若干词元内的持续写入惯性，避免单步梯度噪声湮灭关键叙事线索。\n"
            "- **容量管理与权重衰减门**：当主题完全切换时，$\\alpha_t \\to 1$ 可平滑清空旧快权重，等效于线性注意力中门控衰减在非线性深层参数空间的高阶推广。\n"
            "- **分块张量化并行（Chunkwise Parallelization）**：通过将序列切分为大小 $b$ 的块，块内关于块首快照权重的梯度可合并为标准矩阵乘（MatMul），使深层 MLP 快权重训练依然跑满现代 GPU Tensor Cores。"
        ),
        "critique_md": (
            "## 关键消融证据与架构对比\n\n"
            "论文围绕「深层长期记忆如何与短期精确注意力耦合」严格对照了三种拓扑变体：\n\n"
            "| 耦合变体 | 结构组织方式 | 长程推理表现 | 工程代价与短板 |\n"
            "| :--- | :--- | :--- | :--- |\n"
            "| **MAC（Memory as Context）** | 先用当前查询从历史 $\\mathcal{M}_{t-1}$ 检索记忆向量，拼入局部滑窗注意力上下文 | 2M 超长检索与多跳推理最优 | 序列分块串行依赖稍强 |\n"
            "| **MAG（Memory as Gate）** | 滑动窗口注意力分支与神经长期记忆分支并行运行，输出端经非线性门控融合 | 语言建模与常识基准均衡 | 双路并行简洁，但超长跨块精确指代略逊于 MAC |\n"
            "| **MAL（Memory as Layer）** | 如传统混合架构般将神经记忆层与注意力层交替堆叠 | 吞吐最高，但表达上限受限 | 深层堆叠时早期记忆层信息易被瓶颈层冲刷 |\n\n"
            "## 审稿级边界审视与潜在盲区\n\n"
            "1. **深层记忆层数 $L_M$ 的吞吐拐点**：实验证实 $L_M=2 \\sim 4$ 层 MLP 记忆在困惑度上一致优于线性矩阵记忆（$L_M=1$），但每增加一层记忆网络，测试期每词元在线反向传播的状态显存与寄存器压力成倍上升，在并发多用户批处理推理下每个会话需独立维护一份快权重状态副本。\n"
            "2. **块大小 $b$ 的陈旧梯度近似偏差**：为换取矩阵乘并行，块内词元共享块起点权重计算梯度，若单块跨度过大，块末词元将错失对块首新引入实体定义的即时链式引用能力。"
        ),
        "synthesis_md": (
            "## 跨脉络融合视野\n\n"
            "Titans 实际上架起了 **架构演进（P1）** 与 **持续学习神经可塑性（P4）** 之间的直接桥梁：单条长达两百万词元的推理序列本质上就是一个非平稳的在线持续学习流。"
            "当快权重 $\\mathcal{M}_t$ 经历成千上万次动量梯度步后，若仅靠全局标量权重衰减 $(1-\\alpha_t)$，仍可能出现部分隐藏神经元饱和失活或有效秩退化。将其与神经元级选择性再生或谱正交更新耦合，是极具潜力的下一代演进方向。"
        ),
        "hypotheses": [
            {
                "title": "对 Titans 快权重动量施加单步 Newton-Schulz 正交化以抑制长程记忆秩坍缩",
                "bridged_pillars": ["P1_architecture_extensions", "P2_training_dynamics_and_rl"],
                "core_claim": "在超过 512K 词元的测试期连续写入中，惊奇度动量矩阵 S_t 容易由少数高频方向主导；对其施加轻量 3 步 Newton-Schulz 正交归一化可提升低频稀有键值的晚期召回率。",
                "toy_experiment_design": "在单张 24GB GPU 上训练 120M 参数 Titans-MAG 模型，在包含 200 组合成稀有键值对覆写的 128K 流式检索任务上对比原始欧氏动量与正交化动量（耗时约 5 小时）。",
                "falsification_criterion": "若在序列前 10% 写入但从未重复出现的长尾键值对召回准确率提升不足 2%，或块并行延迟增加超过 25%，则证伪该方案实用性。",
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
            "## 问题本质：为什么逐元素自适应优化器掩盖了矩阵层面的低秩失衡？\n\n"
            "深度神经网络中间线性层的梯度矩阵 $G_t \\in \\mathbb{R}^{A \\times B}$ 在真实训练中高度低秩——少数几个主导奇异向量承载了绝大部分梯度能量，而与稀有推理特征对应的尾部奇异方向梯度极微弱。"
            "AdamW 仅在逐坐标对角线上做方差归一化，无法解耦行列通道间的强相关性；而理想矩阵正交更新 $U V^\\top$（其中 $M_t = U \\Sigma V^\\top$）将所有非零奇异值统一映射为 $1$，使模型在全部正交特征子空间以均衡步幅推进。\n\n"
            "## 从小规模实验走向百亿预训练的两道关键修正\n\n"
            "原始 Muon 在十亿以下短跑基准表现惊艳，但直接放大至百亿参数长周期预训练时会出现后期梯度与注意力 Logits 失控。本文从更新动力学推导出两项决定性修正：\n\n"
            "$$\n"
            "W_t = (1 - \\eta \\lambda) W_{t-1} - \\eta \\cdot 0.2\\sqrt{\\max(A, B)}\\, \\mathrm{NewtonSchulz}_5(M_t)\n"
            "$$\n\n"
            "1. **解耦权重衰减不可或缺**：正交矩阵每步注入恒定谱范数增量，若缺乏显式 $(1 - \\eta \\lambda)$ 收缩项，权重谱范数将随步数单调上漂，最终令 QK 内积冲入 Softmax 饱和死区。\n"
            "2. **跨形状矩阵的元素级 RMS 对齐**：满秩正交矩阵 $O_t \\in \\mathbb{R}^{A \\times B}$ 的理论元素均方根为 $1/\\sqrt{\\max(A,B)}$。乘上 $\\sqrt{\\max(A,B)}$ 并对齐经验常数 $0.2$ 后，注意力投影、FFN 升维与 MoE 路由专家等任意长宽比矩阵均可直接复用同一套成熟 AdamW 学习率与权重衰减超参。"
        ),
        "critique_md": (
            "## 实验证据审计与工程边界\n\n"
            "- **Scaling 曲线平行前移**：在稠密语言模型与 16B/2.4B 激活参数的 Moonlight MoE 上，Muon 在高达 5.7T 词元长周期训练中保持了约 **1.8×–2.0× 的样本/算力效率优势**，且未观察到后期收敛天花板提前闭合。\n"
            "- **输入嵌入与输出词表头的例外边界**：词嵌入层与 LM Head 本质上是高稀疏查表操作而非稠密线性变换，对其强行做矩阵正交化会严重放大冷门生僻词噪声——因此嵌入与一维归一化参数仍须交由 AdamW 处理。\n"
            "- **分布式张量并行（TP）通信审视**：五步 `bf16` Newton-Schulz 本身计算量不足总 FLOPs 的 1%，但在极大规模跨节点张量切分下，正交化前需还原完整二维分片矩阵；论文提出的分布式 Muon 将通信压缩至微小的梯度聚合开销，但在超窄微批次（Micro-batch）流水线下仍需留意同步气泡。"
        ),
        "synthesis_md": (
            "## 延伸思考：矩阵几何约束与其他研究脉络的交汇\n\n"
            "Muon 证明了在权重更新增量上直接施加谱范数均衡约束，比维护高昂的二阶 Kronecker 状态（Shampoo/SOAP）更契合现代加速器算力充沛而显存带宽受限的物理现实。"
            "这一「无状态五次多项式正交化算子」同样可以迁移至持续学习中的特征去相关、以及测试期快权重记忆更新中。"
        ),
        "hypotheses": [
            {
                "title": "在非平稳持续微调流中以 Muon 正交更新延缓中间层有效特征秩坍缩",
                "bridged_pillars": ["P2_training_dynamics_and_rl", "P4_continual_and_meta_learning"],
                "core_claim": "Continual Backprop 指出持续学习退化源于有效特征秩坍缩；Muon 每步强制注入满谱更新天然对抗权重奇异值向一维坍缩，可在不重初始化神经元的情况下维持高可塑性。",
                "toy_experiment_design": "在 20 阶段顺序置换视觉/算法任务流上对比 AdamW、AdamW+Continual Backprop 与 Muon+WeightDecay 的每阶段稳定秩（Stable Rank）及新任务适应速度。",
                "falsification_criterion": "若第 20 阶段 Muon 组的激活稳定秩与新任务收敛损失未显著优于标准 AdamW+WeightDecay（差异 < 3%），则证伪该假说。",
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
                    "    # Sum verifiable outcome + format rewards per sampled trajectory\n"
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
            "## 问题本质：推理能力究竟需要被「教会」，还是被「激励」出来？\n\n"
            "在 DeepSeek-R1-Zero 之前，主流观点认为基座模型必须先经过海量人类编写或大模型合成的步骤级监督微调（SFT），再辅以步步打分的过程奖励模型（PRM）或蒙特卡洛树搜索（MCTS）才能习得深度推理。"
            "然而步骤级监督不仅定义了能力天花板，更把人类的思维定势强加给了高维模型。R1-Zero 做了一次极简主义实验：**完全跳过监督微调，直接对预训练基座施加纯结果可验证强化学习**。\n\n"
            "## 组内相对策略优化（GRPO）与自发涌现动力学\n\n"
            "针对每个数学或代码问题 $q$，从旧策略采样一组 $G$ 条完整轨迹 $\\{o_1, \\dots, o_G\\}$，用确定性编译器或规则判题器给出客观二值奖励 $r_i$，直接用组内标准化分数替代传统 PPO 中与策略同体量的价值网络（Critic）：\n\n"
            "$$\n"
            "A_i = \\frac{r_i - \\mathrm{mean}(\\{r_1, \\dots, r_G\\})}{\\mathrm{std}(\\{r_1, \\dots, r_G\\}) + \\delta}\n"
            "$$\n\n"
            "随着强化学习步数推进，平均响应长度呈自然线性增长——这并非源于任何显式的长度奖励，而是模型在优化结果正确率的压力下自发发现了「遇到可疑中间结果时停下验算、推翻重来（Aha Moment）」具有更高的组内相对优势。"
        ),
        "critique_md": (
            "## 关键负向实验结论与真实边界挑刺\n\n"
            "本报告最宝贵的部分之一是坦诚记录了多条行不通的主流设想：\n\n"
            "1. **为什么过程奖励模型（PRM）与 MCTS 未能跑通大规模通用推理？** 在细粒度自然语言推理步上，很难界定清晰的中间状态价值边界；一旦扩大强化学习规模，策略极易找到欺骗神经过程打分器的对抗模式（Reward Hacking），而在线重训 PRM 会陷入灾难性的训练不稳定循环。\n"
            "2. **纯 RL 对小参数基座的残酷分化**：在 32B 等中小型基座上从零跑纯 RL，远不如从超大模型 RL 涌现轨迹中直接蒸馏（SFT Distillation）——说明小模型受限于测试期搜索宽度与先验容量，难以在有限采样预算内独立跨越长链探索鸿沟。\n"
            "3. **后期熵坍缩与长度偏置隐患**：原版样本级平均损失加上组内标准差归一化，隐含对短错误样本惩罚更重、对冗长啰嗦链条容忍度偏高的偏差（这也是后续 DAPO 等工作重点修复的动力学缺陷）。"
        ),
        "synthesis_md": (
            "## 范式外推：可验证环境闭环作为突破人类数据墙的通用引擎\n\n"
            "只要某个领域具备**低成本、不可欺骗的客观验证器**（形式化定理证明器 Lean4、代码单元测试沙盒、物理/电路仿真器），可验证强化学习就能脱离人类演示语料实现自主攀升。"
            "下一步的核心挑战在于：如何将这套机制推广至验证信号延迟极长（数百步交互）或仅有模糊偏序信号的开放科学探索问题。"
        ),
        "hypotheses": [
            {
                "title": "结合隐空间循环深度（Recurrent Depth）与 GRPO 实现无词元膨胀的潜空间强化学习",
                "bridged_pillars": ["P2_training_dynamics_and_rl", "P1_architecture_extensions"],
                "core_claim": "将可验证奖励策略梯度同时作用于显式输出词元与共享循环块的自适应停止门控上，可在减少 50% 显式思维链词元长度的同时保持同等数学推理准确率。",
                "toy_experiment_design": "基于小型循环深度预训练检查点，在 GSM8K 与 MATH-500 子集上引入潜循环步数门控策略梯度与稀疏思考成本正则。",
                "falsification_criterion": "若在相同总推理 FLOPs 预算下，潜空间循环+简短显式验证混合策略的准确率低于纯显式词元 GRPO 基线超过 2%，则证伪该假设。",
            }
        ],
    },
}


def seed_lineage_data(session: Session, seed_path: Path | None = None) -> tuple[int, int]:
    """Idempotently load foundational & frontier papers, structured Highlights, lineage edges, briefings & exemplar deep reads."""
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
        highlights = item.get("highlights") or build_default_highlights(
            title=item["title"],
            summary_text=item.get("summary_text", ""),
            tldr_zh=item.get("tldr_zh", ""),
            primary_pillar=item["primary_pillar"],
            shackles=item.get("shackles", []),
            github_repo=item.get("github_repo") or None,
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
                tldr_zh=item.get("tldr_zh", ""),
                highlights_json=json.dumps(highlights, ensure_ascii=False),
                en_mentions_json=json.dumps(en_mentions, ensure_ascii=False),
                zh_mentions_json=json.dumps([], ensure_ascii=False),
                published_at=pub_dt,
            )
            session.add(artifact)
            created_artifacts += 1
        else:
            existing.is_seed_lineage = True
            existing.short_moniker = moniker
            existing.subtopic = subtopic
            existing.lineage_role = role
            if pub_dt and existing.published_at is None:
                existing.published_at = pub_dt
            if item.get("tldr_zh"):
                existing.tldr_zh = item["tldr_zh"]
            existing.highlights_json = json.dumps(highlights, ensure_ascii=False)

    session.flush()

    # Clean up legacy inverted temporal edge from v2 if present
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
        short_delta = shorten_delta_label(
            edge.get("delta_summary", ""),
            edge["relation_type"],
            edge.get("mechanism_delta_short", ""),
        )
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
                    mechanism_delta_short=short_delta,
                    delta_summary=edge.get("delta_summary", ""),
                )
            )
            created_edges += 1
        else:
            exists.mechanism_delta_short = short_delta
            if edge.get("delta_summary"):
                exists.delta_summary = edge["delta_summary"]

    session.flush()

    # Backfill inferred dates, monikers, subtopics & structured highlights for any non-seed papers in DB
    all_papers = session.scalars(select(TechArtifact)).all()
    for p in all_papers:
        if p.published_at is None and p.arxiv_id:
            p.published_at = infer_published_at(p.arxiv_id)
        if not p.short_moniker:
            p.short_moniker = infer_moniker(p.title)
        if not p.subtopic:
            p.subtopic = infer_subtopic(p.title, p.summary_text, p.primary_pillar)
        if not p.highlights_json or p.highlights_json == "{}":
            shackles = json.loads(p.shackles_json or "[]")
            p.highlights_json = json.dumps(
                build_default_highlights(
                    title=p.title,
                    summary_text=p.summary_text,
                    tldr_zh=p.tldr_zh,
                    primary_pillar=p.primary_pillar,
                    shackles=shackles,
                    github_repo=p.github_repo,
                ),
                ensure_ascii=False,
            )

    # Seed exemplar Deep Reading Studio manuscripts if not yet reviewed
    for key, spec in EXEMPLAR_DEEP_READS.items():
        art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == key))
        if art is None:
            continue
        has_rev = session.scalar(select(DeepReview.id).where(DeepReview.artifact_id == art.id))
        if has_rev is None:
            session.add(
                DeepReview(
                    artifact_id=art.id,
                    extraction_mode="latex_eprint",
                    review_mode="curated_monograph",
                    deconstruction_md=spec["deconstruction_md"],
                    critique_md=spec["critique_md"],
                    synthesis_md=spec["synthesis_md"],
                    hypotheses_json=json.dumps(spec["hypotheses"], ensure_ascii=False),
                    extracted_equations_json=json.dumps(spec["equations"], ensure_ascii=False),
                    extracted_code_json=json.dumps(spec["code"], ensure_ascii=False),
                )
            )
            existing_h = set(
                session.scalars(
                    select(ResearchHypothesis.title).where(ResearchHypothesis.source_canonical_key == key)
                ).all()
            )
            for h in spec["hypotheses"]:
                if h["title"] not in existing_h:
                    session.add(
                        ResearchHypothesis(
                            source_canonical_key=key,
                            title=h["title"],
                            bridged_pillars_json=json.dumps(h["bridged_pillars"], ensure_ascii=False),
                            core_claim=h["core_claim"],
                            toy_experiment_design=h["toy_experiment_design"],
                            falsification_criterion=h["falsification_criterion"],
                            status="proposed",
                        )
                    )

    # Ensure AI Research Briefings exist across global + 5 research streams
    ensure_research_briefings(session)
    session.flush()
    return created_artifacts, created_edges
