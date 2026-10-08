<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { keepPreviousData, useQuery } from '@tanstack/vue-query';
import { salesApi } from '@/api/sales';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProSummarySegment } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { money } from '@/utils/format';
import { qtyText, saleItemColumns } from './item-columns';

defineOptions({ name: 'OrderItemsPane' });

// 销售单列表·商品明细底窗（智慧记式主从，2026-10-07 定稿；2026-10-08 形态定稿）：
// 底窗跟着选中单走、自身不做查询（12 列与详情页同族同源）——"选中了哪单"的反馈由
// 列表行高亮承担（ProTable activeRowKey），面板自身零元信息：1px 分割线（可拖 +
// 线下居中「明细 ⌄」收起 tab，贴表格头不留缝）+ 表格即全部。高度双模式：默认贴
// 内容（高度=min(内容,上限)；换单/收起重开自动进入）；拖拽把面板钉到指定高度
//（可以比内容高；单击零变化、拖动 1:1 跟手，180–473 夹取落 localStorage，顶 =
// 正好塞下 9 行）。表格框三形态（面板自身永不出滚动条）：装得下 = 顺排到底、
// 合计贴明细、无空白；装不下 = 行区内滚、合计吸面板底；拖大超内容 = 表格框不拉
// 伸、合计贴明细、空白沉面板底。
const props = defineProps<{ order: { id: number } | null; open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const PANE_KEY = 'sale.items-pane';
const H_MIN = 180;
// 上限天花板（2026-10-08 用户定稿）：正好塞下 9 行明细——(表头 + 9 行) × 40
//（display 行高档）+ 面板杂项 73（分割线 1 + tab 区 26 + 表格岛边框 2 + 合计条 36
// + 底部呼吸位 8）= 473。超过 9 行出滚动条、面板高度停增；行高档/间距调整时同步
//（行高档源头 ProTable --pt-row-h）
const MAX_VISIBLE_ROWS = 9;
const H_MAX = (MAX_VISIBLE_ROWS + 1) * 40 + 73;
const H_DEFAULT = 300;

function loadCap(): number {
  try {
    const raw = localStorage.getItem(PANE_KEY);
    if (raw) {
      const h = Number(JSON.parse(raw).height);
      if (Number.isFinite(h)) return Math.min(H_MAX, Math.max(H_MIN, h));
    }
  } catch {
    // 坏数据回默认
  }
  return H_DEFAULT;
}

const capHeight = ref(loadCap());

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

// ---- 拖高（分割线 mousedown → window move/up）----
// 按下以面板当前实际高为基准（先量再进拖拽态）——单击（未拖）零视觉变化；拖动
// 1:1 跟手把面板钉到目标高度（可以比内容高，表格下方留白）。地板 180 在低于基准
// 高时让位基准高（防"下拖反跳 180"），天花板 470（9 行）。真拖过才把钉住高落盘
// 为贴内容态的上限；换单/收起重开由下方 watch 解除钉住。
let dragStartY = 0;
let dragBaseH = 0;
let dragFloor = 0;
let dragMoved = false;
const dragging = ref(false);
// null = 贴内容态；数值 = 钉住态（面板高度恒为该值）
const pinnedH = ref<number | null>(null);
const paneEl = ref<HTMLElement | null>(null);

function onDragStart(e: MouseEvent) {
  e.preventDefault();
  dragBaseH = Math.round(paneEl.value?.getBoundingClientRect().height ?? capHeight.value);
  dragFloor = Math.min(H_MIN, dragBaseH);
  dragMoved = false;
  dragStartY = e.clientY;
  dragging.value = true;
  pinnedH.value = dragBaseH;
  // 拖动中指针常越过分割线到上方表格，body 层锁 resize 光标避免中途变箭头
  document.body.style.cursor = 'row-resize';
  window.addEventListener('mousemove', onDragMove);
  window.addEventListener('mouseup', onDragEnd);
}
function onDragMove(e: MouseEvent) {
  dragMoved = true;
  // 底窗在下、分割线在上缘：向上拖（dy 负）增高
  pinnedH.value = Math.min(H_MAX, Math.max(dragFloor, dragBaseH + (dragStartY - e.clientY)));
}
function onDragEnd() {
  dragging.value = false;
  document.body.style.cursor = '';
  window.removeEventListener('mousemove', onDragMove);
  window.removeEventListener('mouseup', onDragEnd);
  if (dragMoved && pinnedH.value != null) {
    capHeight.value = Math.min(H_MAX, Math.max(H_MIN, pinnedH.value));
    localStorage.setItem(PANE_KEY, JSON.stringify({ height: capHeight.value }));
  }
}
onBeforeUnmount(onDragEnd);

// 切换单据/收起重开：解除钉住回贴内容态
watch(
  () => [props.order?.id, props.open] as const,
  () => {
    pinnedH.value = null;
  },
);

// 钉住态 = 面板高恒为钉住值；贴内容态 = 高度交给内容（maxHeight 夹取），首载无
// 数据时撑稳定帧（min(上限, 默认)，防"表头条带→弹出"抖动）
const paneStyle = computed(() => {
  if (pinnedH.value != null) return { height: `${pinnedH.value}px` };
  const frame = isFetching.value && !detail.value ? Math.min(capHeight.value, H_DEFAULT) : 0;
  return {
    maxHeight: `${capHeight.value}px`,
    ...(frame ? { height: `${frame}px` } : {}),
  };
});
</script>

<template>
  <div
    v-if="order && open"
    ref="paneEl"
    class="sale-items-pane flex flex-none flex-col overflow-hidden bg-surface pb-2"
    :style="paneStyle"
  >
    <!-- 分割线（拖高把手）：视觉与布局恒 1px，命中区由 before 伪元素向下放宽（1+8px）
         ——伪元素命中即宿主命中；不向上伸：pane 根 overflow-hidden 会裁掉上缘外的
         部分（裁剪区不参与命中），且上方表格行点击不该被抢。hover/拖拽中线亮主色；
         线下居中挂「明细 ⌄」tab（浏览器标签式：顶平融合于线、左右+底描边、仅底部
         圆角 8px 与表格岛同档、底缘压住表格岛上框 1px 遮线防双线、高度正好从线到
         表头不留空隙——2026-10-08 用户截图定稿；点击收起，mousedown 与拖拽起手
         隔离，tab 即视觉锚） -->
    <div
      class="group relative flex-none h-px cursor-row-resize touch-none transition-colors before:absolute before:inset-x-0 before:top-0 before:-bottom-2 before:content-[''] group-hover:bg-primary"
      :class="dragging ? 'bg-primary' : 'bg-line'"
      title="拖动调整高度上限"
      @mousedown="onDragStart"
    >
      <button
        type="button"
        class="absolute left-1/2 top-0 z-10 flex h-7 -translate-x-1/2 cursor-pointer items-center gap-1 rounded-b-md border border-line border-t-0 bg-surface px-2.5 text-xs text-muted transition-colors hover:border-primary hover:text-strong"
        title="收起明细"
        aria-label="收起明细"
        @mousedown.stop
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
         内滚、合计吸面板底）。面板自身永不出滚动条；mt-[26px] 让 tab（线起 28px 高）
         底缘恰好压过表格岛上框 1px——遮线贴合不留缝（2026-10-08 用户定稿） -->
    <pro-table
      class="min-h-0 mt-[26px]"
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
