<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { NButton, NCheckbox, NDropdown, NInput, NPopover, NScrollbar } from 'naive-ui';
import type { DropdownOption } from 'naive-ui';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import type { PanelColumn, PanelLayout, ZoneKey } from './col-settings-types';
import { isMovable, moveByStep, rowMenuOptions } from './col-settings-menu';
import { layoutOf, sameLayout, splitZones } from './col-settings-zones';
import { useColSettingsDrag } from './use-col-settings-drag';

defineOptions({ name: 'TableColumnSettingsPanel' });

const props = withDefaults(
  defineProps<{
    columns: PanelColumn[];
    hiddenKeys: ReadonlySet<string>;
    isAtDefault: boolean;
    canPin?: (key: string, zone: 'left' | 'right') => boolean;
    pinEnabled?: boolean;
  }>(),
  { canPin: undefined, pinEnabled: true },
);

const emit = defineEmits<{
  toggle: [key: string];
  layout: [zones: PanelLayout];
  pin: [key: string, pos: 'left' | 'right' | null];
  hidden: [keys: string[]];
  reset: [];
  autosize: [key: string];
  autosizeAll: [];
}>();

function isHideable(col: PanelColumn['col']): boolean {
  return col.hideable !== false;
}

function isHidden(key: string): boolean {
  return props.hiddenKeys.has(key);
}

const lastVisibleKey = computed(() => {
  const visible = props.columns.filter((c) => !props.hiddenKeys.has(c.col.key));
  return visible.length === 1 ? visible[0]!.col.key : null;
});

function isLastVisible(col: PanelColumn['col']): boolean {
  return lastVisibleKey.value === col.key;
}

function canPinOf(key: string, pos: 'left' | 'right'): boolean {
  return props.canPin?.(key, pos) ?? true;
}

const zones = ref<Record<ZoneKey, PanelColumn[]>>({ left: [], center: [], right: [] });

watch(
  () => props.columns,
  (cols) => {
    zones.value = splitZones(cols).lists;
  },
  { immediate: true },
);

let commitQueued = false;
function scheduleCommit() {
  if (commitQueued) return;
  commitQueued = true;
  nextTick(() => {
    commitQueued = false;
    const next = layoutOf(zones.value);
    if (sameLayout(splitZones(props.columns).layout, next)) return;
    emit('layout', next);
  });
}

const { zoneRefFns, activeZones, setDisabled: setDragDisabled } = useColSettingsDrag({
  zones,
  pinEnabled: () => props.pinEnabled,
  canPin: canPinOf,
  onCommit: scheduleCommit,
});

const showSearch = computed(() => props.columns.length >= 8);
const query = ref('');
const isFiltered = computed(() => query.value.trim().length > 0);

watch(isFiltered, (v) => setDragDisabled(v));

function zoneRows(zone: ZoneKey): PanelColumn[] {
  if (!isFiltered.value) return zones.value[zone];
  const q = query.value.trim().toLowerCase();
  return zones.value[zone].filter((c) => c.col.title.toLowerCase().includes(q));
}

const totalCount = computed(() => props.columns.length);
const visibleCount = computed(() => props.columns.filter((c) => !props.hiddenKeys.has(c.col.key)).length);
const allShown = computed(() => visibleCount.value === totalCount.value);
const someShown = computed(() => visibleCount.value > 0 && !allShown.value);

function onToggleAll(checked: boolean) {
  if (checked) {
    emit('hidden', []);
    return;
  }
  const keep = props.columns.find((c) => !props.hiddenKeys.has(c.col.key));
  emit(
    'hidden',
    props.columns
      .filter((c) => c.col.hideable !== false && c.col.key !== keep?.col.key)
      .map((c) => c.col.key),
  );
}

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
  if (key === 'left' || key === 'right') emit('pin', item.col.key, key);
  else if (key === 'none') emit('pin', item.col.key, null);
}

function zoneEmptyText(zone: ZoneKey): string {
  if (isFiltered.value) return '无匹配列';
  if (zone === 'left') return '拖到这里固定在左侧';
  if (zone === 'right') return '拖到这里固定在右侧';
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
        <app-icon
          name="columns-3"
          class="text-14"
        />
      </n-button>
    </template>
    <div class="col-settings-panel">
      <div class="col-settings-head">
        <span>展示列</span>
        <span class="col-settings-head-actions">
          <n-button
            text
            size="tiny"
            class="head-action"
            aria-label="自适应全部列宽"
            title="自适应全部列宽"
            @click="emit('autosizeAll')"
          >
            <app-icon
              name="chevrons-left-right"
              class="text-12"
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
          <app-icon
            name="search"
            class="text-12"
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
                  <app-icon
                    name="grip-vertical"
                    class="text-12"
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
                    :title="item.pinned === 'left' ? '已固定在左侧' : item.pinned === 'right' ? '已固定在右侧' : '列选项'"
                  >
                    <app-icon
                      name="more-horizontal"
                      class="text-12"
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
