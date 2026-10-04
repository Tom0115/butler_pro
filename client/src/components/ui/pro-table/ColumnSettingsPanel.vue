<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NButton, NCheckbox, NDropdown, NPopover, NScrollbar } from 'naive-ui';
import type { DropdownOption } from 'naive-ui';
import { VueDraggable } from 'vue-draggable-plus';
import type { MoveEvent } from 'sortablejs';
import UiIcon from '../ui-icon/UiIcon.vue';
import type { ProColumn } from './types';

defineOptions({ name: 'ProColumnSettingsPanel' });

// 「配置展示列」面板：入口闪电按钮 + 显隐勾选 + 行拖拽调序 + 固定列（左/右/取消，antd 范式）。
// 视图与面板本地拖拽逻辑在本组件；数据面（显隐/顺序/固定/持久化/重置）在引擎，
// 经 props（列清单 + 隐藏集 + 默认态）与 emits（toggle/order/reset/pin）对接。
// 固定列在面板中不可拖（钉在分区头尾，与"位置墙"同处理）；未固定列拖拽不得跨过固定列
export interface PanelColumn {
  col: ProColumn;
  pinned: 'start' | 'end' | false;
}

const props = defineProps<{
  // 展示顺序的全部列（含隐藏列；固定列已在头尾分区）
  columns: PanelColumn[];
  // 当前隐藏列 key 集合
  hiddenKeys: ReadonlySet<string>;
  // 是否处于默认展示集（重置按钮禁用态的依据）
  isAtDefault: boolean;
}>();

const emit = defineEmits<{
  toggle: [key: string];
  order: [keys: string[]];
  reset: [];
  pin: [key: string, pos: 'start' | 'end' | null];
}>();

// ---------------- 勾选谓词 ----------------

// hideable:false 的列恒显（面板中列出但禁用勾选）
function isHideable(col: ProColumn): boolean {
  return col.hideable !== false;
}

function isHidden(key: string): boolean {
  return props.hiddenKeys.has(key);
}

// 唯一可见列（隐藏集变化时渲染期重算一次；null = 可见列多于一个）——唯一可见列禁用其
// checkbox，保证至少一列可见
const lastVisibleKey = computed(() => {
  const visible = props.columns.filter((c) => !props.hiddenKeys.has(c.col.key));
  return visible.length === 1 ? visible[0]!.col.key : null;
});

function isLastVisible(col: ProColumn): boolean {
  return lastVisibleKey.value === col.key;
}

// ---------------- 面板列表同步与拖拽 ----------------

// movable:false 或已固定的列不可拖（固定列钉在分区头尾，重排会破坏分区语义）
function isMovable(item: PanelColumn): boolean {
  return item.col.movable !== false && item.pinned === false;
}

// 面板行拖拽（vue-draggable-plus / SortableJS）：手柄发起，拖拽中 SortableJS 直接搬 DOM 做
// 预览（不进 Vue 状态），松手由封装先还原 DOM 再回写 panelList（v-model），@update 提交一次
// 重排；墙（movable:false / 固定列）由 @move 谓词钳制（canDragTo）。
// forceFallback + fallbackOnBody：触屏可拖；跟随指针的克隆挂 body——克隆拿不到面板子树的
// --pt-* 变量（pitfalls ㉛），样式用字面量（见样式区 .is-drag-clone）
const panelList = ref<PanelColumn[]>([]);
watch(
  () => props.columns,
  (cols) => {
    panelList.value = [...cols];
  },
  { immediate: true },
);

// 提交用事件负载（不能读 panelList——与 v-model 的赋值器同监听一个事件，执行顺序不保证赋值先行）
function onPanelOrderChange(list: PanelColumn[]) {
  emit('order', list.map((c) => c.col.key));
}

// 拖拽落点校验：from→to 区间内不得有不可拖列（位置墙/固定列，分段重排）。读 props.columns
//（= 父组件的有效顺序）而非 panelList——@move 时 v-model 尚未提交，前者无时序疑虑
function canDragTo(key: string, to: number): boolean {
  const list = props.columns;
  const from = list.findIndex((c) => c.col.key === key);
  if (from < 0 || to < 0 || to >= list.length) return false;
  for (let i = Math.min(from, to); i < Math.max(from, to); i++) {
    if (!isMovable(list[i]!)) return false;
  }
  return true;
}

// SortableJS move 谓词：返回 false 阻止本次换位——按"插到 related 前/后"模拟目标位置，
// 与拖拽起点之间隔着不可拖列即拒绝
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

// ---------------- 固定列菜单 ----------------

function pinOptions(item: PanelColumn): DropdownOption[] {
  return [
    { label: '固定在左侧', key: 'start', disabled: item.pinned === 'start' },
    { label: '固定在右侧', key: 'end', disabled: item.pinned === 'end' },
    { type: 'divider', key: 'pin-divider' },
    { label: '取消固定', key: 'none', disabled: item.pinned === false },
  ];
}

function onPinSelect(item: PanelColumn, key: string | number) {
  if (key === 'start') emit('pin', item.col.key, 'start');
  else if (key === 'end') emit('pin', item.col.key, 'end');
  else if (key === 'none') emit('pin', item.col.key, null);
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
           松手才提交重排；不可拖列（movable:false / 已固定）是位置墙——filter 禁拖自身，
           @move 谓词禁其他列跨过。naive 渲染的 DOM 不带本组件 scoped 属性（scopeId 不穿透其
           双层封装），样式一律走 attrs（class/style 落根）+ 声明式 props，勿写 scoped 规则；
           rail 负偏移 = 画到列表右缘外、落进弹层内边距区，不压行内容（pitfalls ㉖ 同款思路） -->
      <n-scrollbar
        class="col-settings-list"
        style="min-width: 148px; max-height: 280px; overflow: visible"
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
            v-for="item in panelList"
            :key="item.col.key"
            class="col-settings-row"
            :class="{ 'is-wall': !isMovable(item) }"
            :data-key="item.col.key"
          >
            <button
              v-if="isMovable(item)"
              type="button"
              class="drag-handle"
              :aria-label="`调整「${item.col.title}」列位置（拖拽）`"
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
              :checked="!isHidden(item.col.key)"
              :disabled="!isHideable(item.col) || isLastVisible(item.col)"
              @update:checked="() => emit('toggle', item.col.key)"
            >
              {{ item.col.title }}
            </n-checkbox>
            <!-- 固定列入口（antd 范式：固定到左/右侧/取消）。entry 形态由皮肤不渲染本入口 -->
            <n-dropdown
              trigger="click"
              :options="pinOptions(item)"
              @select="(key: string | number) => onPinSelect(item, key)"
            >
              <n-button
                text
                size="tiny"
                class="pin-btn"
                :class="{ 'is-pinned': item.pinned !== false }"
                :aria-label="`固定「${item.col.title}」列`"
                :title="item.pinned === 'start' ? '已固定在左侧' : item.pinned === 'end' ? '已固定在右侧' : '固定列'"
              >
                <ui-icon
                  :name="item.pinned === false ? 'pin-off' : 'pin'"
                  :size="12"
                />
              </n-button>
            </n-dropdown>
          </div>
        </vue-draggable>
      </n-scrollbar>
    </div>
  </n-popover>
</template>

<style scoped>
/* --pt-* 变量在本组件自持声明、两处兜齐：入口按钮在宿主表格子树内（popover trigger 不
   teleport），面板内容 teleport 到 body——两处都拿不到对方子树的变量继承链（pitfalls ㉛），
   各自声明一份（主色/高亮浅蓝接全局 token，中性色字面量）。皮肤新增表格 token 时无需顾及本面板 */
.col-settings {
  --pt-primary: var(--color-primary, #18181b);
  --pt-text-weak: rgba(0, 0, 0, 0.45);
}

.col-settings-panel {
  --pt-border: #e8e8e8;
  --pt-primary: var(--color-primary, #18181b);
  --pt-highlight-bg: var(--color-primary-bg, #f4f4f5);
  --pt-text: rgba(0, 0, 0, 0.88);
  --pt-text-weak: rgba(0, 0, 0, 0.45);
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
  color: var(--pt-text-weak);
  cursor: pointer;
}

.col-settings:hover {
  color: var(--pt-primary);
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
  border-bottom: 1px solid var(--pt-border);
  font-weight: 500;
  color: var(--pt-text);
}

/* 面板行：拖拽手柄 + 显隐复选框 + 固定入口；拖拽中的行不隐藏——半透明 + 主色浅底随落点游走
   （自身即落位指示） */
.col-settings-row {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px 4px;
  border-radius: 3px;
}

.col-settings-row .n-checkbox {
  flex: 1;
  min-width: 0;
}

/* 拖拽的三个 SortableJS 态（行元素与克隆都带 scoped 属性，选择器照常命中）：
   - is-drop-slot = 列表内被拖行（落位指示）：半透明 + 主色浅底
   - is-chosen = 手柄按下：仅光标语义
   - is-drag-clone = 跟随指针的克隆：挂在 body 上，拿不到面板子树的 --pt-* 变量继承链
    （pitfalls ㉛），颜色用字面量 */
.col-settings-row.is-drop-slot {
  opacity: 0.55;
  background: var(--pt-highlight-bg);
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
  color: var(--pt-text-weak);
  cursor: grab;
}

.drag-handle:hover,
.drag-handle:focus-visible {
  color: var(--pt-primary);
}

.drag-handle:active {
  cursor: grabbing;
}

/* 位置墙（movable:false / 已固定列）的占位手柄：不可交互，仅保行首对齐 */
.drag-handle.is-placeholder {
  pointer-events: none;
  opacity: 0.25;
}

/* 固定列入口：未固定时弱色（hover 才亮），已固定主色常显 */
.pin-btn {
  color: var(--pt-text-weak);
}

.pin-btn.is-pinned {
  color: var(--pt-primary);
}

.pin-btn:hover {
  color: var(--pt-primary);
}
</style>
