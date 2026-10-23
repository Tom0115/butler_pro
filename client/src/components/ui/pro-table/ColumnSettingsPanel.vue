<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { NButton, NCheckbox, NDropdown, NInput, NPopover, NScrollbar } from 'naive-ui';
import type { DropdownOption } from 'naive-ui';
import UiIcon from '../ui-icon/UiIcon.vue';
import type { ProColumn } from './types';
import type { PanelColumn, PanelLayout, ZoneKey } from './col-settings-types';
import { isMovable, moveByStep, rowMenuOptions } from './col-settings-menu';
import { layoutOf, sameLayout, splitZones } from './col-settings-zones';
import { useColSettingsDrag } from './use-col-settings-drag';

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
// 数据形状（PanelColumn / PanelLayout / ZoneKey）、行菜单与区内调序算法在
// col-settings-types.ts 与 col-settings-menu.ts（纯函数，node 原生可测）。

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

// movable:false 的列不可拖（位置墙）——谓词在 col-settings-menu.ts（行菜单禁用态同口径）。
// 已固定列仍可拖：同区内调固定顺序、跨区拖出 = 取消固定（AG Grid Columns Tool Panel 同款；
// 旧单列表"固定列不可拖"规则随三分区模型退役）
function canPinOf(key: string, pos: 'start' | 'end'): boolean {
  return props.canPin?.(key, pos) ?? true;
}

// ---------------- 三分区数据 ----------------

// 分区数据是 props.columns 的分桶拷贝；拖拽松手由 SortableJS 搬 DOM 做预览（不进 Vue
// 状态），松手读 DOM 终态重建分区，scheduleCommit 在 nextTick 统一对账提交
const zones = ref<Record<ZoneKey, PanelColumn[]>>({ start: [], center: [], end: [] });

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
    // 意图按分区数组位置取 keys（不按 item.pinned 重切，见 col-settings-zones.ts layoutOf）
    const next = layoutOf(zones.value);
    // 对账：与 props 当前态一致则跳过（避免无变化 emit → 引擎写 → props 回流的空转循环）
    if (sameLayout(splitZones(props.columns).layout, next)) return;
    emit('layout', next);
  });
}

// ---------------- SortableJS 装配与拖拽谓词 ----------------
// 装配/谓词/松手落点在 use-col-settings-drag.ts（本文件不碰 SortableJS）。zones 仍留在
// 本组件——hook 收 Ref 只读 + 松手整体回写，不接管所有权。

const {
  zoneRefFns,
  activeZones,
  setDisabled: setDragDisabled,
} = useColSettingsDrag({
  zones,
  pinEnabled: () => props.pinEnabled,
  canPin: canPinOf,
  onCommit: scheduleCommit,
});

// ---------------- 搜索（列多时的查找通道）----------------

// 列 ≥ 8 才出现（AG Grid 同款阈值思想：小面板搜索是噪音）
const showSearch = computed(() => props.columns.length >= 8);
const query = ref('');
const isFiltered = computed(() => query.value.trim().length > 0);

// 过滤态禁拖（过滤子集上的重排语义歧义），行菜单通道仍可用
watch(isFiltered, (v) => setDragDisabled(v));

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

// 菜单构造与禁用谓词在 col-settings-menu.ts（纯函数）：上移可行 = 前一位非墙、
// 下移可行 = 后一位非墙，与拖拽 onMove 的换位拒绝同口径
function rowMenuOf(item: PanelColumn, zone: ZoneKey): DropdownOption[] {
  return rowMenuOptions(item, zones.value[zone], { pinEnabled: props.pinEnabled, canPin: canPinOf });
}

function onRowMenuSelect(item: PanelColumn, zone: ZoneKey, key: string | number) {
  if (key === 'up' || key === 'down') {
    const next = moveByStep(zones.value[zone], item.col.key, key);
    if (!next) return;
    zones.value[zone] = next;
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
                  :options="rowMenuOf(item, z.key)"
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

<style scoped src="./col-settings-panel.css"></style>
