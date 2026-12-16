import { computed } from 'vue';
import type { NavBadgeCounts } from '@/app/nav/types';

export function useNavBadges() {
  const badgeCounts = computed<NavBadgeCounts>(() => ({}));
  return { badgeCounts };
}
