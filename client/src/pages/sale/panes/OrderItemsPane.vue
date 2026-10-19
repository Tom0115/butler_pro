<script setup lang="ts">
import { computed, ref } from 'vue';
import { keepPreviousData, useQuery } from '@tanstack/vue-query';
import { salesApi } from '@/api/sales';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProSummarySegment } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { money } from '@/utils/format';
import { qtyText, saleItemColumns } from './item-columns';
import { usePaneHeight } from './use-pane-height';

defineOptions({ name: 'OrderItemsPane' });

// 销售单列表·商品明细底窗（智慧记式主从，2026-10-07 定稿；2026-10-08 形态定稿）：
// 底窗跟着选中单走、自身不做查询（12 列与详情页同族同源）——"选中了哪单"的反馈由
// 列表行高亮承担（ProTable activeRowKey），面板自身零元信息：1px 分割线（可拖 +
// 线下居中「明细 ⌄」收起 tab，贴表格头不留缝）+ 表格即全部。高度机构（拖高/量测/
// 上限/钉住/缓动）走 use-pane-height 共用单源（2026-10-10 上提，退货底窗同构复用）：
// 默认贴内容，拖拽钉住可高于内容，180–474 夹取（顶 = 正好塞下 9 行），上限不做
// 跨会话记忆。表格框三形态（面板自身永不出滚动条）：装得下 = 顺排到底、合计贴
// 明细、无空白；装不下 = 行区内滚、合计吸面板底；拖大超内容 = 表格框不拉伸、
// 合计贴明细、空白沉面板底。
const props = defineProps<{ order: { id: number } | null; open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const { data: detail, isFetching } = useQuery({
  queryKey: computed(() => ['sale', 'detail', props.order?.id]),
  queryFn: () => salesApi.salesDetail({ id: props.order!.id }),
  enabled: computed(() => props.order != null && props.open),
  // 已看过的单切回秒出（主从连续浏览），模块级失效仍会刷新
  staleTime: 60_000,
  // 切行时保留上一单明细撑住高度（主从惯例），避免 pane 塌缩再弹起
  placeholderData: keepPreviousData,
});

const columns = saleItemColumns();

// 合计与详情页同值口径：数量 Σ行 qty / 金额 = 开票参考净额 / 税额 = 开票参考税额
const summary = computed<ProSummarySegment[]>(() => {
  const d = detail.value;
  const qtyTotal = (d?.items ?? []).reduce((acc, it) => acc + Number(it.qty || 0), 0);
  return [
    { label: '数量', value: qtyText(String(qtyTotal)) },
    { label: '金额', value: money(d?.invoiceSummary?.netAmount ?? '0.00') },
    { label: '税额', value: money(d?.invoiceSummary?.taxAmount ?? d?.taxTotal ?? '0.00') },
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
    class="sale-items-pane flex flex-none flex-col overflow-hidden bg-surface pb-2"
    :class="dragging ? 'transition-none' : 'transition-[height] duration-100 ease-out'"
    :style="paneStyle"
  >
    <!-- 分割线（拖高把手）：视觉与布局恒 1px，命中区由 before 伪元素向下放宽（1+8px）
         ——伪元素命中即宿主命中；不向上伸：pane 根 overflow-hidden 会裁掉上缘外的
         部分（裁剪区不参与命中），且上方表格行点击不该被抢。hover/拖拽中线亮主色 -->
    <div
      class="group relative flex-none h-px cursor-row-resize touch-none transition-colors before:absolute before:inset-x-0 before:top-0 before:-bottom-2 before:content-[''] group-hover:bg-primary"
      :class="dragging ? 'bg-primary' : 'bg-line'"
      title="拖动调整高度上限"
      @mousedown="onDragStart"
    />
    <!-- 收起 tab（2026-10-08 用户定稿）：另起一行居中、不盖分割线；浏览器标签页式
         ——顶平贴线无顶边框、仅底部圆角（与表格岛同 token 档），底缘 -mb-px 压过
         表格岛上框 1px 遮线防双缝；独立元素与拖拽天然隔离 -->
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
    <!-- 明细 12 列（与详情页同族）：宿主不生长只收缩（min-h-0 无 grow）——内容小则贴
         内容（合计贴明细、空白沉面板底）；空间小则被压缩（pt-root 封顶于宿主 → 行区
         内滚、合计吸面板底）。面板自身永不出滚动条 -->
    <pro-table
      class="min-h-0"
      row-key="id"
      caption="商品明细"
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
      <template #discountRate="{ row }">
        <span
          class="tabular-nums"
          :class="{ 'text-weak': row.discountRate === 100 }"
        >{{ row.discountRate }}%</span>
      </template>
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
/* 表格框三形态的物理源（2026-10-08 终版）：pt-root 恒自然高（撤 ProTable"容器给多高
   填多高"的 height:100% 锚），但封顶于宿主——宿主不生长只收缩：内容小 = 贴内容（合计
   贴明细、空白沉面板底）；空间小 = 宿主被压缩，pt-root 随之封顶 → pt-wrap 内滚、
   合计吸面板底 */
.sale-items-pane :deep(.pt-root) {
  height: auto;
  max-height: 100%;
}
</style>
