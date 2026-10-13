<script setup lang="ts">
// 盘点单详情页（3.4/A8，2026-10-12 由明细抽屉改整页——建单直达动线：弹窗确认生成即落本页
// 录实盘，免"建完回列表再找单"断流）：单 sheet + 分割线分区（销售详情同款骨架）——
// ①单头（盘点单号大字 + 状态标 + 信息行）②明细 ProTable entry（StocktakeItemsTable 固定行
// 录实盘，整页全宽）+ 底部操作栏（作废/保存实盘/确认盘点/打印，口径与列表行内一致）。
// 页签以 fullPath 成签（多张盘点单并行），KeepAlive 共享组件实例、路由参数变化重取
// （与销售详情同模式）；确认成功原地停页看差异（状态标翻已确认、操作栏随 canConfirm 收起）
defineOptions({ name: 'StocktakeDetail' });
import { NButton, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { STOCKTAKE_STATUS_NAMES, type StocktakeStatus } from '@butler/api-contracts';
import { stocktakeApi } from '@/api/inventory';
import { usePermission } from '@/composables/use-permission';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import DocShell from '@/components/shells/DocShell.vue';
import StocktakeItemsTable from './StocktakeItemsTable.vue';

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canStocktake = has('inventory.stocktake');
const canAdjust = has('inventory.adjust');

const STATUS_COLOR: Record<StocktakeStatus, 'warning' | 'success' | 'default'> = {
  draft: 'warning',
  confirmed: 'success',
  cancelled: 'default',
};

// 页签以 fullPath 成签、KeepAlive 按组件名共享缓存实例——切换单号页签时同实例复用，
// queryKey 随路由参数变化自动重取（与销售详情同模式）
const stocktakeId = computed(() => Number(route.params.id));
const idValid = computed(() => Number.isFinite(stocktakeId.value) && stocktakeId.value > 0);

const { data: detail } = useQuery({
  queryKey: ['inventory', 'stocktake', 'detail', stocktakeId],
  queryFn: () => stocktakeApi.stocktakeDetail({ id: stocktakeId.value }),
  enabled: idValid,
});

// 盘点明细行状态归 StocktakeItemsTable（ProTable entry 契约）；保存经方法协议取录入、
// 保存成功后等 detail 刷新到位重灌（服务端 canonical 展示 + 脏标记清零）
const itemsTableRef = ref<{
  editedItems: () => Array<{ itemId: number; actualQty: string }>;
  syncFromDetail: () => void;
} | null>(null);

const invalidate = () => {
  void queryClient.invalidateQueries({ queryKey: ['inventory'] });
  void queryClient.invalidateQueries({ queryKey: ['product'] });
};

const { mutate: saveMutate } = useMutation({
  mutationFn: (args: { id: number; items: Array<{ itemId: number; actualQty: string }> }) =>
    stocktakeApi.stocktakeSaveActual(args),
  onSuccess: () => {
    toastSuccess('实盘已保存');
    invalidate();
    void queryClient
      .invalidateQueries({ queryKey: ['inventory', 'stocktake', 'detail', stocktakeId] })
      .then(() => itemsTableRef.value?.syncFromDetail());
  },
});

const { mutate: confirmMutate } = useMutation({
  mutationFn: (id: number) => stocktakeApi.stocktakeConfirm({ id }),
  onSuccess: () => {
    toastSuccess('盘点已确认（库存已按差异调整）');
    // 原地停页：invalidate 后状态标翻已确认、操作栏随 canConfirm=false 收起，差异留屏可查
    invalidate();
    void queryClient.invalidateQueries({ queryKey: ['inventory', 'stocktake', 'detail', stocktakeId] });
  },
});

const { mutate: cancelMutate } = useMutation({
  mutationFn: (id: number) => stocktakeApi.stocktakeCancel({ id }),
  onSuccess: () => {
    toastSuccess('已作废');
    invalidate();
  },
});

function saveActual() {
  if (!detail.value) return;
  const items = itemsTableRef.value?.editedItems() ?? [];
  if (items.length === 0) {
    toastWarning('请先录入实盘数量');
    return;
  }
  saveMutate({ id: detail.value.id, items });
}

function confirmStocktake() {
  if (!detail.value) return;
  // 进度防漏盘（行业确认弹窗标配，2026-10-12）：已盘 = 已保存有值 ∪ 录入中未保存——
  // 录了没保存也算已盘，清空未保存的仍算未盘；未盘行确认后服务端跳过（视同账实相符
  // 不调整库存），弹窗明示数量防手滑漏盘
  const editedIds = new Set(itemsTableRef.value?.editedItems().map((e) => e.itemId) ?? []);
  const items = detail.value.items ?? [];
  const untaken = items.filter((i) => i.actualQty == null && !editedIds.has(i.id)).length;
  const progress = untaken
    ? `已盘 ${items.length - untaken} / ${items.length}，未盘 ${untaken} 行将视同账实相符（不调整库存）。`
    : `已盘 ${items.length} / ${items.length}。`;
  dialog.warning({
    title: '确认盘点',
    content: `${progress}按最新账面重算差异并调整库存（不可逆），继续？`,
    positiveText: '确认盘点',
    onPositiveClick: () => confirmMutate(detail.value!.id),
  });
}

// 打印页在主布局外（独立布局无侧边栏），与列表操作列同款跳转
function routeToPrint(id: number) {
  void router.push(`/inventory/stocktake/print/${id}`);
}
</script>

<template>
  <doc-shell
    fill
    content-class="px-5 pt-4 pb-4"
    actions-align="end"
  >
    <div
      v-if="detail"
      class="flex min-h-0 flex-1 flex-col"
    >
      <!-- ① 单头：单号大字 + 状态标；信息行（经办人/创建时间/确认人）+ 备注（有值才展示） -->
      <section class="shrink-0 px-6 pb-4 pt-2">
        <div class="flex flex-wrap items-center gap-x-[36px] gap-y-2.5">
          <span class="text-[20px] font-semibold leading-none tabular-nums">{{ detail.stocktakeNo }}</span>
          <n-tag
            :type="STATUS_COLOR[detail.status]"
            size="small"
            :bordered="false"
          >
            {{ STOCKTAKE_STATUS_NAMES[detail.status] }}
          </n-tag>
          <span
            v-if="detail.remark"
            class="text-sm text-weak"
          >{{ detail.remark }}</span>
        </div>
        <div class="mt-3 flex flex-wrap gap-x-[36px] gap-y-2 text-sm">
          <span>
            <span class="mr-2 text-weak">经办人</span>{{ detail.operatorName }}
          </span>
          <span>
            <span class="mr-2 text-weak">创建时间</span>
            <span class="tabular-nums">{{ detail.createdAt }}</span>
          </span>
          <span
            v-if="detail.confirmedByName"
          >
            <span class="mr-2 text-weak">确认人</span>{{ detail.confirmedByName }}（{{ detail.confirmedAt }}）
          </span>
        </div>
      </section>

      <!-- ② 明细（fill 布局的弹性主体：统计/工具固定，表格吃剩余高度内部滚动，
           单头/统计/操作栏恒定可见——页面永不出现滚动条） -->
      <section class="flex min-h-0 flex-1 flex-col border-t border-(--tbl-border) px-6 pb-2 pt-3">
        <stocktake-items-table
          ref="itemsTableRef"
          :detail="detail"
          :can-edit="detail.canSave && canStocktake"
        />
      </section>
    </div>

    <!-- 底部操作栏（口径与原抽屉一致：整排挂 canConfirm && canAdjust；打印对齐列表行
         status !== 'cancelled'） -->
    <template
      v-if="detail && (detail.canConfirm && canAdjust || detail.status !== 'cancelled')"
      #actions
    >
      <n-button
        v-if="detail.status !== 'cancelled'"
        @click="() => routeToPrint(detail!.id)"
      >
        打印盘点表
      </n-button>
      <template v-if="detail.canConfirm && canAdjust">
        <n-button
          type="error"
          ghost
          @click="cancelMutate(detail!.id)"
        >
          作废
        </n-button>
        <n-button @click="saveActual">
          保存实盘
        </n-button>
        <n-button
          type="primary"
          @click="confirmStocktake"
        >
          确认盘点
        </n-button>
      </template>
    </template>
  </doc-shell>
</template>
