import { computed, reactive } from 'vue';
import type { DropdownOption } from 'naive-ui';
import { useTabbarStore, isClosable, type TabRecord } from '@/stores/tabbar';
import { confirmTabCloseBatch, tabGuardOf } from '@/composables/tabbar/tab-guard';

export function useTabbarContextMenu(onCloseCurrent: (tab: TabRecord) => void) {
  const router = useRouter();
  const store = useTabbarStore();

  const menu = reactive<{ show: boolean; x: number; y: number; fullPath: string }>({
    show: false,
    x: 0,
    y: 0,
    fullPath: '',
  });

  const options = computed<DropdownOption[]>(() => {
    const target = store.tabs.find((t) => t.fullPath === menu.fullPath);
    return [
      { label: '刷新页签', key: 'refresh', disabled: !target },
      { label: '关闭当前', key: 'close-current', disabled: !target || !isClosable(target) },
      {
        label: '关闭其他',
        key: 'close-others',
        disabled: !store.tabs.some((t) => t.fullPath !== menu.fullPath && isClosable(t)),
      },
      { label: '关闭全部', key: 'close-all', disabled: !store.tabs.some(isClosable) },
    ];
  });

  function open(e: MouseEvent, tab: TabRecord) {
    menu.x = e.clientX;
    menu.y = e.clientY;
    menu.fullPath = tab.fullPath;
    menu.show = true;
  }

  async function select(key: string | number) {
    menu.show = false;
    if (key === 'refresh') {
      const target = store.tabs.find((t) => t.fullPath === menu.fullPath);
      if (!target) return;
      const check = tabGuardOf(target.tabKey ?? target.fullPath);
      if (check && !(await check())) return;
      store.refresh(target.fullPath);
      return;
    }
    if (key === 'close-current') {
      const target = store.tabs.find((t) => t.fullPath === menu.fullPath);
      if (target && isClosable(target)) onCloseCurrent(target);
      return;
    }
    if (key === 'close-others') {
      const closing = store.tabs.filter((t) => t.fullPath !== menu.fullPath && isClosable(t));
      if (!(await confirmTabCloseBatch(closing))) return;
      const next = store.closeOthers(menu.fullPath);
      if (next) void router.push(next.fullPath);
      return;
    }
    if (key === 'close-all') {
      if (!(await confirmTabCloseBatch(store.tabs.filter(isClosable)))) return;
      const next = store.closeAll();
      if (next) void router.push(next.fullPath);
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
