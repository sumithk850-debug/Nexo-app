// KYVORIX AI — public Intelligence Mode registry.
// Provider and underlying model details are server-only and must never enter client bundles.
export type NexoModelId =
  | "nexio-1.1"
  | "spadec-3.5"
  | "velox-2.0"
  | "galex-4.0"
  | "brainex-10.8"
  | "craft-v3";

export interface NexoModelPublic {
  id: NexoModelId;
  name: string;
  tagline: string;
  tier: "Free" | "Pro" | "Ultra";
  badge: string;
  isNew?: boolean;
}

export const NEXO_MODELS: NexoModelPublic[] = [
  { id: "nexio-1.1", name: "Low", tagline: "Fast responses for everyday tasks", tier: "Free", badge: "FREE" },
  { id: "spadec-3.5", name: "Medium", tagline: "Balanced reasoning for deeper work", tier: "Free", badge: "FREE" },
  { id: "velox-2.0", name: "Light", tagline: "Fast reasoning, coding, and tool calling", tier: "Free", badge: "FREE", isNew: true },
  { id: "brainex-10.8", name: "Max", tagline: "Advanced reasoning for demanding tasks", tier: "Pro", badge: "PRO / ULTRA" },
];

export function getPublicModel(id: NexoModelId): NexoModelPublic | undefined {
  const legacyMap: Partial<Record<NexoModelId, NexoModelId>> = {
    "galex-4.0": "spadec-3.5",
    "craft-v3": "brainex-10.8",
  };
  return NEXO_MODELS.find((model) => model.id === (legacyMap[id] ?? id));
}
