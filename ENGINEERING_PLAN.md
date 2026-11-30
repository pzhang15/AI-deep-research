# AI-Deep-Research v3.0 — 面向 AI 自动研究员的产品重构、族谱可视化与全栈工程规划

> **产品北极星（Product North Star）**
> 本项目不是一个展示管线打分、阈值截断与爬虫状态的「后台管理系统（Pipeline Admin Console）」，而是一款**为 AI 研究员（及自主研究智能体）打造的日常学术探索与精读产品（Autonomous Research Instrument）**。
>
> **核心哲学倒置（The Great Inversion）**：
> - **后台管线隐形化（Pipeline as Invisible Staff）**：打分、启发式权重与负向过滤（剔除纯推理部署与浅层套壳）仅作为**幕后入库准入闸门（Admission Gate）**；前台界面**零 `SNR` 分数排序、零 `≥85` 阈值标签、零 `Pass 1/2/3` 管线黑话**。
> - **前台陈列论文与思想本位（Paper & Idea First）**：所有信息严格按照**时间节律、科学问题/技术子脉络、谱系演进关系（`Δ Mechanism`）与证据成熟度**来组织，服务于研究员从「5 分钟掌握领域脉搏」→「30 秒筛选单篇重点」→「30 分钟沉浸式公式/源码细读」的自然认知流。

---

## 1. 现状诊断：为什么当前界面像「管线后台」而非「研究员产品」？

| 维度 | 当前实现病灶（v2 现状） | 重构目标（v3 研究员产品视角） |
| :--- | :--- | :--- |
| **首页主视觉与排序** | `SignalLandscape.tsx` 绘制 `Paradigm × Rigor` 内部打分散点图与 `Threshold 85` 标尺；`routes_radar.py` 默认按 `total_score DESC` 排序，列表首列突出 `94.2` 分。 | **废除前台分数与阈值**。顶部改为 **AI 领域动态综述（AI Field Briefing）**；信息流按**发表/发现时间、核心科学瓶颈（Shackles）与研究子脉络**组织。 |
| **族谱可视化（Lineage）** | `lineage/page.tsx` 用 `dagre` 做纯拓扑左到右排布，丢失真实发表时间轴，跨支柱连线交叉成网，边描述为机械模板句，难以看清主线来龙去脉。 | **时间 × 技术泳道地铁图（Chronological Metro-Swimlane）+ 单点溯源演化脊柱（Ego-Centric `Δ` Spine）**，一眼看清源头、分叉、合流与每一步的机制增量。 |
| **AI Summary、重点与细读** | 仅有一句 `tldr_zh`，点击即滑出塞满原始 LaTeX 公式与 `Pass 1/2/3` 长文的抽屉（`DossierSheet.tsx`），「快速筛重点」与「沉浸式细读」混杂在同一层级。 | **三级认知分层物理隔离**：① 宏观 **AI 领域综述** → ② 单篇 **重点速览板块（Highlights Card）** → ③ 独立全屏 **深度精读室（Deep Reading Studio）**。 |
| **导航与管线关系** | 一级侧边栏常驻 `管线监控 (/ops)`、`Agent Deconstructed`、`MCP Ready`，页面底部展示噪音拦截恢复列表，后台感极强。 | 一级导航纯粹聚焦研究视图（**简报与论文流 · 演化族谱 · 精读文库 · 假说笔记**）；管线派发与信源状态收敛至 **`⌘K` 全局指令面板**与左下角极简呼吸状态点。 |

---

## 2. 前后台关系重塑：三层解耦架构（Pipeline ↔ Semantic Store ↔ Editorial UI）

```mermaid
flowchart LR
    subgraph InvisibleBackend["幕后自治研究管线 (Invisible Pipeline Gate)"]
        Ingest["多源采集 (arXiv / GitHub / 双语社区)"] --> Gate["准入过滤闸门 (反套壳 / 反纯部署 / 相关性筛选)"]
        Gate --> Enrich["学术与代码信号补全 (S2 / OpenReview / Repo)"]
        Enrich --> Distill["多粒度知识提纯 (Vertex AI Gemini / Claude)"]
    end

    subgraph SemanticAssets["面向研究语义的数据资产层 (Information-Centric Store)"]
        B["1. 领域综述简报 (ResearchBriefing)"]
        H["2. 结构化论文重点 (PaperHighlights)"]
        G["3. 时间序机制族谱 (Temporal Lineage + Δ)"]
        D["4. 源码级细读手稿 (DeepReadingEssay)"]
    end

    subgraph ResearcherUI["前台研究员产品界面 (Paper-First Product)"]
        Feed["今日简报与论文筛选流 (Briefing & Triage)"]
        Atlas["双模态演化族谱 (Lineage Atlas)"]
        Studio["沉浸式深度精读室 (Deep Reading Studio)"]
        Lab["研究笔记与可证伪假说 (Research Notebook)"]
    end

    Distill --> B
    Distill --> H
    Distill --> G
    Distill --> D

    B --> Feed
    H --> Feed
    G --> Atlas
    H --> Atlas
    D --> Studio
    G --> Studio
    Studio --> Lab
```

### 2.1 后台管线的新职责边界
1. **准入与降噪完全内聚在入库层（`taxonomy.py` + `ingestors/radar.py`）**：
   - `paradigm_score`、`rigor_score`、`resonance_score` 仅保留在数据库内部用于后台自动队列调度（例如：决定夜间 Cloud Run Job 优先自动拉取哪几篇 `.tar.gz` 预生成细读报告）与垃圾拦截，**不再作为 API 默认排序键或前端展示字段**。
2. **「重点（Highlights）」与「细读（Deep Read）」在后端解耦生成**：
   - **轻量入库提纯（Every Kept Paper）**：每篇通过准入闸门的论文，在入库阶段由轻量模型（`gemini-2.5-flash` 或结构化规则回退）立即生成结构化的 **`PaperHighlights`**（痛点前提、核心机制增量 `Δ`、实证结论与边界、所属子课题标签、微型族谱定位），保证信息流中**每一篇论文都有高质量重点卡，无需等待 `.tex` 拆解**。
   - **重度源码精读（On-Demand / Auto-Curated Deep Read）**：针对重要论文或研究员主动点选的论文，解包 arXiv `.tar.gz` 与 GitHub 训练源码，生成结构化精读手稿（第一性原理、公式↔源码对照块、消融与审稿批判、延伸假说）。
3. **跨论文 AI 领域综述合成（Briefing Synthesizer）**：
   - 新增周期性/按需合成器：聚合指定时间窗口（如近 7 天 / 近 30 天）或特定支柱下的活跃论文，生成带 `[canonical_key]` 内联引用的领域动态简报（合流趋势、技术焦点转移、待解争鸣）。

---

## 3. 核心信息架构与三大核心板块设计

### 3.1 板块一：AI 研究简报与重点筛选流（Briefing & Paper Stream — `/`）

专为研究员每天打开产品的**前 5–10 分钟快速掌握全局与筛论文**而设计：

1. **顶部 · AI 领域综述板块（AI Research Briefing）**
   - 以社论导读（Editorial Synthesis）排版呈现，支持按研究领域（`全局脉搏` / `P1 架构与记忆` / `P2 训练与RL` / `P3 世界模型与Agent` / `P4 持续可塑性` / `P5 自演化`）与时间尺度切换：
     - **核心演进判断（Executive Thesis）**：用 2–3 句凝练概括近期论文群的共同突破方向。
     - **关键线索（Key Threads）**：分点叙述具体技术推进，句中内嵌可交互的论文引用胶囊（如 `[Titans · 2501]`、`[Gated DeltaNet · 2412]`），悬停即预览重点，点击定位至下方论文卡。
     - **开放张力（Open Questions）**：指出当前多篇工作尚未解决的矛盾或实验盲区。

2. **主体 · 语义化论文筛选流与「重点板块（Highlights Inspector）」**
   - **纯信息维度的组织与排列（绝无阈值截断）**：
     - **按时间脉络（Timeline）**：`今日新增` → `本周发表` → `本月重要进展` → `历史奠基文献`。
     - **按科学问题聚类（By Bottleneck / Topic）**：例如按四大根本瓶颈（`打破静态权重`、`打破固定计算深度`、`突破人类数据墙`、`修复可塑性丧失`）或细分课题分组浏览。
     - **信息特征过滤胶囊**：`附开源代码` · `已有精读手稿` · `OpenReview 高争议/热议` · `跨领域桥接工作`。
   - **双栏联动重点速览（Master–Highlights Split）**：
     - **左栏（纯粹的论文目录流）**：每张条目仅陈列**发表时间 · 论文标题 · 机构/作者简写 · 子课题标签 · 一句话核心命题 · 谱系前驱微标（如 `← Mamba2, TTT`）**。干净利落，支持 `J / K` 键高速扫读。
     - **右栏黏性面板（Paper Highlights 重点板块 — 30 秒决策卡）**：选中任意论文时，右侧平滑呈现专门的**重点速览卡**（绝不堆砌长篇 Markdown 和未解释的公式墙）：
       1. **AI 核心摘要（Executive Summary）**：3 句话讲透“做了什么、为什么重要”。
       2. **三段式重点拆解**：
          - **针对瓶颈（Problem）**：指明前代方法失效的具体场景。
          - **机制增量（Mechanism `Δ`）**：相比直接前驱论文，最核心的一处算法/架构改动。
          - **实证表现与边界（Empirical & Limits）**：核心增益指标、算力开销或适用前提。
       3. **微型族谱切片（Local Lineage Strip）**：展示 `上游前驱 ──▶ 本文 ──▶ 下游衍生`，一键跳转族谱全图。
       4. **明确分流动作**：`阅读全文细读手稿 →`（进入独立精读室） | `在族谱中溯源` | `收藏至阅读单`。

---

### 3.2 板块二：双模态演化族谱可视化（Lineage Atlas — `/lineage`）

为了真正回答**「一条技术路线是怎么长出来的？每次演化改了什么？不同领域在哪里合流？」**，彻底推翻现有的无序 `dagre` 拓扑图，构建一套**兼具宏观历史秩序与微观机制对比的双模态族谱可视化系统**：

```mermaid
flowchart LR
    subgraph Y2022_2023["2022 – 2023 · 奠基原点"]
        Mamba["Mamba (2312) · 选择性状态空间"]
        CBP["Loss of Plasticity (2306) · 持续反向传播"]
    end

    subgraph Y2024["2024 · 机制分化与合流"]
        TTT["TTT (2407) · 测试期梯度更新隐状态"]
        GDN["Gated DeltaNet (2412) · 门控衰减 + Delta 覆写"]
        Coconut["Coconut (2412) · 连续隐空间推理"]
    end

    subgraph Y2025_2026["2025 – 2026 · 范式融合前沿"]
        Titans["Titans (2501) · 惊奇度动量深层神经记忆"]
        RecDepth["Recurrent Depth (2502) · 循环深度测试期扩展"]
    end

    Mamba -- "引入测试期自监督梯度" --> TTT
    Mamba -- "+ Delta Rule 精准键值覆写" --> GDN
    TTT -- "+ 惊奇度动量与自适应遗忘" --> Titans
    GDN -- "短期注意力与长期记忆协同" --> Titans
    CBP -. "跨脉迁移: 测试期权重可塑性控制" .-> Titans
    Coconut -- "解耦词表与循环计算步数" --> RecDepth
```

#### 核心可视化设计细节
1. **视图模式 A · 时间 × 研究泳道地铁图（Chronological Metro-Swimlane Canvas）**
   - **严格时间横轴（X-Axis = Publication Time Strata）**：按年份/季度划定垂直时间网格线（`≤2022 奠基` | `2023` | `2024 H1` | `2024 H2` | `2025 H1` | `2025 H2` | `2026`）。所有论文严格落在其真实发表时间列中，因果流向永远从左至右，一目了然。
   - **技术脉络泳道纵轴（Y-Axis = Research Streams）**：将五大支柱（及子课题轨道）映射为清晰的水平泳道带：
     - **泳道内实线轨道（Intra-Stream Metro Line）**：代表同一技术主线内的线性演进（`extends`）或双线收束统一（`unifies`），最大程度消除斜线交叉。
     - **跨泳道拱桥（Cross-Stream Arcs）**：跨支柱的机制迁移（`transfers_to`）以柔和的贝塞尔曲线跨越泳道，默认半透明，开启「高亮跨界合流」或选中节点时鲜明浮现。
     - **证伪/挑战分叉（Challenge Forks）**：对前人结论提出反例或替代假说的连线（`challenges`）采用专属虚线与分叉锚点标示。
   - **语义化缩放（Semantic Zoom）**：
     - 宏观概览缩放级：节点显示精炼代号胶囊（如 `Titans · '25`、`Muon · '25`），保持地铁图般的清爽呼吸感。
     - 聚焦放大级：自动浮现完整短标题、机构与核心机制关键词标签。

2. **视图模式 B · 单点溯源与 `Δ` 演化脊柱（Ego-Centric Ancestry & Delta Spine）**
   - **交互触发**：在地铁图上点击任意节点（或从任意论文页点击「溯源族谱」）。
   - **视觉聚焦（Path Spotlight）**：通过图遍历（Upstream BFS + Downstream BFS）精确提取该论文的**完整祖先链与子孙链**；画布上所有非相关支线瞬间退隐至 `12%` 不透明度，仅点亮这条因果主干。
   - **右侧/底部联动 · 机制演进时间阶梯（Mechanism Delta Spine）**：
     - 将点亮的因果路径拉直为一条可顺畅阅读的**纵向演进时间传记**：
     - `奠基前驱 A` ──▶ **`[Δ 演化增量：具体改了哪项假设/公式]`** ──▶ `中间前驱 B` ──▶ **`[Δ 演化增量]`** ──▶ **`★ 当前聚焦论文`** ──▶ `后续衍生工作 C`。
     - 让研究员在 1 分钟内彻底读懂一整条学术脉络的前世今生，并支持在任意两篇相邻论文间展开**「双篇机制对比（Pairwise Diff）」**。

---

### 3.3 板块三：沉浸式深度精读室（Deep Reading Studio — `/papers/[...key]`）

将「细读（Deep Read）」从拥挤的抽屉与管线 Tab 中彻底解放出来，打造一个**无打扰、期刊级排版的深度精读空间**：

1. **三栏学术阅读布局（Three-Column Sanctuary Layout）**
   - **左栏（220px · 阅读大纲与脉络锚点）**：
     - 浮动章节目录（随滚动高亮当前精读位置）。
     - 紧凑的「前置必读 / 后续延伸」论文快速跳转列表，方便对照阅读。
   - **中栏（最大宽度 `720px` · 黄金阅读行宽主手稿）**：
     - **顶部导言区**：论文标题、作者与实验室、发表年月、开源仓库直达，以及折叠可收起的「重点速览回顾（Highlights Recap）」。
     - **连贯的四幕式精读叙事（取代生硬的 `Pass 1 / Pass 2 / Pass 3` Tab 切割）**：
       - **§1 第一性原理与问题重构（First-Principles Framing）**：剥离论文包装修辞，直指数学本质与归纳偏置设计。
       - **§2 核心方程与源码对位核验（Math ↔ Code Grounding）**：将 `.tex` 源码解析出的核心公式与对应的训练源码片段（如 PyTorch 更新律）组合成**结构化对照模块（Equation & Implementation Card）**——上方渲染高精度 KaTeX 方程与符号物理意义注解，下方折叠/并排对应代码实现与源文件行号链接。
       - **§3 实验证据链、消融盲区与同行审稿挑刺（Empirical Audit & Critique）**：结构化呈现关键消融对比表、OpenReview 真实审稿争议、硬件并行/长序列扩展瓶颈与潜在失效条件。
       - **§4 跨脉络推演与可证伪问题（Synthesis & Open Hypotheses）**：探讨该机制向其他领域迁移的可能性与最小验证实验设计。
   - **右栏（260px · 可收起的研究批注与灵感夹 Margin Studio）**：
     - 研究员针对当前论文记录个人阅读心得、标记疑问，或将 §4 中的某条假说一键采纳至个人的「研究笔记本 / 假说库（`/notebook`）」。

---

## 4. 现代且优雅的视觉与交互语言（UX & Visual Design System）

### 4.1 视觉美学准则：*Editorial Monograph × Precision Instrument*
遵循 **「少即是多（Less, but better）」** 与功能驱动美学，杜绝一切陈腐的 AI SaaS 仪表盘套路（严禁暗黑紫渐变、严禁彩色发光边框、严禁塞满无意义图标的 Bento 卡片、严禁数字仪表盘堆砌）：

- **色彩语义（Warm Archival Paper & Mineral Ink — HSL 精细调校）**：
  - **阅读画布底色（Canvas）**：`hsl(43, 30%, 97%)`（`#FAF8F3`，温润不刺眼的典藏纸张白，适合长时间精读）。
  - **次级结构表面（Subtle Surface）**：`hsl(41, 22%, 94%)`（`#F3EFE6`，用于导航底栏、泳道背景交替带与引用块）。
  - **浮层卡片表面（Elevated Card）**：`#FFFFFF` 配合极细微的暖灰描边 `hsl(40, 16%, 88%)` 与柔和环境层叠阴影 `0 1px 3px rgba(20, 20, 18, 0.03), 0 6px 20px rgba(20, 20, 18, 0.025)`。
  - **主次墨色（Ink Hierarchy）**：主标题浓墨 `#161615`、正文炭黑 `#2B2A27`、次级元信息暖灰 `#6B6961`、辅助刻度浅灰 `#9A978E`。
  - **五大研究脉络矿物色标（Muted Mineral Accents — 仅用于族谱轨道与微型脉络圆点）**：
    - `P1 架构与记忆`：青黛蓝 `hsl(215, 38%, 42%)`
    - `P2 训练与RL动力学`：松烟绿 `hsl(162, 34%, 35%)`
    - `P3 世界模型与Agent`：琥珀赭 `hsl(28, 52%, 44%)`
    - `P4 持续学习与可塑性`：岩梅灰紫 `hsl(265, 22%, 46%)`
    - `P5 自演化与开放探索`：赤陶红 `hsl(14, 54%, 47%)`

- **排版层级（Editorial Typography）**：
  - **衬线标题（`Source Serif 4` + `Noto Serif SC`）**：用于简报导语、论文主标题与精读章节标题，字重 `500–600`，紧致字距 `-0.015em`，赋予顶级学术期刊般的沉稳质感。
  - **无衬线正文与界面（`Inter` + `Noto Sans SC`）**：用于重点拆解、筛选胶囊与交互控件，清晰克制。
  - **等宽技术标识（`JetBrains Mono`）**：用于发表年月（`'25 Jan`）、`arXiv` 编号、张量维度与代码片段，启用 `tabular-nums`。

### 4.2 交互语言与微体验
1. **`⌘K` 全局研究指令中心（Command Bar）**：
   - 随时随地唤出：全文检索论文/作者/机制概念、输入任意 `arXiv ID / URL` 静默派发后台深潜阅读、快速切换族谱焦点、或手动触发信源同步。
2. **全键盘流式研究流（Keyboard-First Triage）**：
   - `J` / `K` 在论文流中上下游走 → 右侧重点板块零延迟实时响应；`Enter` 推入全屏深度精读室；`L` 键直接以当前论文为中心打开族谱溯源视图；`Esc` 优雅返回原阅读位置。
3. **静默自治状态反馈（Ambient Agent Presence）**：
   - 彻底移除一级菜单中的 `/ops` 页面。侧边栏底部仅保留一枚极简状态胶囊（正常态安静隐入背景；当后台正在解包 `.tex` 或同步信源时，显示柔和脉动进度并在完成后弹出非打断式「精读手稿已就绪，点击阅读」轻提示）。

---

## 5. 全栈重构工程实施蓝图（Engineering Execution Plan）

### Phase 1：数据模型与后端语义 API 重构（Backend & Schema Evolution）
- **保留纯 GCP 单云底座**：继续沿用 SQLite（本地零配置）/ Cloud SQL `pgvector`（生产）+ GCS + Vertex AI 多模型推理与本地确定性结构化回退模式。
- **扩展数据库模型（`src/ai_deep_research/models.py`）**：
  1. `TechArtifact` 新增结构化重点字段（支持轻量入库即生成）：
     - `subtopic: str`（细分技术主题，如 `"Test-Time Memory"`、`"Matrix Optimizers"`）
     - `lineage_role: str`（谱系角色：`foundational` | `extends` | `unifies` | `challenges` | `bridges`）
     - `highlights_json: str`（结构化重点 JSON：`executive_summary`, `bottleneck`, `mechanism_delta`, `empirical_verdict`, `limitations`）
     - 补全并标准化所有种子与采集论文的 `published_at`（支持从 `arxiv_id` 如 `2501.00663` 自动推断精确到年月的发表时间，确保族谱时间轴 100% 准确）。
  2. `LineageEdge` 增强机制跃迁语义：
     - 新增 `mechanism_delta_short: str`（20 字以内的地铁图边徽章短标签，如 `"+ Surprise 梯度动量记忆"`）与详版 `delta_summary`。
  3. 新增 `ResearchBriefing` 表：
     - 存储按时间窗口与支柱维度生成的 **AI 领域综述简报**（`scope`, `period_label`, `headline`, `synthesis_md`, `threads_json`, `cited_keys_json`, `generated_at`）。
- **重构 API 契约（`src/ai_deep_research/api/`）**：
  - 新增 `GET /api/briefing` & `POST /api/briefing/refresh`：返回带结构化论文引用的领域 AI Summary。
  - 新增语义化论文流接口 `GET /api/papers`（取代按分数排布的 `/api/radar` 主视图用法）：支持 `sort_by=published_at | discovered_at`、`group_by=time | shackle | subtopic`、以及完整返回 `highlights` 与上下游微型族谱摘要（`predecessors_brief`, `successors_brief`）。
  - 升级 `GET /api/lineage/atlas`：返回带精确时间分桶坐标（`time_bucket`, `year_quarter`）、泳道归属（`stream_id`, `subtrack`）、以及指定焦点论文 `focus_key` 时的上下游可达集合（`ancestors`, `descendants`, `spine_steps`）。

### Phase 2：种子族谱与提纯管线升级（Seed & Extractor Enrichment）
- 升级 `config/seed_lineage.yaml` 与 `seed.py`：为全部奠基与前沿种子论文补齐真实发表日期、细分主题（`subtopic`）、高质量三段式重点（`highlights`），并将全部演化边的描述升级为精准的**机制增量（`mechanism_delta`）**，同时在初始化时生成首份高质量默认 `ResearchBriefing`（零外部 API Key 亦可开箱体验完整产品形态）。
- 升级 `ingestors/radar.py`、`lineage.py` 与 `reviewer.py`：
  - 入库阶段自动生成结构化 `highlights_json` 与精确 `published_at`。
  - 细读生成（`reviewer.py`）输出语义化章节与结构化 `math_code_pairs`（公式与源码片段的关联映射），彻底移除标题中的 `Pass 1 / Pass 2 / Pass 3` 管线字样。

### Phase 3：前端信息架构与全界面重塑（Frontend UX Redesign — `web/`）
- **全局壳层与指令系统（`AppShell.tsx` + `CommandPalette.tsx`）**：
  - 极简四项研究导航：**探索与简报（Briefing）** · **演化族谱（Lineage Atlas）** · **精读文库（Deep Reads）** · **研究假说（Notebook）**。
  - 实现 `⌘K` 全局研究指令面板 + 左下角静默后台状态浮层（替代独立 `/ops` 主导航页）。
- **全新探索主页（`web/src/app/page.tsx`）**：
  - 顶部 `AIBriefingHero` 组件（可切换脉络、带可悬停预览的论文引用胶囊）。
  - 下方 `PaperStream` + 右侧黏性 `PaperHighlightsPanel`（重点速览板块，完全无分数、无散点图、支持时间/瓶颈聚类切换与 `J/K` 快捷键浏览）。
- **全新双模态演化族谱页（`web/src/app/lineage/page.tsx` + `LineageAtlas.tsx`）**：
  - 自研高精度定制时间×泳道地铁图画布（SVG + 平滑缩放拖拽与精确时间列布局，彻底告别 `dagre` 乱序框线）+ 右侧联动 **`EvolutionSpine`（单点溯源与 `Δ` 演化脊柱面板）**。
- **全新沉浸式深度精读室（`web/src/app/papers/[...key]/page.tsx` 兼容 `/artifact/[...key]` 路由）**：
  - 三栏期刊级阅读室：左侧章节大纲与上下游脉络锚点 + 中间四幕式连贯精读手稿（含公式↔代码对照模块）+ 右侧研究笔记与假说采纳栏。

### Phase 4：全链路验证与细节打磨（Verification & Polish）
- 编写并更新后端自动化测试套件（`tests/`），覆盖新增的 `briefing`、语义化 `papers` 列表、`highlights` 结构与 `lineage/atlas` 溯源路径算法。
- 构建并运行 Next.js 生产级类型与编译校验（`npm run build`），启动本地全栈服务验证从「阅读领域 AI 综述 → 筛选论文重点 → 族谱溯源看 `Δ` → 进入深度精读室」的完整闭环体验。
