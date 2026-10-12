<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { NButton, NCheckbox, NDropdown, NInput, NPopover, NScrollbar } from 'naive-ui';
import type { DropdownOption } from 'naive-ui';
import Sortable from 'sortablejs';
import type { MoveEvent } from 'sortablejs';
import UiIcon from '../ui-icon/UiIcon.vue';
import type { ProColumn } from './types';

defineOptions({ name: 'ProColumnSettingsPanel' });

// 「配置展示列」面板（AG Grid Columns Tool Panel 三分区范式，2026-10-08 重构）：
// 固定在左侧 / 未固定 / 固定在右侧三个可见分区——分区边界即固定语义，拖列跨分区 = 固定切换。
// 视图与拖拽逻辑在本组件；数据面（显隐/顺序/固定/持久化/重置）在引擎，
// 经 props（列清单 + 隐藏集 + 默认态 + canPin 守卫谓词）与 emits 对接：
//   toggle  单列显隐（引擎含唯一可见守卫）
//   layout  三分区全量提交（引擎 applyPanelLayout 原子应用 order+pinning——固定列渲染序
//           由 pinning 数组决定，拆两个事件会有半状态窗口）
//   pin     行菜单单列固定（走宿主 onPanelPin 的宽度 cap 守卫）
//   hidden  全选/尽藏的批量显隐（引擎 setHiddenColumns 含至少一列防线）
export interface PanelColumn {
  col: ProColumn;
  pinned: 'start' | 'end' | false;
}

// 面板提交的三分区布局（keys 全量；start/end 同时是 columnPinning 数组序）
export interface PanelLayout {
  start: string[];
  center: string[];
  end: string[];
}

type ZoneKey = 'start' | 'center' | 'end';

const props = withDefaults(
  defineProps<{
    // 全部列（含隐藏列，附当前固定态）
    columns: PanelColumn[];
    // 当前隐藏列 key 集合
    hiddenKeys: ReadonlySet<string>;
    // 是否处于默认展示集（重置按钮禁用态的依据；引擎口径含固定态）
    isAtDefault: boolean;
    // 固定可行性谓词（宿主的 pinned-width cap）：拖入固定分区与菜单固定共用，拖入即拒
    canPin?: (key: string, pos: 'start' | 'end') => boolean;
    // 是否启用固定分区与固定菜单项（display true / entry false——entry 无固定概念；
    // 构造期定格，运行期切换不支持）
    pinEnabled?: boolean;
  }>(),
  { canPin: undefined, pinEnabled: true },
);

const emit = defineEmits<{
  toggle: [key: string];
  layout: [zones: PanelLayout];
  pin: [key: string, pos: 'start' | 'end' | null];
  hidden: [keys: string[]];
  reset: [];
  // 列宽域（与双击手柄同语义同钳制同落盘）：单列自适应（行菜单）/ 全部自适应（头部按钮）
  autosize: [key: string];
  autosizeAll: [];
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

// ---------------- 拖拽可行性 ----------------

// movable:false 的列不可拖（位置墙）。已固定列仍可拖：同区内调固定顺序、跨区拖出 = 取消
// 固定（AG Grid Columns Tool Panel 同款；旧单列表"固定列不可拖"规则随三分区模型退役）
function isMovable(item: PanelColumn): boolean {
  return item.col.movable !== false;
}

function canPinOf(key: string, pos: 'start' | 'end'): boolean {
  return props.canPin?.(key, pos) ?? true;
}

// ---------------- 三分区数据 ----------------

const ZONE_DEFS = [
  { key: 'start', label: '固定在左侧' },
  { key: 'center', label: '未固定' },
  { key: 'end', label: '固定在右侧' },
] as const satisfies ReadonlyArray<{ key: ZoneKey; label: string }>;

// 分区数据是 props.columns 的分桶拷贝；拖拽松手由 SortableJS 搬 DOM 做预览（不进 Vue
// 状态），onEnd 读 DOM 终态重建分区，scheduleCommit 在 nextTick 统一对账提交
const zones = ref<Record<ZoneKey, PanelColumn[]>>({ start: [], center: [], end: [] });

function splitZones(cols: readonly PanelColumn[]): { lists: Record<ZoneKey, PanelColumn[]> } & PanelLayout {
  const lists: Record<ZoneKey, PanelColumn[]> = { start: [], center: [], end: [] };
  for (const c of cols) {
    if (c.pinned === 'start') lists.start.push(c);
    else if (c.pinned === 'end') lists.end.push(c);
    else lists.center.push(c);
  }
  return {
    lists,
    start: lists.start.map((c) => c.col.key),
    center: lists.center.map((c) => c.col.key),
    end: lists.end.map((c) => c.col.key),
  };
}

watch(
  () => props.columns,
  (cols) => {
    zones.value = splitZones(cols).lists;
  },
  { immediate: true },
);

// ---------------- 提交（拖拽/菜单调序的统一落点）----------------

let commitQueued = false;
function scheduleCommit() {
  if (commitQueued) return;
  commitQueued = true;
  nextTick(() => {
    commitQueued = false;
    const cur = splitZones(props.columns);
    // next 按分区数组位置取 keys（位置 = DOM = 用户意图），不按 item.pinned 重切——拖拽后
    // 到引擎回流前 pinned 字段是旧值，重切会把刚拖进固定区的列又归回中心区
    const next: PanelLayout = {
      start: zones.value.start.map((c) => c.col.key),
      center: zones.value.center.map((c) => c.col.key),
      end: zones.value.end.map((c) => c.col.key),
    };
    // 对账：与 props 当前态一致则跳过（避免无变化 emit → 引擎写 → props 回流的空转循环）
    if (
      cur.start.join('\u0000') === next.start.join('\u0000') &&
      cur.center.join('\u0000') === next.center.join('\u0000') &&
      cur.end.join('\u0000') === next.end.join('\u0000')
    ) {
      return;
    }
    emit('layout', next);
  });
}

// ---------------- SortableJS 装配（裸实例，绕开 vue-draggable-plus）----------------

// 不用 vue-draggable-plus：其 0.6.1 跨容器 v-model 回写有缺陷（跨列表拖拽被回写成源列表
// move 到 newDraggableIndex——2026-10-08 最小复现定案），而 SortableJS 事件层完全正确。
// 自管代价可控：松手读 DOM 终态重建分区（跨区项经全量 byKey 解析），Vue keyed 重渲染
// 与 SortableJS 搬好的 DOM 同序、零跳动。
// 装配时机 = 分区容器 ref 回调：容器住 popover 内容（display-directive:if，打开才挂载），
// 外层 onMounted 时容器不存在；ref 函数按区预生成稳定引用（内联箭头每次渲染变引用会让
// Vue 以 null→el 重调，导致每次重渲染销毁重建 Sortable）
const zoneEls: Partial<Record<ZoneKey, HTMLElement>> = {};
const zoneInstances = new Map<ZoneKey, Sortable>();

function ensureSortable(zone: ZoneKey) {
  const el = zoneEls[zone];
  if (!el || zoneInstances.has(zone)) return;
  zoneInstances.set(
    zone,
    Sortable.create(el, {
      group: 'pt-col-zones',
      handle: '.drag-handle',
      filter: '.is-wall',
      preventOnFilter: false,
      animation: 150,
      ghostClass: 'is-drop-slot',
      chosenClass: 'is-chosen',
      dragClass: 'is-drag-clone',
      // forceFallback + fallbackOnBody：触屏可拖；跟随指针的克隆挂 body——克隆拿不到面板
      // 子树的 --pt-* 变量（pitfalls ㉛），样式用字面量（见样式区 .is-drag-clone）
      forceFallback: true,
      fallbackOnBody: true,
      fallbackTolerance: 3,
      scroll: true,
      scrollSensitivity: 20,
      scrollSpeed: 6,
      onMove: onZoneMove,
      onEnd: onZoneDrop,
    }),
  );
}

function makeZoneRef(zone: ZoneKey) {
  return (el: unknown) => {
    if (el instanceof HTMLElement) {
      zoneEls[zone] = el;
      ensureSortable(zone);
    } else {
      delete zoneEls[zone];
      zoneInstances.get(zone)?.destroy();
      zoneInstances.delete(zone);
    }
  };
}

const zoneRefFns: Record<ZoneKey, (el: unknown) => void> = {
  start: makeZoneRef('start'),
  center: makeZoneRef('center'),
  end: makeZoneRef('end'),
};

const activeZones = computed(() => (props.pinEnabled ? [...ZONE_DEFS] : [ZONE_DEFS[1]!]));

onBeforeUnmount(() => {
  for (const s of zoneInstances.values()) s.destroy();
  zoneInstances.clear();
});

// ---------------- SortableJS 谓词与落点 ----------------

// 拖入即拒（AG Grid 同款）：跨区拖入固定分区 = 宽度 cap 预判（宿主谓词）；区内换位 =
// DOM 序模拟最终序，墙列下标内容被改变 = 墙被挤动 → 拒（闭区间语义——旧版半开区间漏检
// 相邻换位挤动墙列）；跨区插入/移除不改变现有列相对序，无墙约束
function onZoneMove(evt: MoveEvent): boolean {
  const key = (evt.dragged as HTMLElement | undefined)?.dataset.key;
  const from = evt.from as HTMLElement | undefined;
  const to = evt.to as HTMLElement | undefined;
  if (!key || !from || !to) return true;
  const fromZone = from.dataset.zone as ZoneKey | undefined;
  const toZone = to.dataset.zone as ZoneKey | undefined;
  if (!fromZone || !toZone) return true;
  if (toZone !== fromZone) {
    if (toZone === 'start' || toZone === 'end') {
      if (!canPinOf(key, toZone)) return false;
    }
    return true;
  }
  const related = (evt.related as HTMLElement | undefined)?.dataset.key;
  if (!related) return true;
  const domKeys = Array.from(to.children)
    .map((el) => (el as HTMLElement).dataset.key)
    .filter((v): v is string => !!v);
  // cut：本次 move 的目标插入位；at：剔除被拖列后插入点前的元素数（新序中被拖列下标）
  const cut = domKeys.indexOf(related) + (evt.willInsertAfter ? 1 : 0);
  const at = domKeys
    .slice(0, Math.max(0, Math.min(cut, domKeys.length)))
    .filter((k) => k !== key).length;
  const finalKeys = domKeys.filter((k) => k !== key);
  finalKeys.splice(at, 0, key);
  const cur = zones.value[toZone];
  if (finalKeys.length !== cur.length) return true;
  for (let i = 0; i < cur.length; i++) {
    if (finalKeys[i] === cur[i]!.col.key) continue;
    if (cur[i]!.col.key === key) continue;
    if (!isMovable(cur[i]!)) return false;
  }
  return true;
}

// 松手：SortableJS 已把 DOM 搬到终态（跨容器亦然；onMove 拒绝的落点 DOM 未变）——读三区
// DOM 序重建分区数组（跨区项经全量 byKey 解析；pinned 字段同步归一到所在区，行视觉立即
// 正确而不待引擎回流），交给统一对账提交
function onZoneDrop() {
  const byKey = new Map(
    [...zones.value.start, ...zones.value.center, ...zones.value.end].map((c) => [c.col.key, c] as const),
  );
  const read = (zone: ZoneKey, pinned: 'start' | 'end' | false): PanelColumn[] => {
    const el = zoneEls[zone];
    if (!el) return zones.value[zone];
    return [...el.querySelectorAll<HTMLElement>(':scope > .col-settings-row')]
      .map((r) => byKey.get(r.dataset.key ?? ''))
      .filter((c): c is PanelColumn => !!c)
      .map((c) => ({ col: c.col, pinned }));
  };
  zones.value = {
    start: read('start', 'start'),
    center: read('center', false),
    end: read('end', 'end'),
  };
  scheduleCommit();
}

// ---------------- 搜索（列多时的查找通道）----------------

// 列 ≥ 8 才出现（AG Grid 同款阈值思想：小面板搜索是噪音）
const showSearch = computed(() => props.columns.length >= 8);
const query = ref('');
const isFiltered = computed(() => query.value.trim().length > 0);

// 过滤态禁拖（过滤子集上的重排语义歧义），行菜单通道仍可用
watch(isFiltered, (v) => {
  for (const s of zoneInstances.values()) s.option('disabled', v);
});

function zoneRows(zone: ZoneKey): PanelColumn[] {
  if (!isFiltered.value) return zones.value[zone];
  const q = query.value.trim().toLowerCase();
  return zones.value[zone].filter((c) => c.col.title.toLowerCase().includes(q));
}

// ---------------- 全选/尽藏 ----------------

const totalCount = computed(() => props.columns.length);
const visibleCount = computed(() => props.columns.filter((c) => !props.hiddenKeys.has(c.col.key)).length);
const allShown = computed(() => visibleCount.value === totalCount.value);
const someShown = computed(() => visibleCount.value > 0 && !allShown.value);

function onToggleAll(checked: boolean) {
  if (checked) {
    emit('hidden', []);
    return;
  }
  // 尽藏：保住当前首个可见列（引擎 setHiddenColumns 还有至少一列可见防线）
  const keep = props.columns.find((c) => !props.hiddenKeys.has(c.col.key));
  emit(
    'hidden',
    props.columns
      .filter((c) => c.col.hideable !== false && c.col.key !== keep?.col.key)
      .map((c) => c.col.key),
  );
}

// ---------------- 行菜单（拖拽的键盘等价通道：上移/下移 + 固定）----------------

// 上移可行 = 前一位非墙（换位会挤动它）；下移可行 = 后一位非墙
function rowMenuOptions(item: PanelColumn, zone: ZoneKey): DropdownOption[] {
  const list = zones.value[zone];
  const idx = list.findIndex((c) => c.col.key === item.col.key);
  const move: DropdownOption[] = [
    { label: '上移', key: 'up', disabled: idx <= 0 || !isMovable(list[idx - 1]!) },
    {
      label: '下移',
      key: 'down',
      disabled: idx < 0 || idx >= list.length - 1 || !isMovable(list[idx + 1]!),
    },
  ];
  if (!props.pinEnabled) {
    return [
      ...move,
      { type: 'divider', key: 'd-size' },
      { label: '自动调整列宽', key: 'autosize' },
    ];
  }
  return [
    ...move,
    { type: 'divider', key: 'd-size' },
    { label: '自动调整列宽', key: 'autosize' },
    { type: 'divider', key: 'd-pin' },
    { label: '固定在左侧', key: 'start', disabled: item.pinned === 'start' || !canPinOf(item.col.key, 'start') },
    { label: '固定在右侧', key: 'end', disabled: item.pinned === 'end' || !canPinOf(item.col.key, 'end') },
    { type: 'divider', key: 'd-none' },
    { label: '取消固定', key: 'none', disabled: item.pinned === false },
  ];
}

function onRowMenuSelect(item: PanelColumn, zone: ZoneKey, key: string | number) {
  if (key === 'up' || key === 'down') {
    const list = [...zones.value[zone]];
    const idx = list.findIndex((c) => c.col.key === item.col.key);
    const to = key === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || to < 0 || to >= list.length) return;
    list.splice(to, 0, ...list.splice(idx, 1));
    zones.value[zone] = list;
    scheduleCommit();
    return;
  }
  if (key === 'autosize') {
    emit('autosize', item.col.key);
    return;
  }
  if (key === 'start' || key === 'end') emit('pin', item.col.key, key);
  else if (key === 'none') emit('pin', item.col.key, null);
}

// ---------------- 分区渲染参数 ----------------

function zoneEmptyText(zone: ZoneKey): string {
  if (isFiltered.value) return '无匹配列';
  if (zone === 'start') return '拖到这里固定在左侧';
  if (zone === 'end') return '拖到这里固定在右侧';
  return '无未固定列';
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
          name="columns-3"
          :size="14"
        />
      </n-button>
    </template>
    <div class="col-settings-panel">
      <div class="col-settings-head">
        <span>展示列</span>
        <span class="col-settings-head-actions">
          <!-- 全部列自适应（AG Grid autosizeAllColumns 同款入口）：对全部可见列按内容
               收放（同钳制同落盘，与双击手柄/行菜单一条链） -->
          <n-button
            text
            size="tiny"
            class="head-action"
            aria-label="自适应全部列宽"
            title="自适应全部列宽"
            @click="emit('autosizeAll')"
          >
            <ui-icon
              name="chevrons-left-right"
              :size="12"
            />
          </n-button>
          <n-button
            text
            type="primary"
            size="tiny"
            :disabled="isAtDefault"
            @click="emit('reset')"
          >
            重置
          </n-button>
        </span>
      </div>
      <n-input
        v-if="showSearch"
        v-model:value="query"
        class="col-settings-search"
        size="small"
        clearable
        placeholder="搜索列"
        @clear="query = ''"
      >
        <template #prefix>
          <ui-icon
            name="search"
            :size="12"
          />
        </template>
      </n-input>
      <div class="col-settings-all">
        <n-checkbox
          size="small"
          :checked="allShown"
          :indeterminate="someShown"
          aria-label="全选（显示全部列）"
          @update:checked="onToggleAll"
        >
          全选
        </n-checkbox>
        <span class="col-settings-count">{{ visibleCount }}/{{ totalCount }}</span>
      </div>
      <!-- 三分区行拖拽（裸 SortableJS 跨容器 group，绕开 vue-draggable-plus 跨列表回写缺陷）：
           手柄发起，拖拽中 SortableJS 直接搬 DOM 做预览（半透明主色浅底），松手读 DOM 终态重建
           分区并统一提交；区内拖 = 调序、跨区拖 = 固定切换（宽度 cap 与墙由 onMove 谓词拖入即拒）。
           naive 渲染的 DOM 不带本组件 scoped 属性，样式一律走 attrs + 声明式 props，勿写 scoped
           规则；rail 负偏移 = 画到列表右缘外、落进弹层内边距区（pitfalls ㉖） -->
      <n-scrollbar
        class="col-settings-list"
        style="min-width: 216px; max-height: 280px; overflow: visible"
        :size="8"
        :vertical-rail-style="{ right: '-6px' }"
      >
        <div
          v-for="z in activeZones"
          :key="z.key"
          class="col-zone"
        >
          <div
            v-if="pinEnabled"
            class="col-zone-head"
          >
            {{ z.label }}<span class="col-zone-count">（{{ zoneRows(z.key).length }}）</span>
          </div>
          <div
            class="col-zone-body"
            :class="{ 'is-empty': zoneRows(z.key).length === 0 }"
          >
            <div
              :ref="zoneRefFns[z.key]"
              class="col-zone-list"
              :data-zone="z.key"
            >
              <div
                v-for="item in zoneRows(z.key)"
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
                  :title="!isHideable(item.col) ? '此列由业务控制显隐，不支持手动隐藏' : undefined"
                  @update:checked="() => emit('toggle', item.col.key)"
                >
                  {{ item.col.title }}
                </n-checkbox>
                <!-- 行选项菜单：上移/下移（拖拽的键盘等价通道）+ 固定（拖分区的等价通道）；
                     entry 形态 pinEnabled=false 时仅移动项 -->
                <n-dropdown
                  trigger="click"
                  :options="rowMenuOptions(item, z.key)"
                  @select="(key: string | number) => onRowMenuSelect(item, z.key, key)"
                >
                  <n-button
                    text
                    size="tiny"
                    class="row-menu"
                    :class="{ 'is-pinned': pinEnabled && item.pinned !== false }"
                    :aria-label="`列选项：${item.col.title}`"
                    :title="item.pinned === 'start' ? '已固定在左侧' : item.pinned === 'end' ? '已固定在右侧' : '列选项'"
                  >
                    <ui-icon
                      name="more-horizontal"
                      :size="12"
                    />
                  </n-button>
                </n-dropdown>
              </div>
            </div>
            <div
              v-if="zoneRows(z.key).length === 0"
              class="col-zone-empty"
            >
              {{ zoneEmptyText(z.key) }}
            </div>
          </div>
        </div>
      </n-scrollbar>
    </div>
  </n-popover>
</template>

<style scoped>
/* --pt-* 别名：入口按钮在宿主表格子树内（popover trigger 不 teleport），面板内容
   teleport 到 body——两处都直引 :root 全局源（styles/css-vars.ts 注入，沿 DOM 树
   继承不断链，坑 ㉛ 根治位），与宿主表格同值同源 */
.col-settings {
  --pt-primary: var(--bp-primary);
  --pt-text-weak: var(--bp-text-weak);
}

.col-settings-panel {
  --pt-border: var(--tbl-border);
  --pt-primary: var(--bp-primary);
  --pt-highlight-bg: var(--bp-primary-bg);
  --pt-text: var(--bp-text-body);
  --pt-text-weak: var(--bp-text-weak);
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

.col-settings-panel > .col-settings-list {
  margin-top: -2px;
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

.col-settings-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.head-action {
  color: var(--pt-text-weak);
}

.head-action:hover {
  color: var(--pt-primary);
}

.col-settings-search {
  width: 100%;
}

/* 全选行：三态 checkbox + 可见计数（n/m） */
.col-settings-all {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px;
}

.col-settings-all .n-checkbox {
  flex: 1;
  min-width: 0;
}

.col-settings-count {
  flex: none;
  font-size: 12px;
  color: var(--pt-text-weak);
}

/* 分区头：弱色小字 + 计数；分区边界即固定语义（拖到哪边 = 固定到哪边） */
.col-zone-head {
  display: flex;
  align-items: center;
  margin: 6px 0 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--pt-text-weak);
}

.col-zone + .col-zone > .col-zone-head {
  margin-top: 10px;
}

.col-zone-count {
  font-weight: 400;
  opacity: 0.85;
}

.col-zone-body {
  position: relative;
}

/* 空分区保留可投放高度（虚线框 = 投放目标可见），文案浮层不拦指针 */
.col-zone-body.is-empty .col-zone-list {
  min-height: 30px;
  border: 1px dashed var(--pt-border);
  border-radius: var(--bp-radius-xs);
}

.col-zone-empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: var(--pt-text-weak);
  pointer-events: none;
}

.col-zone-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 6px;
}

/* 面板行：拖拽手柄 + 显隐复选框 + 行选项菜单；拖拽中的行不隐藏——半透明 + 主色浅底随落点游走
   （自身即落位指示） */
.col-settings-row {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px 4px;
  border-radius: var(--bp-radius-xs);
}

.col-settings-row .n-checkbox {
  flex: 1;
  min-width: 0;
}

/* 拖拽的三个 SortableJS 态（行元素与克隆都带 scoped 属性，选择器照常命中）：
   - is-drop-slot = 分区内被拖行（落位指示）：半透明 + 主色浅底
   - is-chosen = 手柄按下：仅光标语义
   - is-drag-clone = 跟随指针的克隆：挂在 body 上，拿不到面板子树的 --pt-* 变量继承链
    （pitfalls ㉛），组件内部色用字面量；--bp-* 走 :root 全局源不受影响 */
.col-settings-row.is-drop-slot {
  opacity: 0.55;
  background: var(--pt-highlight-bg);
}

.col-settings-row.is-chosen {
  cursor: grabbing;
}

.col-settings-row.is-drag-clone {
  background: var(--bp-surface);
  box-shadow: var(--bp-shadow-overlay);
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
  border-radius: var(--bp-radius-xs);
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

/* 行选项菜单入口：未固定时弱色（hover 才亮），已固定主色常显 */
.row-menu {
  color: var(--pt-text-weak);
}

.row-menu.is-pinned {
  color: var(--pt-primary);
}

.row-menu:hover {
  color: var(--pt-primary);
}
</style>
