<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../../store/auth';
import { MENU } from '../../config/menu';
import SideNav from './side-nav.vue';
import NavHoverCard from './nav-hover-card.vue';
import UserDropdown from './user-dropdown.vue';

/** 悬浮卡片在鼠标离开 item/卡片后延迟关闭的毫秒数（给"跨过缝隙"留时间） */
const CLOSE_DELAY_MS = 120;

/** 主布局：侧边栏 + 悬浮导航卡片 + 顶栏用户区 + 内容出口 */
const route = useRoute();
const router = useRouter();
const store = useAuthStore();

const permissions = computed(() => store.user?.permissions ?? []);
const menus = computed(() => MENU.filter((m) => permissions.value.includes(m.permission)));

/** 当前展开悬浮卡片的菜单 key + 卡片垂直位置（随触发 item 对齐） */
const openKey = ref<string | null>(null);
const cardTop = ref(0);
let closeTimer: ReturnType<typeof setTimeout> | undefined;

function cancelClose() {
  clearTimeout(closeTimer);
}
function scheduleClose() {
  cancelClose();
  closeTimer = setTimeout(() => {
    openKey.value = null;
  }, CLOSE_DELAY_MS);
}

function openCard(key: string, el: HTMLElement) {
  cancelClose();
  openKey.value = key;
  const rect = el.getBoundingClientRect();
  const maxTop = window.innerHeight - 420 > 12 ? window.innerHeight - 420 : 12;
  cardTop.value = Math.min(Math.max(rect.top - 16, 12), maxTop);
}

function go(path: string) {
  openKey.value = null;
  void router.push(path);
}

function defaultPath(key: string): string | null {
  const def = menus.value.find((m) => m.key === key);
  if (!def) return null;
  for (const mod of def.modules) {
    for (const action of mod.actions) {
      if (!action.permission || permissions.value.includes(action.permission)) {
        return action.path;
      }
    }
  }
  return null;
}

function handleItemClick(key: string) {
  const path = defaultPath(key);
  if (path) go(path);
}

const openMenu = computed(() => menus.value.find((m) => m.key === openKey.value) ?? null);
</script>

<template>
  <div style="display: flex; height: 100vh; overflow: hidden">
    <SideNav
      :menus="menus"
      :pathname="route.path"
      @item-enter="openCard"
      @item-leave="scheduleClose"
      @item-click="handleItemClick"
    />

    <NavHoverCard
      v-if="openMenu"
      :menu="openMenu"
      :top="cardTop"
      :permissions="permissions"
      @go="go"
      @mouseenter="cancelClose"
      @mouseleave="scheduleClose"
    />

    <div style="flex: 1; display: flex; flex-direction: column; overflow: hidden; min-width: 0">
      <header
        style="
          background: #fff;
          height: 64px;
          flex: none;
          display: flex;
          justify-content: flex-end;
          align-items: center;
          padding: 0 24px;
          border-bottom: 1px solid #f0f0f0;
        "
      >
        <UserDropdown />
      </header>
      <main style="margin: 16px; overflow: auto; flex: 1; min-height: 0">
        <RouterView />
      </main>
    </div>
  </div>
</template>
