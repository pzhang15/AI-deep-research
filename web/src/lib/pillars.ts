export interface PillarMeta {
  id: string;
  short: string;
  nameZh: string;
  fullZh: string;
  nameEn: string;
  hex: string;
  softBg: string;
  dotBg: string;
}

/* Muted mineral inks paired with warm archival paper (#FAF8F4) */
export const PILLARS: PillarMeta[] = [
  {
    id: "P1_architecture_extensions",
    short: "架构与记忆",
    nameZh: "架构与记忆",
    fullZh: "序列架构、测试期记忆与隐空间深度",
    nameEn: "Architecture & Memory",
    hex: "#3B5B7E",
    softBg: "#EEF2F6",
    dotBg: "bg-[#3B5B7E]",
  },
  {
    id: "P2_training_dynamics_and_rl",
    short: "优化与 RL",
    nameZh: "优化与强化学习",
    fullZh: "矩阵几何优化器、跨尺度理论与可验证 RL",
    nameEn: "Dynamics, Optimizers & RL",
    hex: "#366857",
    softBg: "#EDF3F0",
    dotBg: "bg-[#366857]",
  },
  {
    id: "P3_agentic_training_and_world_models",
    short: "世界模型",
    nameZh: "世界模型与智能体",
    fullZh: "潜空间预测世界模型与长程智能体交互",
    nameEn: "World Models & Agents",
    hex: "#A86434",
    softBg: "#F6EFE9",
    dotBg: "bg-[#A86434]",
  },
  {
    id: "P4_continual_and_meta_learning",
    short: "持续可塑性",
    nameZh: "持续学习与可塑性",
    fullZh: "神经可塑性恢复、上下文强化学习与元优化",
    nameEn: "Plasticity & Meta-Learning",
    hex: "#68567A",
    softBg: "#F1EFF4",
    dotBg: "bg-[#68567A]",
  },
  {
    id: "P5_rsi_and_open_endedness",
    short: "自演化 RSI",
    nameZh: "开放演化与自改进",
    fullZh: "程序进化搜索、自动化科研与自修改智能体",
    nameEn: "Open-Endedness & RSI",
    hex: "#B44C3E",
    softBg: "#F7EEEC",
    dotBg: "bg-[#B44C3E]",
  },
];

export const PILLAR_MAP: Record<string, PillarMeta> = Object.fromEntries(
  PILLARS.map((p) => [p.id, p])
);

export function getPillarMeta(id: string): PillarMeta {
  return PILLAR_MAP[id] || PILLARS[0];
}

export const SHACKLE_META: Record<
  string,
  { label: string; subtitle: string }
> = {
  static_weights: {
    label: "打破推理期静态权重",
    subtitle: "测试期在线梯度更新、快权重与自适应长期神经记忆",
  },
  fixed_compute_depth: {
    label: "解耦固定计算深度与词表",
    subtitle: "连续潜空间推理、循环深度展开、动态熵分块与原生稀疏注意力",
  },
  human_data_wall: {
    label: "突破人类监督数据墙",
    subtitle: "可验证结果奖励强化学习、高样本效率矩阵正交优化与世界模型想象",
  },
  plasticity_loss: {
    label: "维持终身神经可塑性",
    subtitle: "对抗休眠神经元与有效秩坍缩、上下文算法蒸馏与自修改代码演化",
  },
};

export const SHACKLE_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(SHACKLE_META).map(([k, v]) => [k, v.label])
);

export const RELATION_META: Record<
  string,
  { label: string; badge: string; stroke: string; dash?: string }
> = {
  extends: {
    label: "机制演进",
    badge: "延续深化",
    stroke: "#4E4D48",
  },
  unifies: {
    label: "框架合流",
    badge: "双线统一",
    stroke: "#2E5A4C",
  },
  transfers_to: {
    label: "跨脉迁移",
    badge: "跨界嫁接",
    stroke: "#B85A3A",
    dash: "6 3.5",
  },
  challenges: {
    label: "质疑争鸣",
    badge: "替代路线",
    stroke: "#9E3B33",
    dash: "3 3",
  },
};

export const ROLE_LABELS: Record<string, string> = {
  foundational: "奠基文献",
  extends: "机制演进",
  unifies: "框架合流",
  challenges: "范式争鸣",
  bridges: "跨界桥接",
};
