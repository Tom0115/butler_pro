<script setup lang="ts">
import { NButton, NDropdown } from 'naive-ui';
import type { DropdownOption } from 'naive-ui';
import AppIcon from '@/components/app-icon/AppIcon.vue';
import { cacheNameOf, useTabbarStore, type TabRecord } from '@/store/tabbar';
defineOptions({ name: 'TabBar' });

/**
 * 页签栏（浏览器式多标签）：打开页面即建签、已开跳转、KeepAlive 保活。
 * 缓存契约见 store/tabbar.ts —— 路由 name = 页面组件 defineOptions name = 缓存钥匙。
 * 交互：单击跳转 / × 关闭（激活签关闭后就近跳转）/ 拖拽换位（首页钉死首位）/
 * 右键卡片（关闭当前、关闭其他、全部关闭）；右端按钮刷新当前页（逐出缓存 + /redirect 中转重进）。
 * 横向移动：页签溢出时按住鼠标水平拖动即可横移整条（无滚动条；pan 吞掉换位 dragstart，
 * 未溢出时不进入 pan、换位照常）；滚轮也可横移；激活签变化自动滚入视野。
 * 状态与持久化全在 tabbar store，这里只做展示与交互。
 */
const router = useRouter();
const route = useRoute();
const store = useTabbarStore();

// ---- 横向拖动（pan）：按住左键水平拖动整条页签；仅在溢出时启用 ----
const stripRef = ref<HTMLElement | null>(null);
const panning = ref(false);
let panStart: { x: number; scrollLeft: number } | null = null;
let panIntent = false;
let didPan = false;

function onStripPointerdown(e: PointerEvent) {
  if (e.button !== 0) return;
  didPan = false;
  panIntent = false;
  const el = stripRef.value;
  panStart = el ? { x: e.clientX, scrollLeft: el.scrollLeft } : null;
}
function onStripPointermove(e: PointerEvent) {
  if (!panStart) return;
  const el = stripRef.value;
  if (!el) return;
  const dx = e.clientX - panStart.x;
  if (!panIntent && Math.abs(dx) <= 4) return; // 位移阈值：小于则视为点击
  if (el.scrollWidth <= el.clientWidth) return; // 未溢出：不进 pan，保留换位拖拽
  if (!panIntent) {
    panIntent = true;
    panning.value = true;
  }
  el.scrollLeft = panStart.scrollLeft - dx;
}
function endPan() {
  if (panIntent) didPan = true; // pan 结束后的 click 是拖动残留，须吞掉
  panStart = null;
  panIntent = false;
  panning.value = false;
}
function onStripClickCapture(e: MouseEvent) {
  if (didPan) {
    e.stopPropagation();
    e.preventDefault();
    didPan = false;
  }
}
// pan 优先于换位拖拽：溢出状态下拖动被判定为 pan 时取消原生 dragstart
function onStripDragstart(e: DragEvent) {
  if (panIntent) {
    e.preventDefault();
    e.stopPropagation();
  }
}
function onWheel(e: WheelEvent) {
  const el = stripRef.value;
  if (!el || el.scrollWidth <= el.clientWidth) return;
  el.scrollLeft += Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
}
function scrollActiveIntoView() {
  // 直接计算并设置 scrollLeft（本环境 scrollIntoView 会被布局抖动吞掉，pan 同款手段实测可靠）
  const el = stripRef.value;
  const active = el?.querySelector<HTMLElement>('[data-active="true"]');
  if (!el || !active) return;
  const left = active.offsetLeft;
  const right = left + active.offsetWidth;
  if (left < el.scrollLeft) el.scrollLeft = left;
  else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
}

// 打开页面即建签 / 已开跳转（含刷新页后的重新入签）；flush post = DOM 更新后再滚动。
// immediate 首次同步执行，必须放在 stripRef 等声明之后（否则 TDZ）
watch(
  () => route.fullPath,
  () => {
    store.openTab(route);
    scrollActiveIntoView();
  },
  { immediate: true, flush: 'post' },
);

// ---- 右键卡片：记录锚点与目标签，manual 模式由 x/y 定位 ----
const ctx = reactive<{ show: boolean; x: number; y: number; fullPath: string }>({
  show: false,
  x: 0,
  y: 0,
  fullPath: '',
});

const CTX_ACTIONS: DropdownOption[] = [
  { label: '关闭当前', key: 'close-current' },
  { label: '关闭其他', key: 'close-others' },
  { label: '全部关闭', key: 'close-all' },
];

function onContextMenu(e: MouseEvent, tab: TabRecord) {
  ctx.x = e.clientX;
  ctx.y = e.clientY;
  ctx.fullPath = tab.fullPath;
  ctx.show = true;
}
function onContextSelect(key: string | number) {
  ctx.show = false;
  const target = store.tabs.find((t) => t.fullPath === ctx.fullPath);
  if (key === 'close-current' && target?.closable) {
    close(target);
  } else if (key === 'close-others') {
    store.closeOthers(ctx.fullPath);
    // 当前路由不在保留集合时跳到目标签
    if (ctx.fullPath !== route.fullPath) void router.push(ctx.fullPath);
  } else if (key === 'close-all') {
    store.closeAll();
    if (store.tabs.every((t) => t.fullPath !== route.fullPath)) void router.push('/');
  }
}

// ---- 关闭：激活签关闭后由 store 给出就近目标并跳转 ----
function close(tab: TabRecord) {
  const next = store.closeTab(tab.fullPath);
  if (next) void router.push(next.fullPath);
}

// ---- 刷新当前页：逐出缓存 → /redirect 中转立即 replace 回原路径 → 重挂载且重新入缓存 ----
function refreshCurrent() {
  if (route.meta.hideTab) return;
  const cacheName = cacheNameOf(route);
  if (!cacheName) return;
  store.evict(cacheName);
  // 字符串形式让 vue-router 一并解析 query（对象形式的 path 不会拆 query）
  void router.replace(`/redirect${route.fullPath}`);
}

// ---- 拖拽换位：跨过相邻签即实时换位，首页（index 0）钉死 ----
const dragIndex = ref<number | null>(null);
function onDragStart(index: number, e: DragEvent) {
  dragIndex.value = index;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  }
}
function onDragOver(index: number) {
  if (dragIndex.value == null || dragIndex.value === index) return;
  store.moveTab(dragIndex.value, index);
  dragIndex.value = index;
}
function onDragEnd() {
  dragIndex.value = null;
}
</script>

<template>
  <div class="flex h-[40px] flex-none items-center gap-[4px] rounded-[3px] bg-white px-[10px] overflow-hidden">
    <div
      ref="stripRef"
      class="relative flex min-w-0 flex-1 items-center gap-[6px] overflow-x-auto select-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      :class="panning ? 'cursor-grabbing' : undefined"
      @pointerdown="onStripPointerdown"
      @pointermove="onStripPointermove"
      @pointerup="endPan"
      @pointerleave="endPan"
      @click.capture="onStripClickCapture"
      @dragstart.capture="onStripDragstart"
      @wheel.prevent="onWheel"
    >
      <div
        v-for="(tab, index) in store.tabs"
        :key="tab.fullPath"
        draggable="true"
        :data-active="tab.fullPath === route.fullPath ? 'true' : 'false'"
        class="group flex h-[30px] flex-none cursor-pointer items-center gap-[6px] rounded-[6px] px-[12px] text-[13px] select-none"
        :class="
          tab.fullPath === route.fullPath
            ? 'bg-[#e8edf3] font-medium text-black/88'
            : 'text-black/60 hover:bg-black/5'
        "
        :title="tab.title"
        @click="tab.fullPath !== route.fullPath && router.push(tab.fullPath)"
        @contextmenu.prevent="onContextMenu($event, tab)"
        @dragstart="onDragStart(index, $event)"
        @dragover.prevent="onDragOver(index)"
        @dragend="onDragEnd"
      >
        <app-icon
          v-if="index === 0"
          name="home"
          :size="13"
        />
        <span class="max-w-[160px] truncate">{{ tab.title }}</span>
        <span
          v-if="tab.closable"
          role="button"
          aria-label="关闭页签"
          class="flex h-[16px] w-[16px] items-center justify-center rounded-[3px] text-black/40 hover:bg-black/10 hover:text-black/88"
          @click.stop="close(tab)"
        >
          <app-icon
            name="x"
            :size="11"
          />
        </span>
      </div>
    </div>
    <n-button
      quaternary
      size="tiny"
      title="刷新当前页"
      @click="refreshCurrent"
    >
      <template #icon>
        <app-icon
          name="refresh"
          :size="14"
        />
      </template>
    </n-button>

    <n-dropdown
      trigger="manual"
      placement="bottom-start"
      :show="ctx.show"
      :x="ctx.x"
      :y="ctx.y"
      :options="CTX_ACTIONS"
      @select="onContextSelect"
      @clickoutside="ctx.show = false"
      @update:show="(v: boolean) => (ctx.show = v)"
    />
  </div>
</template>
