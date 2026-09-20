import { reactive } from 'vue';
import type { DropdownOption } from 'naive-ui';
import { useTabbarStore, type TabRecord } from '@/store/tabbar';

/**
 * 页签右键菜单（manual 模式 NDropdown 按 x/y 定位）：
 * 动作 = 关闭当前（激活签由 store 给出就近目标并跳转）/ 关闭其他 / 全部关闭（仅剩首页时回首页）。
 * "关闭当前"的跳转决策由消费方注入（onCloseCurrent，与页签 × 按钮同一条路径）。
 */
export function useTabbarContextMenu(onCloseCurrent: (tab: TabRecord) => void) {
  const router = useRouter();
  const route = useRoute();
  const store = useTabbarStore();

  const menu = reactive<{ show: boolean; x: number; y: number; fullPath: string }>({
    show: false,
    x: 0,
    y: 0,
    fullPath: '',
  });

  const options: DropdownOption[] = [
    { label: '关闭当前', key: 'close-current' },
    { label: '关闭其他', key: 'close-others' },
    { label: '全部关闭', key: 'close-all' },
  ];

  function open(e: MouseEvent, tab: TabRecord) {
    menu.x = e.clientX;
    menu.y = e.clientY;
    menu.fullPath = tab.fullPath;
    menu.show = true;
  }
  function select(key: string | number) {
    menu.show = false;
    const target = store.tabs.find((t) => t.fullPath === menu.fullPath);
    if (key === 'close-current' && target?.closable) {
      onCloseCurrent(target);
    } else if (key === 'close-others') {
      store.closeOthers(menu.fullPath);
      // 当前路由不在保留集合时跳到目标签
      if (menu.fullPath !== route.fullPath) void router.push(menu.fullPath);
    } else if (key === 'close-all') {
      store.closeAll();
      if (store.tabs.every((t) => t.fullPath !== route.fullPath)) void router.push('/');
    }
  }
  function onClickoutside() {
    menu.show = false;
  }
  function onUpdateShow(show: boolean) {
    menu.show = show;
  }

  return { menu, options, open, select, onClickoutside, onUpdateShow };
}
