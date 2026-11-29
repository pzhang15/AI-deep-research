export interface PillarMeta {
  id: string;
  short: string;
  nameZh: string;
  nameEn: string;
  hex: string;
  badgeBg: string;
  badgeText: string;
  dotBg: string;
}

/* Muted, desaturated earth & ink tones harmonious with Anthropic warm paper */
export const PILLARS: PillarMeta[] = [
  {
    id: "P1_architecture_extensions",
    short: "P1",
    nameZh: "架构与记忆",
    nameEn: "Architecture",
    hex: "#3D5A80",
    badgeBg: "bg-[#EFECE4] border-[#DFDBD0]",
    badgeText: "text-[#2C2B29]",
    dotBg: "bg-[#3D5A80]",
  },
  {
    id: "P2_training_dynamics_and_rl",
    short: "P2",
    nameZh: "训练与优化",
    nameEn: "Dynamics & RL",
    hex: "#3B6E5C",
    badgeBg: "bg-[#EFECE4] border-[#DFDBD0]",
    badgeText: "text-[#2C2B29]",
    dotBg: "bg-[#3B6E5C]",
  },
  {
    id: "P3_agentic_training_and_world_models",
    short: "P3",
    nameZh: "世界模型与Agent",
    nameEn: "World Models",
    hex: "#B5653B",
    badgeBg: "bg-[#EFECE4] border-[#DFDBD0]",
    badgeText: "text-[#2C2B29]",
    dotBg: "bg-[#B5653B]",
  },
  {
    id: "P4_continual_and_meta_learning",
    short: "P4",
    nameZh: "持续与可塑性",
    nameEn: "Plasticity",
    hex: "#6B5B7B",
    badgeBg: "bg-[#EFECE4] border-[#DFDBD0]",
    badgeText: "text-[#2C2B29]",
    dotBg: "bg-[#6B5B7B]",
  },
  {
    id: "P5_rsi_and_open_endedness",
    short: "P5",
    nameZh: "自我改进 RSI",
    nameEn: "RSI",
    hex: "#C96442",
    badgeBg: "bg-[#EFECE4] border-[#DFDBD0]",
    badgeText: "text-[#2C2B29]",
    dotBg: "bg-[#C96442]",
  },
];

export const PILLAR_MAP: Record<string, PillarMeta> = Object.fromEntries(
  PILLARS.map((p) => [p.id, p])
);

export function getPillarMeta(id: string): PillarMeta {
  return PILLAR_MAP[id] || PILLARS[0];
}

export const SHACKLE_LABELS: Record<string, string> = {
  static_weights: "打破静态权重",
  fixed_compute_depth: "自适应推理深度",
  human_data_wall: "突破人类数据墙",
  plasticity_loss: "维持持续可塑性",
};
