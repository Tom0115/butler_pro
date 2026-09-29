<script setup lang="ts">
defineOptions({ name: 'PurchaseConfirm' });
import { NButton, NCard, NInput, NSpin } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import EntryTable from '@/components/ui/entry-table/EntryTable.vue';
import type { EntryColumn, EntryRow } from '@/components/ui/entry-table';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import { toastSuccess, toastWarning } from '@/api/toast';
import { purchaseApi } from '@/api/purchase';
import { money } from '@/utils/format';
import { cmpMoney, lineAmountText, subText, sumText } from '@/utils/money';

/**
 * 货到入库确认页（3.2）：
 * 带出原单明细，默认实收 = 剩余未收数量、实收单价默认原订购单价；
 * 实收数量/单价可改（允许超收赠品、到货议价）；本批运费按实收金额比例摊入成本（A6）。
 * 确认动作（服务端单事务）：加库存 + 重算移动加权均价 + 最近进价/默认供应商联动。
 * 金额/数量（money.md string 模式）：行状态与提交均为 canonical 文本。
 * 2026-09-29 编辑岛收口：AG Grid editableStringCell 换 EntryTable（fixed-rows 固定行——
 * 行由采购单明细定义，不可增删；行对象页面持有、组件原位写值）。
 */

interface ConfirmRow extends EntryRow {
  itemId: number;
  productId: number;
  productName: string;
  spec: string | null;
  unitName: string | null;
  orderedQty: string;
  receivedQty: string;
  lastRecvQty: string; // 本次实收（可编辑，canonical 文本）
  lastRecvPrice: string; // 本次实收单价（可编辑）
}

const router = useRouter();
const route = useRoute();
const orderId = Number(route.params.id);
const rows = ref<ConfirmRow[]>([]);
const freight = ref('0');
const remark = ref('');
const submitting = ref(false);

const { data: detailData, isFetching } = useQuery({
  queryKey: ['purchase', 'detail', orderId],
  queryFn: () => purchaseApi.purchaseDetail({ id: orderId }),
});

// 契约明细 → 行状态（仅初始化一次，避免后台 refetch 覆盖未提交编辑）
const initialized = ref(false);
watch(
  detailData,
  (d) => {
    if (!d || initialized.value) return;
    initialized.value = true;
    rows.value = (d.items ?? []).map((it) => ({
      itemId: it.id,
      productId: it.productId,
      productName: it.productName,
      spec: it.spec,
      unitName: it.unitName,
      orderedQty: it.orderedQty,
      receivedQty: it.receivedQty,
      lastRecvQty: (() => {
        const remain = subText(it.orderedQty, it.receivedQty);
        return cmpMoney(remain, '0') > 0 ? remain : '0';
      })(),
      lastRecvPrice: it.unitPrice,
    }));
  },
  { immediate: true },
);

// 预览：行金额与合计（仅展示，与服务端 lineAmount/add 同口径，以落库为准）
const subtotal = computed(() =>
  sumText(...rows.value.map((r) => lineAmountText(r.lastRecvPrice, r.lastRecvQty))),
);
const total = computed(() => sumText(subtotal.value, freight.value));

async function submit() {
  const items = rows.value
    .filter((r) => cmpMoney(r.lastRecvQty, '0') > 0)
    .map((r) => ({ itemId: r.itemId, receivedQty: r.lastRecvQty, unitPrice: r.lastRecvPrice }));
  if (items.length === 0) {
    toastWarning('本次实收数量全为 0，无需确认');
    return;
  }
  submitting.value = true;
  try {
    const { receiptNo } = await purchaseApi.confirmReceipt({
      purchaseOrderId: orderId,
      freight: freight.value,
      remark: remark.value.trim() || null,
      items,
    });
    toastSuccess(`入库成功（${receiptNo}）`);
    void router.push('/purchase/list');
  } finally {
    submitting.value = false;
  }
}

// 行金额列（计算列只读）：canonical 乘算 + money 千分位，与服务端 lineAmount 同口径
const columns: EntryColumn[] = [
  // 商品名称 = 弹性列（不设 width，吸收宽屏余量与拖拽增量）
  { key: 'productName', label: '商品', editable: false },
  {
    key: 'ordered',
    label: '订购 / 已收',
    width: 120,
    editable: false,
    format: (row) => `${(row as ConfirmRow).orderedQty} / ${(row as ConfirmRow).receivedQty}`,
  },
  {
    key: 'lastRecvQty',
    label: '本次实收',
    width: 130,
    align: 'right',
    inputMode: 'decimal',
    // 语义值域下限：退出激活归一钳制（负数不是实收数）；0 = 本批不收该行（分批到货合法，不设零值警示）
    emptyDefault: '0',
    min: 0,
  },
  {
    key: 'lastRecvPrice',
    label: '实收单价',
    width: 130,
    align: 'right',
    inputMode: 'decimal',
    // 0 = 赠品（合法，不设零值警示）
    emptyDefault: '0',
    min: 0,
  },
  {
    key: 'amount',
    label: '行金额',
    width: 110,
    align: 'right',
    editable: false,
    format: (row) =>
      money(lineAmountText((row as ConfirmRow).lastRecvPrice, (row as ConfirmRow).lastRecvQty)),
  },
];
</script>

<template>
  <div style="max-width: 980px">
    <h4 class="mb-[16px] text-xl font-semibold leading-[1.35] text-black/88">
      货到入库确认
    </h4>
    <p style="color: rgba(0, 0, 0, 0.45); margin: 0 0 16px">
      确认后：按实收数量加库存、按实收单价与运费摊入重算移动加权均价、更新该供应商为本批商品默认供应商。
    </p>

    <n-spin
      v-if="isFetching && rows.length === 0"
      style="display: block; margin: 80px auto; width: fit-content"
    />
    <template v-else>
      <entry-table
        caption="收货明细"
        persistence-key="purchase-confirm"
        fixed-rows
        :columns="columns"
        :rows="rows"
      />
      <div style="margin-top: 8px; display: flex; justify-content: flex-end">
        <span>
          本批实收金额：<strong>{{ money(subtotal) }}</strong>
        </span>
      </div>
    </template>

    <n-card
      size="small"
      style="margin-top: 16px"
    >
      <div style="display: flex; gap: 24px; flex-wrap: wrap; align-items: flex-start">
        <div>
          <span>本批运费（按实收金额比例摊入成本）</span>
          <div style="margin-top: 4px">
            <money-input
              :model-value="freight"
              :precision="2"
              min="0"
              style="width: 160px"
              @update:model-value="(v: string) => (freight = v)"
            />
          </div>
        </div>
        <div style="flex: 1; min-width: 260px">
          <span>备注</span>
          <div style="margin-top: 4px">
            <n-input
              v-model:value="remark"
              type="textarea"
              :rows="2"
              :maxlength="500"
              placeholder="选填（如：少发 2 件已扣、赠品 1 件）"
            />
          </div>
        </div>
      </div>
      <div style="margin-top: 16px; text-align: right">
        <span style="display: inline-flex; gap: 8px">
          <n-button @click="router.push('/purchase/list')">返回</n-button>
          <n-button
            type="primary"
            :loading="submitting"
            @click="submit"
          >
            确认入库（合计 {{ money(total) }}）
          </n-button>
        </span>
      </div>
    </n-card>
  </div>
</template>
