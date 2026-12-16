import { useRouter } from 'vue-router';
import { useTabbarStore } from '@/stores/tabbar';
import { createTabbarCommands, type TabbarCommands } from '@/stores/tabbar/commands';
import { confirmTabDiscard } from './tab-discard-confirm';
import { unregisterTabGuards } from './tab-guard';

export function useTabbarCommands(): TabbarCommands {
  const router = useRouter();
  const store = useTabbarStore();
  return createTabbarCommands({
    store,
    navigate: (fullPath) => {
      void router.push(fullPath);
    },
    confirmDiscard: confirmTabDiscard,
    releaseGuards: unregisterTabGuards,
  });
}
