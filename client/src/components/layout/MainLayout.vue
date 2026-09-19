<script setup lang="ts">
import { useAuthStore } from '@/store/auth';
import { useTabbarStore } from '@/store/tabbar';
import { MENU } from '@/config/menu';
import SideNav from './SideNav.vue';
import NavHoverCard from './NavHoverCard.vue';
import UserDropdown from './UserDropdown.vue';
import TabBar from './TabBar.vue';
defineOptions({ name: 'MainLayout' });

/** 悬浮卡片在鼠标离开 item/卡片后延迟关闭的毫秒数（给"跨过缝隙"留时间） */
const CLOSE_DELAY_MS = 120;
/** 轨迹采样窗口：取这段时间内的位移判断鼠标是"沿侧栏浏览"还是"斜向移向卡片" */
const TRAJECTORY_WINDOW_MS = 150;
/** 采样窗口内向右位移超过该值视为"正移向卡片"（卡片在侧栏右侧，纵向浏览不会持续向右） */
const TOWARD_CARD_THRESHOLD_PX = 10;

/** 主布局：侧边栏 + 悬浮导航卡片 + 顶栏用户区 + 页签栏 + 内容出口 */
const router = useRouter();
const route = useRoute();
const store = useAuthStore();
const tabbar = useTabbarStore();

const permissions = computed(() => store.user?.permissions ?? []);
const menus = computed(() => MENU.filter((m) => permissions.value.includes(m.permission)));

/** 当前展开悬浮卡片的菜单 key + 触发的菜单项元素（卡片按它对齐并跟随窗口缩放/侧栏滚动） */
const openKey = ref<string | null>(null);
const anchorEl = shallowRef<HTMLElement | null>(null);
/** 指针当前停留的侧栏项（item-enter/item-leave 维护） */
let hoverItem: { key: string; el: HTMLElement } | null = null;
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
function applyOpen(key: string, el: HTMLElement) {
  openKey.value = key;
  anchorEl.value = el;
}
function applyClose() {
  openKey.value = null;
  anchorEl.value = null;
}

// ---- hover-intent（Amazon 菜单栏同款思路）：斜向去卡片必经相邻 item，
// 若 item-enter 立即切换，卡片会闪变成路过项。因此切换不由 enter 决定，
// 而是在 mousemove 里持续按轨迹评估：轨迹朝向卡片（横向右移）→ 维持当前卡片；
// 轨迹变成纵向浏览 → 立即切到指针所在的项。无计时器、无等待，意图即判即生效。
let trail: { t: number; x: number; y: number }[] = [];
/** 采样窗口内横向位移是否明显向右（卡片方向） */
function isMovingTowardCard(): boolean {
  const first = trail[0];
  const last = trail[trail.length - 1];
  if (!first || !last) return false;
  return last.x - first.x > TOWARD_CARD_THRESHOLD_PX;
}
function onPointerMove(e: MouseEvent) {
  if (openKey.value === null) {
    trail.length = 0;
    return;
  }
  const now = performance.now();
  trail.push({ t: now, x: e.clientX, y: e.clientY });
  while (trail.length > 2 && now - trail[0]!.t > TRAJECTORY_WINDOW_MS) trail.shift();
  // 指针悬在"非当前展开"的侧栏项上时持续评估：浏览（非朝卡片）即切换，朝卡片则维持
  if (hoverItem && hoverItem.key !== openKey.value && !isMovingTowardCard()) {
    applyOpen(hoverItem.key, hoverItem.el);
  }
}

// 位置计算全部在 NavHoverCard 内部（需实测自身高度），父级只提供锚点；
// 直达菜单（首页）不弹卡片，悬停即收起已打开的卡片
function openCard(key: string, el: HTMLElement) {
  hoverItem = { key, el };
  cancelClose();
  if (menus.value.find((m) => m.key === key)?.direct) {
    applyClose();
    return;
  }
  // 无卡片（首次悬停）、回到当前项、或进入瞬间即为纵向浏览：立即切换；
  // 正斜向移向卡片时不切，交由 onPointerMove 持续评估（改纵向浏览的瞬间即切）
  if (openKey.value === null || key === openKey.value || !isMovingTowardCard()) {
    applyOpen(key, el);
  }
}

/** 鼠标进入卡片：取消关闭计时（斜向路径已成功抵达卡片） */
function onCardEnter() {
  cancelClose();
}

/** 鼠标离开侧栏 item：指针不再位于任何菜单项上 */
function onItemLeave() {
  hoverItem = null;
  scheduleClose();
}

onMounted(() => {
  document.addEventListener('mousemove', onPointerMove, { passive: true });
});
onBeforeUnmount(() => {
  document.removeEventListener('mousemove', onPointerMove);
  clearTimeout(closeTimer);
});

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
  <div class="flex h-screen flex-col overflow-hidden">
    <!-- 顶栏全宽：logo + 产品名（左）/ 用户区（右），样式对齐智慧记式布局 -->
    <header
      class="flex h-[64px] flex-none items-center justify-between bg-[#e7eef6] px-[20px]"
    >
      <div class="flex select-none items-center gap-[10px]">
        <span
          class="flex h-[36px] w-[36px] items-center justify-center rounded-[10px] bg-[#1677ff] text-[15px] font-bold text-white"
        >
          BP
        </span>
        <span class="text-[17px] font-semibold tracking-[0.5px] text-black/88"
          >进销存管理系统</span
        >
      </div>
      <user-dropdown />
    </header>

    <div class="flex min-h-0 flex-1">
      <side-nav
        :menus="menus"
        :active-key="openKey"
        @item-enter="openCard"
        @item-leave="onItemLeave"
        @item-click="handleItemClick"
      />

      <nav-hover-card
        v-if="openMenu"
        :menu="openMenu"
        :anchor="anchorEl"
        :permissions="permissions"
        @go="go"
        @mouseenter="onCardEnter"
        @mouseleave="scheduleClose"
      />

      <div
        class="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#e7eef6] pr-[16px] pb-[10px]"
      >
        <tab-bar />
        <!-- 不加 overflow-hidden：FormShell 的滚动条轨道要悬挂到卡片右侧灰缝里（railInset 负值），
             卡片自身裁剪会把出界 rail 裁掉；圆角由 main 自身背景呈现不受影响，各页溢出由页内
             滚动容器自持（ListShell/DataTable/EntryTable wrap），最外层布局根仍有 overflow-hidden 兜底 -->
        <main class="mt-[8px] flex min-h-0 flex-1 rounded-[3px] bg-white">
          <router-view v-slot="{ Component }">
            <keep-alive :include="tabbar.cachedNames">
              <component :is="Component" :key="route.fullPath" />
            </keep-alive>
          </router-view>
        </main>
      </div>
    </div>
  </div>
</template>
