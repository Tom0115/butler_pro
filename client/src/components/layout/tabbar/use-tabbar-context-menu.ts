import { computed, reactive } from 'vue';
import type { DropdownOption } from 'naive-ui';
import { useTabbarStore, isClosable, tabIdentityOf, type TabRecord } from '@/stores/tabbar';
import type { TabbarCommands } from '@/stores/tabbar/commands';

export function useTabbarContextMenu(commands: TabbarCommands) {
  const store = useTabbarStore();

  const menu = reactive<{ show: boolean; x: number; y: number; identity: string }>({
    show: false,
    x: 0,
    y: 0,
    identity: '',
  });

  const options = computed<DropdownOption[]>(() => {
    const target = store.tabs.find((t) => tabIdentityOf(t) === menu.identity);
    return [
      {
        label: '刷新页签',
        key: 'refresh',
        disabled: !target || store.isRefreshing(tabIdentityOf(target)),
      },
      { label: '关闭当前', key: 'close-current', disabled: !target || !isClosable(target) },
      {
        label: '关闭其他',
        key: 'close-others',
        disabled: !target || !store.tabs.some((t) => t !== target && isClosable(t)),
      },
      { label: '关闭全部', key: 'close-all', disabled: !store.tabs.some(isClosable) },
    ];
  });

  function open(e: MouseEvent, tab: TabRecord) {
    menu.x = e.clientX;
    menu.y = e.clientY;
    menu.identity = tabIdentityOf(tab);
    menu.show = true;
  }

  async function select(key: string | number) {
    menu.show = false;
    const target = store.tabs.find((t) => tabIdentityOf(t) === menu.identity);
    if (key === 'refresh') {
      if (target) await commands.refreshTab(menu.identity);
      return;
    }
    if (key === 'close-current') {
      if (target && isClosable(target)) await commands.closeTab(menu.identity);
      return;
    }
    if (key === 'close-others') {
      await commands.closeOthers(menu.identity);
      return;
    }
    if (key === 'close-all') {
      await commands.closeAll();
    }
  }

  function close() {
    menu.show = false;
  }

  function onUpdateShow(show: boolean) {
    menu.show = show;
  }

  return { menu, options, open, select, close, onUpdateShow };
}
