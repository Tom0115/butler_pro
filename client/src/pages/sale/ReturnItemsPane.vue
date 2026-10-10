<script setup lang="ts">
import { computed, ref } from 'vue';
import { keepPreviousData, useQuery } from '@tanstack/vue-query';
import { saleReturnApi } from '@/api/sales';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProSummarySegment } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { money } from '@/utils/format';
import { sumText } from '@/utils/money';
import { returnItemColumns } from './return-item-columns';
import { usePaneHeight } from './use-pane-height';

defineOptions({ name: 'ReturnItemsPane' });

// 退货单列表·明细底窗（2026-10-10 对齐销售列表主从联动）：底窗跟着选中单走、自身不做
// 查询（明细列与详情页同族同源 return-item-columns）——"选中了哪单"的反馈由列表行高亮
// 承担（ProTable activeRowKey），面板自身零元信息：1px 分割线（可拖 + 线下居中「明细 ⌄」
// 收起 tab）+ 表格即全部。高度机构（拖高/量测/上限/钉住）走 use-pane-height 共用单源。
const props = defineProps<{ order: { id: number } | null; open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const { data: detail, isFetching } = useQuery({
  queryKey: computed(() => ['sale', 'return', 'detail', props.order?.id]),
  queryFn: () => saleReturnApi.saleReturnDetail({ id: props.order!.id }),
  enabled: computed(() => props.order != null && props.open),
  // 已看过的单切回秒出（主从连续浏览），模块级失效仍会刷新
  staleTime: 60_000,
  // 切行时保留上一单明细撑住高度（主从惯例），避免 pane 塌缩再弹起
  placeholderData: keepPreviousData,
});

const columns = returnItemColumns();

// 合计与详情页同值口径：数量 Σ行 qty / 金额 = Σ行金额（不含税）/ 税额 = Σ行税额
const taxTotal = computed(() => sumText(...(detail.value?.items ?? []).map((i) => i.taxAmount)));
const summary = computed<ProSummarySegment[]>(() => {
  const qtyTotal = (detail.value?.items ?? []).reduce((acc, it) => acc + Number(it.qty || 0), 0);
  const amountTotal = sumText(...(detail.value?.items ?? []).map((i) => i.amount));
  return [
    { label: '数量', value: String(Number(qtyTotal)) },
    { label: '金额', value: money(amountTotal) },
    { label: '税额', value: money(taxTotal.value) },
  ];
});

const paneEl = ref<HTMLElement | null>(null);
const { dragging, paneStyle, onDragStart } = usePaneHeight({
  paneEl,
  initialLoading: computed(() => isFetching.value && !detail.value),
  resetSource: () => [props.order?.id, props.open] as const,
  measureSource: () => [props.order?.id, props.open, detail.value] as const,
});
</script>

<template>
  <div
    v-if="order && open"
    ref="paneEl"
    class="return-items-pane flex flex-none flex-col overflow-hidden bg-surface pb-2"
    :class="dragging ? 'transition-none' : 'transition-[height] duration-100 ease-out'"
    :style="paneStyle"
  >
    <!-- 分割线（拖高把手）：视觉与布局恒 1px，命中区由 before 伪元素向下放宽（1+8px）
         ——伪元素命中即宿主命中；不向上伸：pane 根 overflow-hidden 会裁掉上缘外的
         部分，且上方表格行点击不该被抢。hover/拖拽中线亮主色 -->
    <div
      class="group relative flex-none h-px cursor-row-resize touch-none transition-colors before:absolute before:inset-x-0 before:top-0 before:-bottom-2 before:content-[''] group-hover:bg-primary"
      :class="dragging ? 'bg-primary' : 'bg-line'"
      title="拖动调整高度上限"
      @mousedown="onDragStart"
    />
    <!-- 收起 tab：另起一行居中、不盖分割线；浏览器标签页式——顶平贴线无顶边框、
         仅底部圆角，底缘 -mb-px 压过表格岛上框 1px 遮线防双缝 -->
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
    <!-- 明细列（与详情页同族）：宿主不生长只收缩（min-h-0 无 grow）——内容小则贴
         内容（合计贴明细），空间小则被压缩（pt-root 封顶于宿主 → 行区内滚、合计吸
         面板底）。面板自身永不出滚动条 -->
    <pro-table
      class="min-h-0"
      row-key="id"
      caption="退货明细"
      :columns="columns"
      :data="detail?.items ?? []"
      :loading="isFetching"
      :column-settings="false"
      :show-index="true"
      :pagination="false"
      :summary="summary"
      summary-label="合计"
      empty="暂无明细行"
    >
      <template #taxRate="{ row }">
        <span
          class="tabular-nums"
          :class="{ 'text-weak': row.taxRate === 0 }"
        >{{ row.taxRate }}%</span>
      </template>
      <template #taxAmount="{ row }">
        <span
          class="tabular-nums"
          :class="{ 'text-weak': row.taxRate === 0 }"
        >{{ money(row.taxAmount) }}</span>
      </template>
    </pro-table>
  </div>
</template>

<style scoped>
/* 表格框三形态的物理源：pt-root 恒自然高，但封顶于宿主——宿主不生长只收缩：内容小 =
   贴内容（合计贴明细、空白沉面板底）；空间小 = 宿主被压缩，pt-root 随之封顶 → pt-wrap
   内滚、合计吸面板底 */
.return-items-pane :deep(.pt-root) {
  height: auto;
  max-height: 100%;
}
</style>
