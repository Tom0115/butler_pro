<script setup lang="ts">
import { ref, computed } from 'vue';
import type { Ref } from 'vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow, ProSummarySegment } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { usePaneHeight } from '../panes/use-pane-height';

defineOptions({ name: 'DocItemsPane' });

/**
 * 明细底窗壳（销售 / 退货两列表页共用）：面板 chrome（分割线拖高把手 + 收起 tab）+
 * ProTable + 高度机构。数据查询、列与合计由宿主页面提供——壳只管"面板怎么摆"，
 * 不猜业务口径。
 */
const props = withDefaults(
  defineProps<{
    /** 有单才渲染（null = 收起） */
    orderId: string | null;
    open: boolean;
    caption: string;
    columns: ProColumn[];
    data: ProRow[] | undefined;
    loading: boolean;
    summary: ProSummarySegment[];
    /** 首载中且无上一单数据可 keep（稳定帧防抖动） */
    initialLoading: boolean;
    /** 高度机构的重置/量测依赖源 */
    measureKey?: unknown;
    /** 行级样式钩子（透传 ProTable.rowClass，如搜索命中行高亮） */
    rowClass?: (row: ProRow) => string | undefined;
    paneClass?: string;
  }>(),
  { measureKey: undefined, rowClass: undefined, paneClass: '' },
);

const emit = defineEmits<{ close: [] }>();

const paneEl: Ref<HTMLElement | null> = ref(null);
const { dragging, paneStyle, onDragStart } = usePaneHeight({
  paneEl,
  initialLoading: computed(() => props.initialLoading),
  resetSource: () => [props.orderId, props.open],
  measureSource: () => [props.orderId, props.open, props.data, props.measureKey],
});

// 表格框三形态的物理源：pt-root 恒自然高、封顶于宿主（宿主不生长只收缩）
const rootClass = computed(() => ['doc-items-pane', props.paneClass]);
</script>

<template>
  <div
    v-if="orderId != null && open"
    ref="paneEl"
    class="flex flex-none flex-col overflow-hidden bg-surface pb-2"
    :class="[
      rootClass,
      dragging ? 'transition-none' : 'transition-[height] duration-100 ease-out',
    ]"
    :style="paneStyle"
  >
    <!-- 分割线（拖高把手）：视觉与布局恒 1px，命中区由 before 伪元素向下放宽 -->
    <div
      class="group relative flex-none h-px cursor-row-resize touch-none transition-colors before:absolute before:inset-x-0 before:top-0 before:-bottom-2 before:content-[''] group-hover:bg-primary"
      :class="dragging ? 'bg-primary' : 'bg-line'"
      title="拖动调整高度上限"
      @mousedown="onDragStart"
    />
    <!-- 收起 tab：另起一行居中、不盖分割线；底缘 -mb-px 压过表格岛上框 1px 遮线 -->
    <div class="flex flex-none justify-center">
      <button
        type="button"
        class="relative z-10 -mb-px flex h-7 cursor-pointer items-center gap-1 rounded-b-md border border-line border-t-0 bg-surface px-2.5 text-xs text-muted transition-colors hover:border-primary hover:text-strong"
        title="收起明细"
        aria-label="收起明细"
        @click="emit('close')"
      >
        明细
        <ui-icon
          name="chevron-down"
          :size="12"
        />
      </button>
    </div>
    <pro-table
      class="min-h-0"
      row-key="id"
      :caption="caption"
      :columns="columns"
      :data="data ?? []"
      :loading="loading"
      :column-settings="false"
      :show-index="true"
      :pagination="false"
      :summary="summary"
      summary-label="合计"
      empty="暂无明细行"
      :row-class="rowClass"
    >
      <template
        v-for="name in Object.keys($slots)"
        #[name]="slotProps"
      >
        <slot
          :name="name"
          v-bind="slotProps"
        />
      </template>
    </pro-table>
  </div>
</template>

<style scoped>
/* 表格框三形态：pt-root 恒自然高，但封顶于宿主——内容小 = 贴内容；空间小 = 行区内滚、
   合计吸面板底 */
.doc-items-pane :deep(.pt-root) {
  height: auto;
  max-height: 100%;
}
</style>
