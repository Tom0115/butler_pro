<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NCheckbox, NPopover } from 'naive-ui';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import type { TablePanelColumn } from './column-settings-types';

defineOptions({ name: 'TableColumnSettings' });

const props = defineProps<{
  columns: readonly TablePanelColumn[];
  canReset: boolean;
}>();

const emit = defineEmits<{
  toggle: [key: string];
  reset: [];
}>();

const visibleCount = computed(() => props.columns.filter((column) => column.visible).length);

function isDisabled(column: TablePanelColumn): boolean {
  if (!column.hideable) return true;
  return column.visible && visibleCount.value <= 1;
}
</script>

<template>
  <n-popover
    trigger="click"
    placement="bottom-start"
    :show-arrow="false"
  >
    <template #trigger>
      <slot name="trigger">
        <n-button
          text
          class="pt-col-settings"
          title="配置展示列"
          aria-label="配置展示列"
        >
          <app-icon
            name="settings"
            class="text-14"
          />
        </n-button>
      </slot>
    </template>
    <div class="pt-col-panel">
      <div class="pt-col-panel-head">
        <span>展示列</span>
        <n-button
          text
          type="primary"
          size="tiny"
          :disabled="!canReset"
          @click="emit('reset')"
        >
          重置
        </n-button>
      </div>
      <div class="pt-col-panel-list">
        <n-checkbox
          v-for="column in columns"
          :key="column.key"
          size="small"
          :checked="column.visible"
          :disabled="isDisabled(column)"
          :title="!column.hideable ? '此列由业务控制显隐，不支持手动隐藏' : undefined"
          @update:checked="() => emit('toggle', column.key)"
        >
          {{ column.title }}
        </n-checkbox>
      </div>
    </div>
  </n-popover>
</template>

<style scoped>
.pt-col-settings {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--bp-ink-aux);
  cursor: pointer;
}

.pt-col-settings:hover {
  color: var(--bp-primary);
}

.pt-col-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 180px;
}

.pt-col-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--bp-line-divider);
  font-weight: 500;
  color: var(--bp-ink-body);
}

.pt-col-panel-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 280px;
  overflow: auto;
  padding: 2px 4px;
}
</style>
