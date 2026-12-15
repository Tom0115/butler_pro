import { computed, reactive } from 'vue';
import type { DropdownOption } from 'naive-ui';
import { useTabbarStore, isClosable, type TabRecord } from '@/stores/tabbar';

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

  function select(key: string | number) {
    menu.show = false;
    if (key === 'close-current') {
      const target = store.tabs.find((t) => t.fullPath === menu.fullPath);
      if (target && isClosable(target)) onCloseCurrent(target);
      return;
    }
    if (key === 'close-others') {
      const next = store.closeOthers(menu.fullPath);
      if (next) void router.push(next.fullPath);
      return;
    }
    if (key === 'close-all') {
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
