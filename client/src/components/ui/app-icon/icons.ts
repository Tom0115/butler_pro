import { Sparkles } from '@lucide/vue';

export const iconRegistry = {
  sparkles: Sparkles,
} as const;

export type IconName = keyof typeof iconRegistry;
