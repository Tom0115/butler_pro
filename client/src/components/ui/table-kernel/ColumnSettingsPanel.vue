<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NButton, NCheckbox, NPopover, NScrollbar } from 'naive-ui';
import { VueDraggable } from 'vue-draggable-plus';
import type { MoveEvent } from 'sortablejs';
import UiIcon from '../ui-icon/UiIcon.vue';
import type { KernelColumn } from './types';

defineOptions({ name: 'ColumnSettingsPanel' });

// 「配置展示列」面板（表格内核件，EntryTable / DisplayTable 共用）：入口闪电按钮 + 显隐勾选 +
// 行拖拽调序。视图与面板本地拖拽逻辑在本组件；数据面（hiddenKeys/orderKeys/持久化/重置）在
// useColumnSettings，经 props（有序全列 + 隐藏集 + 默认态）与 emits（toggle/order/reset）对接
const props = defineProps<{
  // 有效顺序的全部列（含隐藏列）——面板按此顺序列出
  columns: KernelColumn[];
  // 当前隐藏列 key 集合
  hiddenKeys: ReadonlySet<string>;
  // 是否处于默认展示集（重置按钮禁用态的依据）
  isAtDefault: boolean;
}>();

const emit = defineEmits<{
  toggle: [key: string];
  order: [keys: string[]];
  reset: [];
}>();

// ---------------- 勾选谓词 ----------------

// hideable:false 的列恒显（面板中列出但禁用勾选）
function isHideable(col: KernelColumn): boolean {
  return col.hideable !== false;
}

function isHidden(key: string): boolean {
  return props.hiddenKeys.has(key);
}

// 唯一可见列的 key（隐藏集变化时渲染期重算一次；null = 可见列多于一个）——
// 唯一可见列禁用其 checkbox，保证至少一列可见
const lastVisibleKey = computed(() => {
  const visible = props.columns.filter((c) => !props.hiddenKeys.has(c.key));
  return visible.length === 1 ? visible[0]!.key : null;
});

function isLastVisible(col: KernelColumn): boolean {
  return lastVisibleKey.value === col.key;
}

// ---------------- 面板列表同步与拖拽 ----------------

// movable:false 的列是位置墙：自身无手柄不可拖（其他列跨过它由 @move 谓词钳制，见 canDragTo）
function isMovable(col: KernelColumn): boolean {
  return col.movable !== false;
}

// 面板行拖拽（vue-draggable-plus / SortableJS）：手柄发起，拖拽中 SortableJS 直接搬 DOM 做预览
// （不进 Vue 状态），松手由封装先还原 DOM 再回写 panelList（v-model），@update 提交一次重排；
// 墙（movable:false）由 @move 谓词钳制（canDragTo）
// forceFallback + fallbackOnBody：触屏可拖；跟随指针的克隆挂 body——克隆拿不到面板子树的 --tk-*
// 变量（pitfalls ㉛），样式用字面量（见样式区 .is-drag-clone）
const panelList = ref<KernelColumn[]>([]);
watch(
  () => props.columns,
  (cols) => {
    panelList.value = [...cols];
  },
  { immediate: true },
);

// 提交用事件负载（不能读 panelList——与 v-model 的赋值器同监听一个事件，执行顺序不保证赋值先行）
function onPanelOrderChange(list: KernelColumn[]) {
  emit('order', list.map((c) => c.key));
}

// 拖拽落点校验（"位置墙"）：from→to 区间内不得有 movable:false 的列（分段重排）。
// 读 props.columns（= 父组件的有效顺序）而非 panelList——@move 时 v-model 尚未提交，前者无时序疑虑
function canDragTo(key: string, to: number): boolean {
  const list = props.columns;
  const from = list.findIndex((c) => c.key === key);
  if (from < 0 || to < 0 || to >= list.length) return false;
  for (let i = Math.min(from, to); i < Math.max(from, to); i++) {
    if (list[i]!.movable === false) return false;
  }
  return true;
}

// SortableJS move 谓词：返回 false 阻止本次换位——按"插到 related 前/后"模拟目标位置，
// 与拖拽起点之间隔着墙（movable:false）即拒绝
function onPanelMove(evt: MoveEvent): boolean {
  const key = evt.dragged?.dataset.key;
  const related = evt.related?.dataset.key;
  if (!key || !related || !evt.from) return true;
  const keys = Array.from(evt.from.children)
    .map((el) => (el as HTMLElement).dataset.key)
    .filter((v): v is string => !!v);
  // cut：本次 move 的目标插入位（related 前/后）；at：剔除被拖列后、插入点之前的元素数，
  // 即"接受本次换位"后被拖列在新顺序中的下标
  const cut = keys.indexOf(related) + (evt.willInsertAfter ? 1 : 0);
  const at = keys
    .slice(0, Math.max(0, Math.min(cut, keys.length)))
    .filter((k) => k !== key).length;
  const remaining = keys.filter((k) => k !== key);
  remaining.splice(at, 0, key);
  return canDragTo(key, remaining.indexOf(key));
}
</script>

<template>
  <n-popover
    trigger="click"
    placement="bottom-start"
    :show-arrow="false"
  >
    <template #trigger>
      <n-button
        text
        class="col-settings"
        aria-label="配置展示列"
        title="配置展示列"
      >
        <ui-icon
          name="bolt"
          :size="14"
        />
      </n-button>
    </template>
    <div class="col-settings-panel">
      <div class="col-settings-head">
        <span>展示列</span>
        <n-button
          text
          type="primary"
          size="tiny"
          :disabled="isAtDefault"
          @click="emit('reset')"
        >
          重置
        </n-button>
      </div>
      <!-- 行拖拽调顺序（SortableJS）：手柄发起，拖拽中 DOM 即预览（幽灵行 = 半透明主色浅底），
           松手才提交重排；movable:false 的列是位置墙——filter 禁拖自身，@move 谓词禁其他列跨过。
           naive 渲染的 DOM 不带本组件 scoped 属性（scopeId 不穿透其双层封装），样式一律走
           attrs（class/style 落根）+ 声明式 props（vertical-rail-style），勿写 scoped 规则；
           rail 负偏移 = 画到列表右缘外、落进弹层内边距区，不压行内容（坑㉖同款思路） -->
      <n-scrollbar
        class="col-settings-list"
        style="min-width: 132px; max-height: 280px; overflow: visible"
        :size="8"
        :vertical-rail-style="{ right: '-6px' }"
      >
        <vue-draggable
          v-model="panelList"
          tag="div"
          class="col-settings-list-inner"
          style="display: flex; flex-direction: column; gap: 6px"
          handle=".drag-handle"
          filter=".is-wall"
          :prevent-on-filter="false"
          :animation="150"
          ghost-class="is-drop-slot"
          chosen-class="is-chosen"
          drag-class="is-drag-clone"
          :force-fallback="true"
          :fallback-on-body="true"
          :fallback-tolerance="3"
          :scroll="true"
          :scroll-sensitivity="20"
          :scroll-speed="6"
          @move="onPanelMove"
          @update:model-value="onPanelOrderChange"
        >
          <div
            v-for="col in panelList"
            :key="col.key"
            class="col-settings-row"
            :class="{ 'is-wall': !isMovable(col) }"
            :data-key="col.key"
          >
            <button
              v-if="isMovable(col)"
              type="button"
              class="drag-handle"
              :aria-label="`调整「${col.label}」列位置（拖拽）`"
              title="拖拽调整列位置"
            >
              <ui-icon
                name="grip-vertical"
                :size="12"
              />
            </button>
            <span
              v-else
              class="drag-handle is-placeholder"
            />
            <n-checkbox
              size="small"
              :checked="!isHidden(col.key)"
              :disabled="!isHideable(col) || isLastVisible(col)"
              @update:checked="() => emit('toggle', col.key)"
            >
              {{ col.label }}
            </n-checkbox>
          </div>
        </vue-draggable>
      </n-scrollbar>
    </div>
  </n-popover>
</template>

<style scoped>
/* --tk-*（table-kernel）变量在本组件自持声明、两处兜齐：入口按钮在宿主表格子树内（popover
   trigger 不 teleport），面板内容 teleport 到 body——两处都拿不到对方子树的变量继承链
   （pitfalls ㉛），各自声明一份（主色/高亮浅蓝接全局 token，中性色字面量）。皮肤新增表格
   token 时无需顾及本面板 */
.col-settings {
  --tk-primary: var(--color-primary, #2563eb);
  --tk-text-weak: rgba(0, 0, 0, 0.45);
}

.col-settings-panel {
  --tk-border: #e8e8e8;
  --tk-primary: var(--color-primary, #2563eb);
  --tk-highlight-bg: var(--color-primary-bg, #eff6ff);
  --tk-text: rgba(0, 0, 0, 0.88);
  --tk-text-weak: rgba(0, 0, 0, 0.45);
}

/* 配置入口：居中在序号列表头（替换 #），与行操作 ⊕⊖ 同住组件自有的序号列，
   不与任何业务列表头/拖拽手柄冲突 */
.col-settings {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--tk-text-weak);
  cursor: pointer;
}

.col-settings:hover {
  color: var(--tk-primary);
}

.col-settings-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.col-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--tk-border);
  font-weight: 500;
  color: var(--tk-text);
}

/* 面板行：拖拽手柄 + 显隐复选框；拖拽中的行不隐藏——半透明 + 主色浅底随落点游走（自身即落位指示） */
.col-settings-row {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px 4px;
  border-radius: 3px;
}

/* 拖拽的三个 SortableJS 态（行元素与克隆都带 scoped 属性，选择器照常命中）：
   - is-drop-slot = 列表内被拖行（落位指示）：半透明 + 主色浅底，在面板子树内 --tk-* 变量可用
   - is-chosen = 手柄按下：仅光标语义
   - is-drag-clone = 跟随指针的克隆：挂在 body 上，拿不到面板子树的 --tk-* 变量继承链（pitfalls ㉛），颜色用字面量 */
.col-settings-row.is-drop-slot {
  opacity: 0.55;
  background: var(--tk-highlight-bg);
}

.col-settings-row.is-chosen {
  cursor: grabbing;
}

.col-settings-row.is-drag-clone {
  background: #fff;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.16);
}

.drag-handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 16px;
  height: 22px;
  margin-left: -6px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--tk-text-weak);
  cursor: grab;
}

.drag-handle:hover,
.drag-handle:focus-visible {
  color: var(--tk-primary);
}

.drag-handle:active {
  cursor: grabbing;
}

/* 位置墙（movable:false）的占位手柄：不可交互，仅保行首对齐 */
.drag-handle.is-placeholder {
  pointer-events: none;
  opacity: 0.25;
}
</style>
