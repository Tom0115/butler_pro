<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { NButton, NTag } from 'naive-ui';
import { salesApi } from '@/api/sales';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProSummarySegment } from '@/components/ui/pro-table';
import { money } from '@/utils/format';
import { qtyText, saleItemColumns } from './item-columns';

defineOptions({ name: 'OrderItemsPane' });

// 销售单列表·商品明细底窗（2026-10-07 用户定稿：智慧记式主从——底窗跟着选中单走，
// 自己不做查询）：列表行点击 → 底窗显示该单明细（12 列与详情页同族同源，取自共享
// item-columns）；开着时点其他行即时切换；可拖高（180–560 夹取）+ 可收起，开合与
// 高度落 localStorage（列宽持久化同款惯例）。速览层语义：这单卖了什么、钱的拆解。
const props = defineProps<{ order: { id: number; orderNo: string } | null; open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const PANE_KEY = 'sale.items-pane';
const H_MIN = 180;
const H_MAX = 560;
const H_DEFAULT = 300;

function loadPaneState(): { height: number } {
  try {
    const raw = localStorage.getItem(PANE_KEY);
    if (raw) {
      const h = Number(JSON.parse(raw).height);
      if (Number.isFinite(h)) return { height: Math.min(H_MAX, Math.max(H_MIN, h)) };
    }
  } catch {
    // 坏数据回默认
  }
  return { height: H_DEFAULT };
}

const paneHeight = ref(loadPaneState().height);

const { data: detail, isFetching } = useQuery({
  queryKey: computed(() => ['sale', 'detail', props.order?.id]),
  queryFn: () => salesApi.salesDetail({ id: props.order!.id }),
  enabled: computed(() => props.order != null && props.open),
  // 已看过的单切回秒出（主从连续浏览），模块级失效仍会刷新
  staleTime: 60_000,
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

// ---- 拖高（分割条 mousedown → window move/up；高度夹取并落盘） ----
let dragStartY = 0;
let dragStartH = 0;
const dragging = ref(false);

function onDragStart(e: MouseEvent) {
  e.preventDefault();
  dragging.value = true;
  dragStartY = e.clientY;
  dragStartH = paneHeight.value;
  // 拖动中指针常越过分割线到上方表格，body 层锁 resize 光标避免中途变箭头
  document.body.style.cursor = 'row-resize';
  window.addEventListener('mousemove', onDragMove);
  window.addEventListener('mouseup', onDragEnd);
}
function onDragMove(e: MouseEvent) {
  // 底窗在下、分割条在上缘：向上拖（dy 负）增高
  const next = dragStartH + (dragStartY - e.clientY);
  paneHeight.value = Math.min(H_MAX, Math.max(H_MIN, next));
}
function onDragEnd() {
  dragging.value = false;
  document.body.style.cursor = '';
  window.removeEventListener('mousemove', onDragMove);
  window.removeEventListener('mouseup', onDragEnd);
  localStorage.setItem(PANE_KEY, JSON.stringify({ height: paneHeight.value }));
}
onBeforeUnmount(onDragEnd);
</script>

<template>
  <div
    v-if="order && open"
    class="sale-items-pane flex flex-none flex-col overflow-hidden bg-surface"
    :style="{ height: `${paneHeight}px` }"
  >
    <!-- 分割线（拖高把手）：视觉与布局恒 1px，命中区由 before 伪元素向下放宽（1+8px）
         ——伪元素命中即宿主命中，mousedown/cursor/hover 全挂宿主；不向上伸：pane 根
         overflow-hidden 会裁掉上缘外的部分（裁剪区不参与命中），且上方表格行点击不该被抢 -->
    <div
      class="group relative flex-none h-px cursor-row-resize touch-none transition-colors before:absolute before:inset-x-0 before:top-0 before:-bottom-2 before:content-[''] group-hover:bg-primary"
      :class="dragging ? 'bg-primary' : 'bg-line'"
      title="拖动调整高度"
      @mousedown="onDragStart"
    />
    <!-- 头：选中单的元信息 + 收起 -->
    <div class="flex flex-none items-center gap-x-5 gap-y-1 px-3 py-1.5 text-sm">
      <span class="text-base font-semibold">{{ order.orderNo }}</span>
      <n-tag
        v-if="detail"
        size="small"
        :bordered="false"
        :type="detail.status === 'completed' ? 'success' : detail.status === 'cancelled' ? 'error' : 'warning'"
      >
        {{ detail.status === 'completed' ? '已出库' : detail.status === 'cancelled' ? '已作废' : '草稿' }}
      </n-tag>
      <template v-if="detail">
        <span class="text-muted">客户：</span>{{ detail.customerName ?? '散客' }}
        <span class="text-muted">日期：</span>{{ detail.saleDate }}
        <span class="ml-auto font-semibold tabular-nums">应收 {{ money(detail.totalAmount) }}</span>
      </template>
      <n-button
        text
        size="tiny"
        class="ml-2 flex-none"
        @click="emit('close')"
      >
        收起
      </n-button>
    </div>
    <!-- 明细 12 列（与详情页同族） -->
    <pro-table
      class="min-h-0 flex-1"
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
