# AI-Deep-Research — 基于纯 GCP (Vertex AI) 的 ASI 底层技术情报与范式推演工程计划

> **单云架构与北极星目标（All-in-GCP & ASI North Star）**：
> - **100% 纯 GCP 单云架构**：所有计算编排（Cloud Run Jobs / Cloud Run）、向量谱系数据库（Cloud SQL `pgvector`）、源码归档与跨端同步（GCS），以及异构多家族前沿模型推理（原生 Gemini + Vertex AI Model Garden 托管的 Claude / DeepSeek MaaS）全部收敛在同一 GCP 项目、同一套 IAM/ADC 认证之下。
> - **研究边界**：主动屏蔽纯推理部署工程（Serving / 量化部署）与表层套壳应用，聚焦 **Transformer 架构拓展、训练与优化动力学、端到端 Agent 训练、持续学习/元学习（Continual & Meta-Learning）、以及递归自我改进（RSI）与未来范式转移**。

## 1. 纯 GCP 单云全栈拓扑
- **身份与安全**：GCP IAM + Workload Identity / ADC + Secret Manager（零静态第三方模型 Key）
- **多模型推理中枢**：
  - 粗筛 / 摘要：Vertex AI `gemini-2.5-flash`
  - Pass 1 拆解官：Vertex AI `gemini-2.5-pro`（1M 长上下文 + Explicit Context Caching）
  - Pass 2 & 3 毒舌审稿与 ASI 跨支柱推演：Vertex AI Model Garden `claude-sonnet-4` / `claude-opus-4` 或 `deepseek-r1-maas`
  - 本地零凭证回退：`structural_dossier` 确定性源码结构化审阅模式
- **调度与运行**：Cloud Scheduler + Cloud Run Jobs（每日雷达与深潜）+ Cloud Run（Observatory Web + FastAPI）
- **谱系与向量库**：SQLite（本地开发）/ Cloud SQL for PostgreSQL + `pgvector`（生产）
- **归档与桌面同步**：GCS `gs://.../eprints/` 与 `gs://.../vault/` + `gcloud storage rsync`

## 2. ASI 五大核心追踪支柱
1. **P1 · Transformer 架构理解、拓展与表达力边界**：`TTT`, `Titans`, `Gated DeltaNet`, `Looped Transformer`, `Coconut`, `BLT`, `NSA`, `SAE`, `Grokking`
2. **P2 · 训练动力学、Scaling 理论与强化学习**：`Muon`, `SOAP`, `Shampoo`, `μP`, `RLVR` 探索与熵坍缩抑制, `Self-Play`
3. **P3 · 端到端 Agent 训练、世界模型与长程演化**：端到端多步 Agent RL, Long-Horizon Credit Assignment, 可微记忆与睡眠固化, `JEPA` / Latent World Models
4. **P4 · 持续学习、元学习与神经可塑性**：`Loss of Plasticity`, `Continual Backprop`, In-Context RL (`RL²`, `Algorithm Distillation`), Learned Optimizers
5. **P5 · 递归自我改进 (RSI)、开放式演化与范式转移**：`AI Scientist`, `AlphaEvolve`, `FunSearch`, `Darwin Gödel Machine`, `Open-Endedness`, `ARC-AGI`
