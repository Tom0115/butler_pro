import { inject, provide, type InjectionKey } from 'vue';
import { useRouter } from 'vue-router';
import { useTabbarStore } from '@/stores/tabbar';
import { createTabbarCommands, type TabbarCommands } from '@/stores/tabbar/commands';
import { tabbarInternalOf } from '@/stores/tabbar/internal';
import { confirmTabDiscard } from './tab-discard-confirm';
import { unregisterTabGuards } from './tab-guard';

const TABBAR_COMMANDS_KEY: InjectionKey<TabbarCommands> = Symbol('tabbar-commands');

function buildTabbarCommands(): TabbarCommands {
  const router = useRouter();
  const store = useTabbarStore();
  return createTabbarCommands({
    store: tabbarInternalOf(store),
    navigate: async (fullPath) => {
      const failure = await router.push(fullPath);
      return !failure;
    },
    confirmDiscard: confirmTabDiscard,
    releaseGuards: unregisterTabGuards,
  });
}

export function provideTabbarCommands(): TabbarCommands {
  const commands = buildTabbarCommands();
  provide(TABBAR_COMMANDS_KEY, commands);
  return commands;
}

export function useTabbarCommands(): TabbarCommands {
  const commands = inject(TABBAR_COMMANDS_KEY);
  if (!commands) throw new Error('tabbar commands not provided');
  return commands;
}
