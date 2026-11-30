# AI-Deep-Research v4.0 — 研究员工作台（Research Workbench）交互重构、周度态势可视化、双语纯净架构与多源情报扩展工程计划

> **v3 复盘与 v4 重构目标**
> 上一版虽然去除了管线打分，但形态上仍像静态阅读网页而非高密度、强交互的 **Research Workbench（研究工作台）**，且暴露出五个具体工程缺陷：
> 1. **右侧面板死锁不可折叠**：文献流、族谱页、精读页右侧栏永久占据 33%–42% 宽度，无法收起释放主画布空间。
> 2. **族谱画布交互薄弱且存在最大化 Bug**：`MetroLineageCanvas.tsx` 中的最大化图标（`Maximize2`）错误绑定成了 `setZoom(1)` 而非真正全屏最大化；缺乏拖拽平移（Grab-to-Pan）、光标中心滚轮缩放、小地图、时间滑块回放与双篇机制对比（Diff）。
> 3. **缺少独立主界面「周度研究方向变化 Dashboard」**：缺乏用于直观监督每周/每月各个细分研究方向升温、降温与跨脉络合流的高阶数据可视化主视图。
> 4. **前后端双重导致的中英混杂（Chinglish）与缺少设置中心**：前端组件硬编码了大量 `重点导读 · Key Summary` 双语拼接标题及裸英文状态词（`proposed`）；后端在无翻译时将英文摘要首尾句直接拼进中文模板（如 `Briefing/Highlights` 中半句英文半句中文），且左下角缺少独立的语言切换器与 `Settings` 页面。
> 5. **后端信源过于单一**：目前实际仅靠窄查询的 arXiv + 当日 12 条 HF + 泛 HN + 单一科学空间 RSS，大量首发于前沿实验室官方博客（Anthropic / OpenAI / DeepMind / Sakana）、顶会 OpenReview、前向引用图谱（Semantic Scholar Forward Citations）与新兴开源研究仓库的一手信号被漏掉。

---

## 1. 全新工作台导航与布局拓扑（Workbench Shell Architecture）

采用经典的桌面级专业研究工具壳层（类 Linear / Figma / Obsidian Workbench）：**左侧可折叠主导航（底部锚定语言切换与独立设置页） + 中央自适应全宽主画布 + 右侧统一可折叠检视抽屉（Collapsible Inspector Rail）**。

```mermaid
flowchart LR
    subgraph LeftRail["左侧工作台导航栏 (Left Rail)"]
        Nav1["1. 周度态势 (Pulse Dashboard · /)"]
        Nav2["2. 文献工作台 (Papers Workbench · /papers)"]
        Nav3["3. 演化族谱 (Interactive Lineage · /lineage)"]
        Nav4["4. 深度精读 (Deep Reads · /reads)"]
        Nav5["5. 研究假说 (Hypotheses · /hypotheses)"]
        BottomDock["左下角固定底座: [中 | EN 切换] · [⌘K] · [设置 /settings]"]
    end

    subgraph CenterCanvas["中央弹性主画布 (100% Width When Inspector Collapsed)"]
        PulseViz["周度方向潮汐图 + 课题升温热力矩阵 + 跨脉合流弦矩阵"]
        LineageViz["全交互无限平移缩放族谱画布 (支持全屏最大化 / 时间轴回放 / 双篇 Diff)"]
        PaperTable["高密度分组文献流"]
        StudioDoc["无干扰精读主手稿"]
    end

    subgraph RightInspector["右侧统一可折叠面板 (Collapsible Inspector · 快捷键 ])"]
        DrawerContent["按视图联动: 周度异动详情 / 论文重点速览 / Δ 演化脊柱 / 源码追问"]
    end

    LeftRail --> CenterCanvas
    CenterCanvas <--> RightInspector
```

### 1.1 统一可折叠右侧面板规范（Point 1 彻底解决）
- 抽象通用容器组件 `WorkbenchSplitLayout` 与 `CollapsibleInspector`：
  - **三种触发方式**：① 面板左上角与画布右上角常驻显眼的收起/展开按钮（`PanelRightClose` / `PanelRightOpen`）；② 全局键盘快捷键 `]`（或 `⌘\`）一键开合；③ 拖拽分隔线微调宽度或一键折入边缘。
  - **零空间浪费**：收起后右侧容器宽度平滑过渡为 `0px`，中央主画布（周度图表、文献列表、族谱画布、精读正文）**立即撑满 100% 剩余视口宽度**。
  - **覆盖全部视图**：
    - `/` 周度态势页：右侧「当周异动焦点与代表论文抽屉」可折叠。
    - `/papers` 文献工作台：右侧「论文重点速览（Highlights）」可折叠。
    - `/lineage` 演化族谱页：右侧「`Δ` 演化脊柱与双篇对比面板」可折叠（收起后族谱独占整屏）。
    - `/papers/[...key]` 深度精读室：左侧「章节大纲」与右侧「向源码追问栏」均可独立折叠，支持进入纯享阅读态。

---

## 2. 独立主界面：周度研究方向态势看板（Weekly Research Pulse Dashboard — `/`）

将 `/` 打造为专门用于**监督每周 AI 底层研究方向消长、新兴子课题爆发与跨领域合流**的独立主界面，而将纯文献列表独立为 `/papers` 工作台。

### 2.1 三维联动可视化设计（Bespoke Direction Shift Visualizations）

1. **主视觉 A · 周度研究脉络潮汐流图（Interactive Topic Streamgraph / ThemeRiver）**
   - **视觉形态**：采用平滑样条插值的有机多层流图（Streamgraph），支持一键切换**「绝对论文增量（Volume）」**与**「方向注意力占比（Share %）」**，以及时间粒度**「近 12 周周度视图（Weekly）」**与**「跨年度演化视图（Quarterly）」**。
   - **交互细节**：
     - 鼠标沿横轴移动时，实时吸附到对应自然周（如 `2026-W46`），浮现垂直游标与当周各方向占比变化读数。
     - 悬停某条彩色矿物色流带（如「测试期记忆与快权重」或「可验证强化学习」），其余流带半透明退隐，高亮显示该方向连续数周的扩张/收缩包络线；点击任意“波峰”直接打开右侧抽屉列出造就该波峰的当周论文。

2. **主视觉 B · 12 细分课题周度动量热力脉冲矩阵（Subtopic Velocity Horizon Matrix）**
   - **为什么需要它**：五大支柱颗粒度较粗，研究员真正敏感的是**具体子方向（Subtopics）**哪一个这周突然冒头。
   - **结构**：纵轴为 12 个细分研究子方向（按近期升温斜率自动排序），横轴为连续 12 周网格：
     - 每个单元格用精致的色深方块 + 内嵌微缩论文圆点展示当周产出密度与开源代码比例。
     - 右侧附带 **WoW / 4-Week 动量指示器**（标注 `新晋爆发 Surging`、`持续升温 Rising`、`平稳 Steady`、`回落 Cooling` 的微火花线 Sparkline）。
     - 点击任一单元格，右侧可折叠抽屉精准展示「该周 × 该子方向」的全部论文重点卡。

3. **主视觉 C · 跨脉络思想合流矩阵（5×5 Cross-Stream Convergence Matrix）**
   - 统计近期同时命中两个研究脉络（`primary_pillar × secondary_pillar` 或跨脉引用边）的文献密度，做成对角线外高亮的 `5×5` 交互热力格——直观回答：**「最近大家在把哪两个原本独立的领域揉在一起做？」**（例如 `架构记忆 × 持续可塑性`、`强化学习 × 隐空间深度`）。

4. **周度 AI 态势简报条（Weekly Shift Digest）**
   - 紧凑置于看板顶部或右侧面板：不再泛泛而谈历史综述，而是基于后端周度聚合统计自动对比「本周 vs. 过去 4 周均值」，指出本周最值得警惕的方向偏移与新上榜代表作。

---

## 3. 族谱画布深度交互重构与 Bug 修复（Interactive Lineage Canvas v2 — `/lineage`）

把族谱从“只能滚动看的静态 SVG 图”升级为**真正桌面级可操纵的研究画布（Interactive Graph Canvas）**。

### 3.1 修复已知 Bug 与核心视口引擎重构
1. **修复最大化（Maximize）Bug**：
   - 区分两个完全不同的按钮与功能：
     - **`适配视口（Fit to View · Scan 图标，快捷键 0）`**：自动根据当前可见节点包围盒（Bounding Box）与当前画布容器宽高，精确计算最优 `scale` 与 `(panX, panY)` 居中对齐。
     - **`全屏最大化（Maximize / Restore · Maximize2 / Minimize2 图标，快捷键 F / Esc）`**：真正将族谱工作区切换为覆盖全视口的沉浸式画布（`fixed inset-0 z-40`），收起外部冗余留白，右上角悬浮半透明工具胶囊与可随时抽拉的右侧演化脊柱浮层。
2. **原生级手势引擎（Pan & Cursor-Centered Zoom）**：
   - 支持**鼠标左键按住空白处自由拖拽平移（Grab-to-Pan）**（配惯性阻尼与 `grab`/`grabbing` 光标）。
   - 支持**以鼠标指针所在坐标为中心**的平滑滚轮/触控板缩放（`0.4x` – `2.4x`），缩放时保持指针指向的论文站点在屏幕原地不动。
   - 右下角配备**可开关缩略导航小地图（Minimap）**，在大图高倍放大时实时显示当前视口矩形并支持点击快跳。

### 3.2 新增四大高价值研究交互
1. **画布内即时搜索飞跃（In-Canvas Spotlight Search & Fly-To）**：
   - 画布左上角悬浮微型检索框，输入论文代号或概念（如 `Titans`、`Muon`），视口平滑动画飞行定位（`flyToNode`）至目标站点并自动点亮其因果链。
2. **双篇机制对比模式（Pairwise Mechanism Diff — `Shift + 点击` 或面板触发）**：
   - 选中节点 A 后，按住 `Shift` 点击任意节点 B（无论是否有直接连线，例如对比同期的 `SOAP` 与 `Muon`，或对比前驱 `TTT` 与后继 `Titans`）：
   - 画布高亮连接 A 与 B 的最短演化路径（Shortest Undirected/Directed Path），右侧可折叠面板切换为**「双篇机制对照表（A vs. B）」**：并排对比两者的**核心假设前提、更新律/架构机制差异、复杂度与实验边界**。
3. **时间轴演化回放滑块（Temporal Scrubber & Play）**：
   - 画布底部配备紧凑的**时间演进滑轨（`2019` → `2026`）**与播放键：拖动滑块或点击播放时，可按时间切片动态生长节点与连线，直观复盘各个流派如何一步步分化与合流。
4. **泳道折叠/独奏（Lane Collapse & Solo）与节点快速动作浮层**：
   - 左侧泳道标题支持一键**折叠（Collapse）**不关心的脉络泳道或**独奏（Solo）**单一脉络。
   - 悬停节点弹出高质感**微缩预览卡（Quick-Peek Popover）**（无需打开右侧栏即可速览一句话核心增量、前驱数/衍生数，并提供 `[聚焦主线]` · `[设为对比]` · `[进入精读]` 三个快捷按钮）。

---

## 4. 全站中英混杂根治方案与左下角独立 Settings 页面

### 4.1 根因拆解与全栈双语纯净准则（Zero Chinglish Rule）
经全量代码排查，当前中英混杂由两处根因叠加造成：
1. **前端 UI 词条硬编码拼接**：多处组件写了类似 `重点导读 · Key Summary`、`精读案头 · Reading Desk`、`§ 01 · First-Principles & Mechanism`，以及假说状态按钮直接输出了数据库枚举值 `proposed / queued / validated / falsified`。
2. **后端默认摘要提纯器中英混拼**：`ingestors/radar.py` 与 `briefing.py` 对新抓取的英文论文，直接截取英文 `summary_text` 句子塞进中文固定模板（造成同一段落前半句英文摘要、后半句中文套话）。

**根治架构**：
- **前端建立严格类型化的双语词典与全局 `LocaleContext`（`web/src/lib/i18n.tsx`）**：
  - `zh` 模式下：**100% 纯净中文界面**（废除一切装点性的英文副标题拼接；专有名词仅保留论文原名、作者机构、`arXiv`、`GitHub`；所有枚举状态、图表坐标轴、空状态、按钮、提示全部译为地道学术中文）。
  - `en` 模式下：**100% 纯净英文界面**（五大支柱名、子课题名、瓶颈名、演进关系名、图表与全部交互文案均为地道学术英文）。
- **后端建立双语分离的数据字段与提纯逻辑**：
  - `TechArtifact` 明确区分双语内容结构：`highlights_json` 升级为 `{ "zh": {...}, "en": {...} }`（向后兼容自动包装），同时增加 `tldr_en`（与 `tldr_zh` 对偶）；`LineageEdge` 支持双语 `delta`；`ResearchBriefing` 按 `(scope, lang)` 生成纯中文版与纯英文版综述！
  - **新采集英文论文的语言纯净度保障**：
    - 若已配置 Gemini / Vertex AI：入库/后台任务自动生成纯正中文 `tldr_zh` + `highlights.zh` 与纯正英文 `tldr_en` + `highlights.en`。
    - 若处于无 Key 离线本地模式：`en` 字段使用结构化英文提炼；`zh` 字段绝不把英文句子硬塞进中文句子里，而是用纯中文标明所属技术脉络、痛点分类与代码状态，并将原始英文摘要规整放入独立的「英文原文摘要」折叠框中。

### 4.2 左下角固定控制坞与独立 `/settings` 页面（Point 4）
- **左下角侧栏底座（Bottom-Left Sidebar Dock）**：
  - 左侧直接提供一键 **`中 | EN` 语言分段切换开关**（点击即时切换全站语言并持久化至 `localStorage` 与后端用户偏好）。
  - 右侧固定独立入口 **`设置 / Settings`（路由 `/settings`，高亮激活态）**。
- **独立 `/settings` 页面四大配置分区**：
  1. **语言与工作台偏好（Language & Workbench UI）**：界面语言（`简体中文` / `English`）、论文标题显示方式（`英文原题` / `双语对照`）、默认启动主页（`周度态势看板` / `文献工作台` / `演化族谱`）、右侧面板默认状态（`展开` / `折叠`）。
  2. **多源学术信源管理（Information Sources Matrix）**：可视化开关每一个采集源、调整回溯天数（如回填近 4 周 / 8 周数据）、自定义新增关注的 `arXiv` 分类/关键词与自定义博客 RSS 订阅地址，并支持单源独立测试抓取。
  3. **推理模型与凭证状态（LLM & Pipeline Gate）**：显示 Vertex AI / `GEMINI_API_KEY` 连接状态、配置粗筛与精读模型名称、查看与恢复被准入闸门静默过滤的边缘论文。
  4. **本地知识库与 MCP 接口（Vault & Agent MCP）**：Markdown 笔记归档路径、GCS 同步与 MCP JSON-RPC 状态。

---

## 5. 后端多维信息源扩展架构（Beyond arXiv — Point 5）

研究界的真实信息流动往往呈「多级波前」：许多关键突破先出现在 **OpenReview 盲审库**、**前沿实验室官方 Research Blog**（如 Anthropic 电路可解释性、Sakana、DeepMind、OpenAI）或 **GitHub 新兴代码库**，随后才在社区发酵或更新 arXiv。我们将采集层（`src/ai_deep_research/ingestors/` + `config/sources.yaml`）从原有的 4 个简单脚本升级为**六大信源家族插件化采集矩阵**：

| 信源家族 | 具体新增/升级信源 | 采集方式（零额外付费 Key） | 核心研究价值 |
| :--- | :--- | :--- | :--- |
| **1. 预印本精细流** | **arXiv Multi-Stream (`cs.LG, cs.AI, cs.CL, cs.NE, stat.ML`)** | 官方 Atom API（改用五大支柱精准摘要+标题布尔查询，支持按周回溯填补历史周度数据） | 修复原先窄标题查询漏检及混入 `quantization` 词的缺陷，扩大神经演化（`cs.NE`）覆盖。 |
| **2. 顶会审稿库（新增）** | **OpenReview Active Feed (`ICLR / NeurIPS / ICML`)** | `api2.openreview.net/notes/search` 主动发现高关注论文与审稿分歧 | 第一时间捕获尚未上 arXiv 或正在顶会盲审争鸣的架构/优化论文及真实审稿意见。 |
| **3. 前向引用追踪（新增）** | **Semantic Scholar Seed Citation Radar** | `api.semanticscholar.org/graph/v1/paper/ARXIV:{id}/citations` | **杀手级信源**：自动追踪所有最新发表且**引用了库内 24 篇奠基种子论文（如 Titans、Muon、R1、Continual Backprop）**的新工作，天然自带真实族谱边！ |
| **4. 前沿实验室与学者一手博客（新增）** | **Frontier Lab & Researcher RSS**（Anthropic / DeepMind / Sakana AI / Lil'Log / Interconnects / BAIR） | 标准 RSS / Atom 解析器（支持在 `/settings` 中自由增删订阅源） | 捕获不发 arXiv 的重磅工程与可解释性长文（如 Transformer Circuits、RL 后训练深度复盘）。 |
| **5. 开源社区与周度热榜（升级）** | **HuggingFace Papers (支持多日回溯)** + **GitHub Research Repos (`api.github.com`)** | HF 按日期参数回填近数周热榜 + GitHub Search API 检索近期高增速 PyTorch/JAX 训练仓库 | 补齐「周度方向态势看板」所需的连续多周时间序列样本，并直接发现代码先行的野生突破。 |
| **6. 中文深度技术社区（升级）** | **科学空间 (`kexue.fm`) + 可扩展中文技术专栏 RSS** + **全库动态中英对齐器** | RSS 采集 + 升级 `bilingual.py` 为全库自动 arXiv ID / 标题实体双语对齐 | 不再局限于写死的 15 条规则，任意新入库论文只要被中文技术博客推导即可自动关联。 |

---

## 6. 分阶段实施与严格验收清单（Execution & QA Checklist）

### Phase 1 · 后端配置、双语数据结构、多源采集器与周度统计 API
1. 升级 `models.py`、`db.py` 与新增 `UserSettings` / `config/sources.yaml` 读写接口（`GET/PUT /api/settings`、`POST /api/settings/sources/sync`）。
2. 重构 `briefing.py` 与 `seed.py`：提供严格分离的 `zh` 与 `en` 双语 `highlights`、`tldr`、`briefings` 与 `lineage` 边描述，彻底消灭中英混拼句。
3. 在 `src/ai_deep_research/ingestors/` 中实现新增信源采集器：
   - `arxiv` 多学科精细查询与多周回溯；
   - `openreview` 顶会论文主动采集；
   - `semantic_scholar_citations` 奠基种子前向引用雷达（自动建族谱边！）；
   - `lab_rss` 前沿实验室与知名学者博客组（DeepMind / Sakana / Lil'Log / Interconnects 等）；
   - `github_research` 新兴研究代码库发现；
   - `hf_daily` 多日期窗口回填。
4. 新增 `GET /api/pulse/weekly` 周度方向态势聚合接口：输出连续时间桶、五大脉络流图序列、12 细分课题热力矩阵与动量斜率、5×5 跨脉合流矩阵及周度异动摘要。

### Phase 2 · 全局双语系统、可折叠工作台壳层与左下角 `/settings` 页面
1. 构建 `web/src/lib/i18n.tsx`（完整 `zh` / `en` UI 词典与偏好持久化）及通用 `CollapsibleInspector.tsx`（支持按钮、拖拽边缘与 `]` 快捷键开合）。
2. 升级 `AppShell.tsx`：重构五项一级工作台导航（`周度态势` · `文献工作台` · `演化族谱` · `深度精读` · `研究假说`），并在左下角固定 `[中 | EN]` 快速切换器与独立 `/settings` 入口。
3. 实现完整的 `/settings/page.tsx`（覆盖语言与布局偏好、六大类信息源开关与自定义 RSS 添加、单源测试同步、模型凭证状态与过滤审计恢复）。

### Phase 3 · 独立主界面「周度态势 Dashboard (`/`）」与「文献工作台 (`/papers`)」
1. 实现 `/` 周度方向态势主界面：
   - `TopicStreamgraph.tsx`（交互式方向潮汐流图，支持 Volume / Share % 与 Weekly / Quarterly 切换）；
   - `SubtopicMomentumMatrix.tsx`（12 细分课题周度脉冲热力矩阵 + 升温火花线）与 `CrossStreamMatrix.tsx`（5×5 跨脉合流热力图）；
   - 右侧可折叠「周度异动与论文抽屉」。
2. 将原文献流迁移升级至 `/papers/page.tsx`：左侧高密度分组文献表（收起右侧栏时自动 100% 铺满），右侧挂载可折叠 `PaperHighlightsPanel`。

### Phase 4 · 全交互演化族谱画布 v2 (`/lineage`) 与全站语言纯净度走查
1. 重写 `MetroLineageCanvas.tsx` 与 `lineage/page.tsx`：
   - 实现原生 Grab-to-Pan 拖拽平移、光标中心滚轮缩放、精准 `Fit-to-View`、**真正工作的全屏最大化模式（`Maximize2` / `F` 键）**、右下角可开关 `Minimap`、画布内搜索飞跃、底部时间轴回放滑块、泳道折叠/独奏、悬停微缩预览卡、以及 `Shift+Click` **双篇机制对比（Pairwise Diff）**，配合可折叠右侧 `EvolutionSpine`。
2. 升级 `DeepReadingStudio.tsx`、`/reads/page.tsx` 与 `/hypotheses/page.tsx`：接入左右可折叠面板与 100% 纯净 `zh` / `en` 双语切换（彻底清除所有硬编码双语混拼标题与裸英文状态词）。
3. **逐页验收测试**：编写后端新信源、周度脉冲与设置接口单元测试；前端通过 `next build` 严格类型校验，并在纯中文与纯英文两种模式下逐一核验全部 6 个路由页面。
