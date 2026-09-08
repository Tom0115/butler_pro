<script setup lang="ts">
import { useAuthStore } from '@/store/auth';
import { MENU } from '@/config/menu';
import SideNav from './side-nav.vue';
import NavHoverCard from './nav-hover-card.vue';
import UserDropdown from './user-dropdown.vue';

/** 悬浮卡片在鼠标离开 item/卡片后延迟关闭的毫秒数（给"跨过缝隙"留时间） */
const CLOSE_DELAY_MS = 120;

/** 主布局：侧边栏 + 悬浮导航卡片 + 顶栏用户区 + 内容出口 */
const router = useRouter();
const store = useAuthStore();

const permissions = computed(() => store.user?.permissions ?? []);
const menus = computed(() => MENU.filter((m) => permissions.value.includes(m.permission)));

/** 当前展开悬浮卡片的菜单 key + 触发的菜单项元素（卡片按它对齐并跟随窗口缩放/侧栏滚动） */
const openKey = ref<string | null>(null);
const anchorEl = shallowRef<HTMLElement | null>(null);
let closeTimer: ReturnType<typeof setTimeout> | undefined;

function cancelClose() {
  clearTimeout(closeTimer);
}
function scheduleClose() {
  cancelClose();
  closeTimer = setTimeout(() => {
    openKey.value = null;
    anchorEl.value = null;
  }, CLOSE_DELAY_MS);
}

// 位置计算全部在 NavHoverCard 内部（需实测自身高度），父级只提供锚点；
// 直达菜单（首页）不弹卡片，悬停即收起已打开的卡片
function openCard(key: string, el: HTMLElement) {
  cancelClose();
  if (menus.value.find((m) => m.key === key)?.direct) {
    openKey.value = null;
    anchorEl.value = null;
    return;
  }
  openKey.value = key;
  anchorEl.value = el;
}

function handleItemClick(key: string) {
  const def = menus.value.find((m) => m.key === key);
  if (!def?.direct) return;
  for (const mod of def.modules) {
    for (const action of mod.actions) {
      if (!action.permission || permissions.value.includes(action.permission)) {
        go(action.path);
        return;
      }
    }
  }
}

function go(path: string) {
  openKey.value = null;
  anchorEl.value = null;
  void router.push(path);
}

const openMenu = computed(() => menus.value.find((m) => m.key === openKey.value) ?? null);
// const openMenu = computed(() => menus.value.find((m) => m.key === '/product') ?? null);
</script>

<template>
  <div class="flex h-screen overflow-hidden">
    <SideNav
      :menus="menus"
      :active-key="openKey"
      @item-enter="openCard"
      @item-leave="scheduleClose"
      @item-click="handleItemClick"
    />

    <NavHoverCard
      v-if="openMenu"
      :menu="openMenu"
      :anchor="anchorEl"
      :permissions="permissions"
      @go="go"
      @mouseenter="cancelClose"
      @mouseleave="scheduleClose"
    />

    <div class="flex flex-1 min-h-0 flex-col overflow-hidden">
      <header
        class="bg-white h-[56px] flex-none flex justify-end items-center px-[24px] border-b border-[#f0f0f0]"
      >
        <UserDropdown />
      </header>
      <main class="flex flex-1 min-h-0 overflow-hidden">
        <RouterView />
      </main>
    </div>
  </div>
</template>
