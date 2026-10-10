<script setup lang="ts">
import { ref, watch } from 'vue';
import { NDropdown } from 'naive-ui';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { useTabbarStore, type TabRecord } from '@/store/tabbar';
import { useTabbarContextMenu } from './use-tabbar-context-menu';
import { useTabbarPan } from './use-tabbar-pan';
defineOptions({ name: 'AppTabBar' });

/**
 * 页签栏（浏览器式多标签）：打开页面即建签、已开跳转、KeepAlive 保活。
 * 缓存契约见 store/tabbar.ts —— 路由 name = 页面组件 defineOptions name = 缓存钥匙。
 * 交互：单击跳转 / × 关闭（激活签关闭后按 MRU 访问序回上一个访问的签，空序退化右邻→左邻）/
 * 拖拽换位（首页钉死首位）/ 右键卡片（关闭当前、关闭其他、全部关闭）；激活签变化自动滚入视野。
 * 行为件：溢出横移手势 use-tabbar-pan、右键菜单 use-tabbar-context-menu（同目录）。
 * 状态与持久化全在 tabbar store，这里只做展示与业务接线。
 */
const router = useRouter();
const route = useRoute();
const store = useTabbarStore();

// ---- 溢出横移手势（pointer pan + wheel）：行为件见 use-tabbar-pan.ts ----
const stripRef = ref<HTMLElement | null>(null);
const { panning, onPanPointerdown, onPanPointermove, endPan, onClickCapture, onDragstartCapture, onWheel } =
  useTabbarPan(stripRef);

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

// 打开页面即建签 / 已开跳转；flush post = DOM 更新后再滚动。
// immediate 首次同步执行，必须放在 stripRef 声明之后（否则 TDZ）
watch(
  () => route.fullPath,
  () => {
    store.openTab(route);
    scrollActiveIntoView();
  },
  { immediate: true, flush: 'post' },
);

// ---- 右键菜单（动作分发在 use-tabbar-context-menu）："关闭当前"复用下方 close 的 MRU 跳转 ----
const { menu, options: contextOptions, open: openContextMenu, select, onClickoutside, onUpdateShow } =
  useTabbarContextMenu(close);

// ---- 关闭：激活签关闭后由 store 给出 MRU 目标（从哪来回哪去，空序退化位置邻接）并跳转 ----
function close(tab: TabRecord) {
  const next = store.closeTab(tab.fullPath);
  if (next) void router.push(next.fullPath);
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
  <!-- 岛头模式（2026-10-05 单岛结构）：不再是一张独立浮岛卡，而是主岛的头——去自带
       border/shadow/rounded-lg，换成 border-b 弱线与内容一体（浏览器/VS Code 页签同构，
       消除两卡间的灰河分离感）；顶部圆角自持 rounded-t-inner-xl（嵌岛 14px 内径）。
       页签仍是 shadcn 扁平药丸：激活/悬停 = bg-primary/10 + 主色文字（与侧栏同一 accent 语言）。
       纵向呼吸白（2026-10-05 用户走查"太挤"定稿）：条 48 / 药丸 32 = 上下各 8px——shadcn
       TabsList/Vercel 页签行的从容档（原 44/32 的 6px 偏紧，8px 有呼吸不空旷） -->
  <div class="flex h-[48px] flex-none items-center rounded-t-inner-xl border-b border-line-weak bg-surface px-2.5">
    <div
      ref="stripRef"
      class="relative flex min-w-0 flex-1 items-center gap-1 overflow-x-auto select-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      :class="panning ? 'cursor-grabbing' : undefined"
      @pointerdown="onPanPointerdown"
      @pointermove="onPanPointermove"
      @pointerup="endPan"
      @pointerleave="endPan"
      @click.capture="onClickCapture"
      @dragstart.capture="onDragstartCapture"
      @wheel.prevent="onWheel"
    >
      <div
        v-for="(tab, index) in store.tabs"
        :key="tab.fullPath"
        draggable="true"
        :data-active="tab.fullPath === route.fullPath ? 'true' : 'false'"
        class="flex h-[32px] flex-none cursor-pointer items-center gap-2 rounded-md px-[14px] text-base select-none"
        :class="
          tab.fullPath === route.fullPath
            ? 'bg-primary/10 font-medium text-primary'
            : 'text-weak hover:bg-primary/10 hover:text-primary'
        "
        :title="tab.title"
        @click="tab.fullPath !== route.fullPath && router.push(tab.fullPath)"
        @contextmenu.prevent="openContextMenu($event, tab)"
        @dragstart="onDragStart(index, $event)"
        @dragover.prevent="onDragOver(index)"
        @dragend="onDragEnd"
      >
        <ui-icon
          v-if="index === 0"
          name="home"
          :size="14"
        />
        <span class="max-w-[160px] truncate">{{ tab.title }}</span>
        <span
          v-if="tab.closable"
          role="button"
          aria-label="关闭页签"
          class="flex h-[18px] w-[18px] items-center justify-center rounded-xs text-faint hover:bg-surface-shade-strong hover:text-sub"
          @click.stop="close(tab)"
        >
          <ui-icon
            name="x"
            :size="12"
          />
        </span>
      </div>
    </div>

    <n-dropdown
      trigger="manual"
      placement="bottom-start"
      :show="menu.show"
      :x="menu.x"
      :y="menu.y"
      :options="contextOptions"
      @select="select"
      @clickoutside="onClickoutside"
      @update:show="onUpdateShow"
    />
  </div>
</template>
