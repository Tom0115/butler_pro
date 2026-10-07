<script setup lang="ts">
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { NButton, NDrawer, NDrawerContent, NTag } from 'naive-ui';
import { useRouter } from 'vue-router';
import type { SalesOrderDto } from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProSummarySegment } from '@/components/ui/pro-table';
import { money } from '@/utils/format';

defineOptions({ name: 'OrderPeekDrawer' });

// 数量去尾零（与详情页 qtyText 同款：'3.00' → '3'）
const qtyText = (q: string) => String(Number(q));

// 销售明细速览抽屉（2026-10-07 定稿：行点击联动，主从联动的抽屉形态——智慧记底窗的
// 现代 Web 等价物）：列表行点击打开、开着时点其他行即时切换，Esc/遮罩/× 关闭。
// 定位是"这单卖了什么"的速览层（明细 8 列精华 + 合计），重内容（开票/退货关联/
// 作废/编辑）仍归整页详情——单号链接入口不动，抽屉尾部出"查看完整详情"二级入口。
const props = defineProps<{ order: { id: number; orderNo: string } | null }>();
const emit = defineEmits<{ close: [] }>();

const router = useRouter();

const { data: detail, isFetching } = useQuery({
  queryKey: computed(() => ['sale', 'detail', props.order?.id]),
  queryFn: () => salesApi.salesDetail({ id: props.order!.id }),
  enabled: computed(() => props.order != null),
  // 已看过的单再点开秒出（对账连续浏览场景），离开列表模块仍会按模块失效刷新
  staleTime: 60_000,
});

type ItemRow = SalesOrderDto['items'] extends (infer T)[] | undefined ? T : never;

// 明细 8 列精华（速览场景；税率/折扣率/编码要细看进整页——12 列全量在详情页）
const columns: ProColumn[] = [
  { key: 'productName', title: '商品名称', minWidth: 180, format: (row) => String(row.productName ?? '') },
  { key: 'spec', title: '规格型号', width: 110, format: (row) => String(row.spec ?? '—') },
  { key: 'unitName', title: '单位', width: 56, align: 'center', format: (row) => String(row.unitName ?? '—') },
  { key: 'qty', title: '数量', width: 80, align: 'right', format: (row) => qtyText(row.qty as string) },
  { key: 'unitPrice', title: '折后单价', width: 92, align: 'right', format: (row) => money(row.unitPrice as string) },
  { key: 'taxAmount', title: '税额', width: 84, align: 'right', format: (row) => money(row.taxAmount as string) },
  { key: 'amount', title: '金额', width: 104, align: 'right', format: (row) => money(row.amount as string) },
];

// 合计（与详情页同口径）：数量 Σqty / 金额 Σamount / 税额 ΣtaxAmount
const summary = computed<ProSummarySegment[]>(() => {
  const items = (detail.value?.items ?? []) as ItemRow[];
  const sum = (pick: (it: ItemRow) => string) => items.reduce((acc, it) => acc + Number(pick(it) || 0), 0);
  return [
    { label: '数量', value: qtyText(String(sum((it) => it.qty))) },
    { label: '金额', value: money(String(sum((it) => it.amount))) },
    { label: '税额', value: money(String(sum((it) => it.taxAmount))) },
  ];
});

function goFullDetail() {
  if (props.order == null) return;
  emit('close');
  void router.push(`/sale/detail/${props.order.id}`);
}
</script>

<template>
  <n-drawer
    :show="order != null"
    :width="880"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-drawer-content
      closable
      :title="order?.orderNo"
    >
      <template #header>
        <div class="flex items-center gap-3">
          <span class="text-base font-semibold">{{ order?.orderNo }}</span>
          <n-tag
            v-if="detail"
            size="small"
            :bordered="false"
            :type="detail.status === 'completed' ? 'success' : detail.status === 'cancelled' ? 'error' : 'warning'"
          >
            {{ detail.status === 'completed' ? '已出库' : detail.status === 'cancelled' ? '已作废' : '草稿' }}
          </n-tag>
        </div>
      </template>
      <template v-if="detail">
        <!-- 元信息一行：谁/何时/应收——速览要回答的全部问题 -->
        <div class="mb-3 flex flex-wrap items-center gap-x-6 gap-y-1.5 text-sm">
          <span>
            <span class="text-muted">客户：</span>{{ detail.customerName ?? '散客' }}
          </span>
          <span>
            <span class="text-muted">销售日期：</span>{{ detail.saleDate }}
          </span>
          <span>
            <span class="text-muted">开单人：</span>{{ detail.creatorName }}
          </span>
          <span class="ml-auto font-semibold tabular-nums">应收 {{ money(detail.totalAmount) }}</span>
        </div>
        <!-- 定高自持（坑 ㉟：ProTable 三段式骨架要确定高度链，抽屉体不是 flex 链）：
             内部滚动 + sticky 表头，行多不撑爆抽屉 -->
        <pro-table
          class="h-[560px]"
          row-key="id"
          caption="销售明细"
          :columns="columns"
          :data="detail.items ?? []"
          :loading="isFetching"
          :column-settings="false"
          :show-index="true"
          :pagination="false"
          :summary="summary"
          summary-label="合计"
          empty="暂无明细行"
        />
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <n-button @click="emit('close')">
            关闭
          </n-button>
          <n-button
            type="primary"
            @click="goFullDetail"
          >
            查看完整详情
          </n-button>
        </div>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>
