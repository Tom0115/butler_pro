<script setup lang="ts">
import { NButton, NDropdown } from 'naive-ui';
import type { DropdownOption } from 'naive-ui';

defineOptions({ name: 'RowActions' });

/**
 * 列表行操作列：内联高频动作 + 可选「更多」下拉的唯一壳。
 * 统一 text/primary/small 按钮与 @click.stop（操作列不触发行点击主从）；
 * 「更多」直接透传 NDropdown options（保留函数式 label 等既有语义），
 * 只透出 select 的 key，业务分支仍归页面。
 */
interface RowAction {
  key: string;
  label: string;
  show?: boolean;
  disabled?: boolean;
  /** 原生 title 提示（如"按此单明细重开一张新单"） */
  title?: string;
  onClick: () => void;
}

const props = withDefaults(
  defineProps<{
    actions: RowAction[];
    /** 已按行算好的下拉项；空数组 = 不渲染「更多」 */
    more?: DropdownOption[];
    moreLabel?: string;
    /** 「更多」触发器色；default 保留个别页现状（对齐留到体验轮） */
    moreType?: 'primary' | 'default';
    gap?: 2 | 3;
  }>(),
  { more: () => [], moreLabel: '更多', moreType: 'primary', gap: 2 },
);

const emit = defineEmits<{ moreSelect: [key: string | number] }>();

const visibleActions = computed(() => props.actions.filter((a) => a.show !== false));
const gapClass = computed(() => (props.gap === 3 ? 'gap-3' : 'gap-2'));

function onMoreSelect(key: string | number) {
  emit('moreSelect', key);
}
</script>

<template>
  <span
    class="inline-flex items-center"
    :class="gapClass"
    @click.stop
  >
    <n-button
      v-for="action in visibleActions"
      :key="action.key"
      text
      type="primary"
      size="small"
      :disabled="action.disabled"
      :title="action.title"
      @click="action.onClick"
    >
      {{ action.label }}
    </n-button>
    <n-dropdown
      v-if="more.length"
      trigger="click"
      :options="more"
      @select="onMoreSelect"
    >
      <n-button
        text
        :type="moreType"
        size="small"
      >
        {{ moreLabel }}
      </n-button>
    </n-dropdown>
  </span>
</template>
