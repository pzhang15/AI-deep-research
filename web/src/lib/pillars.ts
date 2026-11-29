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

export const PILLARS: PillarMeta[] = [
  {
    id: "P1_architecture_extensions",
    short: "P1",
    nameZh: "架构拓展",
    nameEn: "Architecture Extensions",
    hex: "#4F46E5",
    badgeBg: "bg-indigo-50 border-indigo-200",
    badgeText: "text-indigo-700",
    dotBg: "bg-indigo-600",
  },
  {
    id: "P2_training_dynamics_and_rl",
    short: "P2",
    nameZh: "训练与RL",
    nameEn: "Training Dynamics & RL",
    hex: "#059669",
    badgeBg: "bg-emerald-50 border-emerald-200",
    badgeText: "text-emerald-700",
    dotBg: "bg-emerald-600",
  },
  {
    id: "P3_agentic_training_and_world_models",
    short: "P3",
    nameZh: "Agent与世界模型",
    nameEn: "Agentic Training & World Models",
    hex: "#D97706",
    badgeBg: "bg-amber-50 border-amber-200",
    badgeText: "text-amber-800",
    dotBg: "bg-amber-600",
  },
  {
    id: "P4_continual_and_meta_learning",
    short: "P4",
    nameZh: "持续与元学习",
    nameEn: "Continual & Meta-Learning",
    hex: "#7C3AED",
    badgeBg: "bg-violet-50 border-violet-200",
    badgeText: "text-violet-700",
    dotBg: "bg-violet-600",
  },
  {
    id: "P5_rsi_and_open_endedness",
    short: "P5",
    nameZh: "RSI与新范式",
    nameEn: "RSI & Open-Endedness",
    hex: "#E11D48",
    badgeBg: "bg-rose-50 border-rose-200",
    badgeText: "text-rose-700",
    dotBg: "bg-rose-600",
  },
];

export const PILLAR_MAP: Record<string, PillarMeta> = Object.fromEntries(
  PILLARS.map((p) => [p.id, p])
);

export function getPillarMeta(id: string): PillarMeta {
  return PILLAR_MAP[id] || PILLARS[0];
}

export const SHACKLE_LABELS: Record<string, string> = {
  static_weights: "静态权重枷锁",
  fixed_compute_depth: "固定计算深度枷锁",
  human_data_wall: "人类数据墙枷锁",
  plasticity_loss: "可塑性丧失枷锁",
};
