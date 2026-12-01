export interface PillarMeta {
  id: string;
  shortZh: string;
  shortEn: string;
  nameZh: string;
  nameEn: string;
  fullZh: string;
  fullEn: string;
  hex: string;
  darkHex: string;
  softBg: string;
}

export const PILLARS: PillarMeta[] = [
  {
    id: "P1_architecture_extensions",
    shortZh: "架构与记忆",
    shortEn: "Architecture",
    nameZh: "架构与神经记忆",
    nameEn: "Architecture & Memory",
    fullZh: "序列架构、测试期记忆与潜空间深度",
    fullEn: "Sequence Architectures, Test-Time Memory & Latent Depth",
    hex: "#3B5B7E",
    darkHex: "#7CB2EC",
    softBg: "#EEF2F6",
  },
  {
    id: "P2_training_dynamics_and_rl",
    shortZh: "优化与强化",
    shortEn: "Dynamics & RL",
    nameZh: "优化与强化学习",
    nameEn: "Optimization & RL",
    fullZh: "矩阵正交优化、缩放定律与可验证强化学习",
    fullEn: "Matrix Optimizers, Scaling Theory & Verifiable RL",
    hex: "#366857",
    darkHex: "#69CCA9",
    softBg: "#EDF3F0",
  },
  {
    id: "P3_agentic_training_and_world_models",
    shortZh: "世界模型",
    shortEn: "World Models",
    nameZh: "世界模型与智能体",
    nameEn: "World Models & Agents",
    fullZh: "潜空间预测世界模型与长程智能体交互",
    fullEn: "Latent Predictive World Models & Long-Horizon Agents",
    hex: "#A86434",
    darkHex: "#EC9E65",
    softBg: "#F6EFE9",
  },
  {
    id: "P4_continual_and_meta_learning",
    shortZh: "持续可塑性",
    shortEn: "Plasticity",
    nameZh: "持续学习与可塑性",
    nameEn: "Continual & Plasticity",
    fullZh: "神经可塑性恢复、上下文内学习与元优化",
    fullEn: "Neural Plasticity Repair, In-Context RL & Meta-Optimization",
    hex: "#68567A",
    darkHex: "#BD9FE8",
    softBg: "#F1EFF4",
  },
  {
    id: "P5_rsi_and_open_endedness",
    shortZh: "开放自演化",
    shortEn: "Self-Evolution",
    nameZh: "开放演化与自改进",
    nameEn: "Open-Ended & RSI",
    fullZh: "程序进化搜索、自动化科研与自修改智能体",
    fullEn: "Program Evolution, Automated Science & Self-Modifying Agents",
    hex: "#B44C3E",
    darkHex: "#F08575",
    softBg: "#F7EEEC",
  },
];

export const PILLAR_MAP: Record<string, PillarMeta> = Object.fromEntries(
  PILLARS.map((p) => [p.id, p])
);

export function getPillarMeta(id: string): PillarMeta {
  return PILLAR_MAP[id] || PILLARS[0];
}

export function pillarColor(pm: PillarMeta, isDark: boolean): string {
  return isDark ? pm.darkHex : pm.hex;
}

const DARK_HEX_MAP: Record<string, string> = {
  "#3B5B7E": "#7CB2EC",
  "#366857": "#69CCA9",
  "#A86434": "#EC9E65",
  "#68567A": "#BD9FE8",
  "#6B5284": "#C2A1F0",
  "#B44C3E": "#F08575",
  "#B85A3A": "#F28E6B",
  "#9A6B2F": "#EAB95C",
};

export function themeHex(hex: string, isDark: boolean): string {
  if (!isDark) return hex;
  return DARK_HEX_MAP[hex.toUpperCase()] || DARK_HEX_MAP[hex] || hex;
}

export const SHACKLE_META: Record<
  string,
  { zh: string; en: string; subtitleZh: string; subtitleEn: string }
> = {
  static_weights: {
    zh: "打破推理期静态权重",
    en: "Breaking Static Inference Weights",
    subtitleZh: "测试期在线梯度更新、快权重与自适应长期神经记忆",
    subtitleEn: "Test-time gradient updates, fast weights, and adaptive neural memory",
  },
  fixed_compute_depth: {
    zh: "解耦固定计算深度与词表",
    en: "Decoupling Fixed Depth & Tokenizers",
    subtitleZh: "连续潜空间推理、循环深度展开、动态熵分块与原生稀疏注意力",
    subtitleEn: "Continuous latent thoughts, recurrent depth, byte patches & sparse attention",
  },
  human_data_wall: {
    zh: "突破人类监督数据墙",
    en: "Surpassing the Human Data Wall",
    subtitleZh: "可验证结果奖励强化学习、高效率矩阵正交优化与世界模型推演",
    subtitleEn: "Verifiable-reward RL, sample-efficient matrix optimization & world models",
  },
  plasticity_loss: {
    zh: "维持终身神经可塑性",
    en: "Preserving Lifelong Plasticity",
    subtitleZh: "逆转休眠神经元与有效秩坍缩、上下文算法蒸馏与自修改演化",
    subtitleEn: "Counteracting dormant neurons, rank collapse & continual distribution shifts",
  },
};

export const RELATION_META: Record<
  string,
  {
    zh: string;
    en: string;
    badgeZh: string;
    badgeEn: string;
    stroke: string;
    dash?: string;
  }
> = {
  extends: {
    zh: "机制演进",
    en: "Mechanism Extension",
    badgeZh: "延续深化",
    badgeEn: "Extends",
    stroke: "#4E4D48",
  },
  unifies: {
    zh: "框架合流",
    en: "Framework Unification",
    badgeZh: "双线统一",
    badgeEn: "Unifies",
    stroke: "#2E5A4C",
  },
  transfers_to: {
    zh: "跨脉嫁接",
    en: "Cross-Stream Bridge",
    badgeZh: "跨界嫁接",
    badgeEn: "Transfers",
    stroke: "#B85A3A",
    dash: "6 3.5",
  },
  challenges: {
    zh: "范式争鸣",
    en: "Paradigm Challenge",
    badgeZh: "替代路线",
    badgeEn: "Challenges",
    stroke: "#9E3B33",
    dash: "3 3",
  },
};

export const ROLE_META: Record<string, { zh: string; en: string }> = {
  foundational: { zh: "奠基文献", en: "Foundational" },
  extends: { zh: "机制演进", en: "Extension" },
  unifies: { zh: "框架合流", en: "Unification" },
  challenges: { zh: "范式争鸣", en: "Challenge" },
  bridges: { zh: "跨界桥接", en: "Bridge" },
};

export const SOURCE_FAMILY_META: Record<string, { zh: string; en: string }> = {
  preprints: { zh: "预印本核心理论流", en: "Academic Preprint Streams" },
  conferences: { zh: "顶会盲审与公开评议", en: "Peer-Reviewed Conference Forums" },
  citations: { zh: "奠基文献前向引用雷达", en: "Seed Forward-Citation Radar" },
  community_code: { zh: "社区热榜与开源研究实现", en: "Community Rankings & Research Code" },
  lab_blogs: { zh: "前沿实验室与学者一手博客", en: "Frontier Lab & Researcher Blogs" },
  zh_research: { zh: "中文硬核数学与架构推导", en: "Chinese Mathematical Derivations" },
  custom: { zh: "自定义扩展信源", en: "Custom Subscribed Feeds" },
};
