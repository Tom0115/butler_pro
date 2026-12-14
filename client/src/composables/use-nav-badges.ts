import { ref, type Ref } from 'vue';

export const BADGE_TOKENS = ['stock-alert'] as const;

export type BadgeToken = (typeof BADGE_TOKENS)[number];

const DEMO_BADGES: Record<BadgeToken, number> = {
  'stock-alert': 3,
};

export function useNavBadge(token: BadgeToken): Ref<number> {
  return ref(DEMO_BADGES[token]);
}
