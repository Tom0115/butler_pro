<script setup lang="ts">
defineOptions({ name: 'PurchaseForm' });
import {
  NButton,
  NDatePicker,
  NInput,
} from 'naive-ui';
import { useQuery, useMutation, useQueryClient } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProCellError, ProColumn, ProRow, ProSuggest } from '@/components/ui/pro-table';
import { productSuggest } from '@/components/domain/product-suggest';
import { purchaseApi } from '@/api/purchase';
import { newSubmitIntent, type SubmitIntent } from '@/api/idempotency';
import type { PurchaseDto } from '@butler/api-contracts';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { lineAmountText, moneyText, sumText } from '@/utils/money';

/**
 * 进货开单（2026-10-13 最小回归）：new / ?edit=<id> 两模式共享一签（tabKey 归一，
 * watch route.query.edit 重装载）。开单即入库：保存 = purchase_in 流水入库；录价
 * 纯手输（选品带出档案进货价作起点可改——进货价主权在用户，提交永不回写档案）；
 * 选品后提示该品最近进货价（纯事实参考，/purchase/last-price）。
 */

const router = useRouter();
const route = useRoute();
const queryClient = useQueryClient();

// ---------------- 行数据（entry 原位写；行身份是激活格归属依据） ----------------

interface PurchaseRow extends ProRow {
  productId: number | null;
  code: string;
  brand: string;
  name: string;
  spec: string;
  unit: string;
  qty: string | number | null;
  price: string | number | null;
}

const emptyRow = (): PurchaseRow => ({
  productId: null,
  code: '',
  brand: '',
  name: '',
  spec: '',
  unit: '',
  qty: null,
  price: null,
});

const INITIAL_ROWS = 8;
const rows = ref<PurchaseRow[]>(Array.from({ length: INITIAL_ROWS }, emptyRow));
const toNum = (v: unknown): number => Number(v) || 0;

// 行金额预览（2026-10-22 加固）：走 lineAmountText（Decimal + half-up，与服务端
// lineAmount 同规则）。原来写 `(toNum(qty) * toNum(price)).toFixed(2)`——浮点乘法在
// 半入边界会偏一分：3 × 33.335 页面算 100.00、服务端 lineAmount 算 100.01；
// 0.15 × 0.1 页面 0.01、内核 0.02。落库金额由服务端重算所以一直是准的，但**用户看到
// 的预览与最终单据不一致**，这正是"预览 = 落库"要守的底线。
function lineAmountOf(r: PurchaseRow): string {
  if (!isEffective(r) || r.price == null || r.price === '' || !toNum(r.qty)) return '';
  return lineAmountText(r.qty as string | number, r.price as string | number);
}

const isEffective = (r: PurchaseRow) => String(r.name ?? '').trim() !== '' && r.productId != null;

const supplierName = ref<string | null>(null);
// 默认日期取**本地日历日**（dayjs 本地口径，与全仓其余单据页一致）。
// 2026-10-21 修正：原写法 new Date().toISOString().slice(0,10) 取的是 UTC 日历日，
// 凌晨 0–8 点（东八区）会默认成"昨天"，夜里补录进货静默错一天并进 purchase_date 报表。
const purchaseDate = ref<string>(dayjs().format('YYYY-MM-DD'));
const remark = ref<string | null>(null);

// ---------------- 商品候选：档案进货价作录价起点（可改，进货价主权在用户） ----------------

// 包装适配器 onPick：选中后附查该品最近进货价（纯事实参考，/purchase/last-price）；
// 换商品时适配器会把价格覆盖为新商品的档案进货价（起点），不存在跨品串价
const baseSuggest = productSuggest({ price: 'purchasePrice' });
const lastBuyHint = ref<string | null>(null);
async function showLastBuyHint(productId: number) {
  try {
    const res = await purchaseApi.purchaseLastPrice({ productIds: [productId] });
    const hit = res.list[0];
    lastBuyHint.value = hit
      ? `上次进「${rows.value.find((r) => r.productId === productId)?.name ?? ''}」：¥${hit.unitPrice} × ${hit.qty}（${hit.purchaseDate} · ${hit.orderNo}）`
      : null;
  } catch {
    lastBuyHint.value = null;
  }
}
const nameSuggest = {
  ...(baseSuggest as unknown as object),
  onPick: (p: unknown, row: Record<string, unknown>) => {
    (baseSuggest as unknown as { onPick: (p: unknown, row: Record<string, unknown>) => void }).onPick(p, row);
    void showLastBuyHint((p as { id: number }).id);
  },
} as unknown as ProSuggest;

const entryColumns: ProColumn[] = [
  {
    key: 'code',
    title: '商品编码',
    width: 90,
    lockedWhen: (row) => (row as PurchaseRow).productId != null,
    defaultHidden: true,
  },
  {
    key: 'name',
    title: '商品名称',
    width: 230,
    placeholder: '输入商品名称/规格/编码/别名',
    suggest: nameSuggest,
    lockedWhen: (row) => (row as PurchaseRow).productId != null,
  },
  { key: 'spec', title: '规格型号', width: 130, lockedWhen: (row) => (row as PurchaseRow).productId != null },
  { key: 'brand', title: '品牌', width: 90, lockedWhen: (row) => (row as PurchaseRow).productId != null, defaultHidden: true },
  { key: 'unit', title: '单位', width: 80, align: 'center', lockedWhen: (row) => (row as PurchaseRow).productId != null },
  { key: 'qty', title: '数量', width: 100, align: 'right', inputMode: 'decimal', minimalDecimal: true },
  { key: 'price', title: '进货单价', width: 110, align: 'right', inputMode: 'decimal', placeholder: '进货价' },
  {
    key: 'amount',
    title: '金额',
    width: 120,
    align: 'right',
    editable: false,
    format: (row) => {
      const r = row as PurchaseRow;
      return lineAmountOf(r) === '' ? '' : money(lineAmountOf(r));
    },
  },
  { key: 'remark', title: '备注' },
];

// 合计：逐行金额（已取整）再累加，与服务端 totalOf 同口径——不能对原始数量/单价累加后
// 一次性取整，那样尾差归属与单据行不一致。
const totalAmount = computed(() =>
  rows.value.reduce((s, r) => {
    const a = lineAmountOf(r);
    return a === '' ? s : sumText(s, a);
  }, '0.00'),
);
const entrySummary = computed(() => [{ label: '金额', value: money(totalAmount.value) }]);

function insertRow(index: number) {
  rows.value.splice(index, 0, emptyRow());
}
function deleteRow(index: number) {
  rows.value.splice(index, 1);
  if (rows.value.length === 0) rows.value.push(emptyRow());
}

// ---------------- 装载（编辑模式 ?edit=<id>）/ 保存 ----------------
const editId = computed(() => (route.query.edit ? Number(route.query.edit) : null));
const expectedVersion = ref<number | null>(null);
const orderNo = ref<string | null>(null);

const { data: editDetail } = useQuery({
  queryKey: ['purchase', 'detail-form', editId],
  queryFn: () => purchaseApi.purchaseDetail({ id: editId.value! }),
  enabled: computed(() => editId.value != null),
});
watch(editDetail, (d) => {
  if (!d || editId.value == null) return;
  if (!d.canEdit) {
    toastSuccess('该进货单已作废，不可编辑');
    void router.push('/purchase/list');
    return;
  }
  orderNo.value = d.orderNo;
  supplierName.value = d.supplierName;
  purchaseDate.value = d.purchaseDate;
  remark.value = d.remark;
  expectedVersion.value = d.version;
  rows.value = (d.items ?? []).map((i) => ({
    productId: i.productId,
    code: i.productCode ?? '',
    brand: i.brandName ?? '',
    name: i.productName,
    spec: i.spec ?? '',
    unit: i.unitName ?? '',
    qty: i.qty,
    price: i.unitPrice,
  }));
  if (rows.value.length === 0) rows.value.push(emptyRow());
}, { immediate: true });

const cellErrors = ref<ProCellError[]>([]);

// 幂等键（2026-10-21 审计加固）：新建进货单的一次提交意图一个键，重试沿用 → 只入库一次
const submitIntent = ref<SubmitIntent | null>(null);

const saveMutate = useMutation({
  mutationFn: (input: Record<string, unknown>) => {
    if (editId.value != null) {
      return purchaseApi.purchaseUpdate({ ...(input as object), id: editId.value, expectedVersion: expectedVersion.value! } as never);
    }
    if (!submitIntent.value) submitIntent.value = newSubmitIntent('purchase-create');
    return purchaseApi.purchaseCreate(input as never, { idempotencyKey: submitIntent.value.key });
  },
  onSuccess: (d: PurchaseDto) => {
    submitIntent.value = null; // 成功后作废本次意图，下次保存用新键
    void queryClient.invalidateQueries({ queryKey: ['purchase'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    toastSuccess(editId.value != null ? `已保存 ${d.orderNo}` : `已入库 ${d.orderNo}，金额 ${money(d.totalAmount)}`);
    void router.push('/purchase/list');
  },
});

function validate(): { supplierName: string | null; purchaseDate: string; remark: string | null; items: Array<{ productId: number; qty: string; unitPrice: string }> } | null {
  cellErrors.value = [];
  const items: Array<{ productId: number; qty: string; unitPrice: string }> = [];
  rows.value.forEach((r, idx) => {
    if (!isEffective(r)) return;
    const qty = toNum(r.qty);
    const price = r.price == null || r.price === '' ? NaN : toNum(r.price);
    let bad = false;
    if (!(qty > 0)) {
      cellErrors.value = [...cellErrors.value, { row: idx, key: 'qty', message: '数量须大于 0' }];
      bad = true;
    }
    if (Number.isNaN(price) || price < 0) {
      cellErrors.value = [...cellErrors.value, { row: idx, key: 'price', message: '进货价不正确' }];
      bad = true;
    }
    if (bad) return;
    items.push({ productId: r.productId!, qty: toFixed2(r.qty), unitPrice: toFixed2(r.price) });
  });
  if (items.length === 0 || cellErrors.value.length > 0) return null;
  return { supplierName: supplierName.value, purchaseDate: purchaseDate.value, remark: remark.value, items };
}

// 提交前归一到 canonical 两位文本。用 moneyText（Decimal half-up）而不是
// `Number(v).toFixed(2)`——后者对 1.005 这类值会因浮点表示得到 "1.00"（正确是 "1.01"）。
function toFixed2(v: unknown): string {
  return moneyText(typeof v === 'number' || typeof v === 'string' ? v : '0');
}

const saving = ref(false);
async function onSave(keepHere: boolean) {
  const body = validate();
  if (!body) return;
  saving.value = true;
  try {
    const d = (await saveMutate.mutateAsync(body as never)) as PurchaseDto;
    if (keepHere && editId.value == null) {
      toastSuccess(`已入库 ${d.orderNo}`);
      rows.value = Array.from({ length: INITIAL_ROWS }, () => emptyRow());
      lastBuyHint.value = null;
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="flex h-full w-full flex-col">
    <!-- 单头 -->
    <div class="flex flex-none flex-wrap items-start gap-x-8 gap-y-2 px-4 pt-3">
      <field-row
        label="供应商"
        label-width="72px"
        label-align="right"
        class="text-muted"
      >
        <n-input
          v-model:value="supplierName"
          placeholder="可空，如 XX 批发部"
          maxlength="100"
          clearable
          style="width: 220px"
        />
      </field-row>
      <field-row
        label="进货日期"
        label-width="72px"
        label-align="right"
        class="text-muted"
      >
        <n-date-picker
          v-model:formatted-value="purchaseDate"
          type="date"
          class="w-[150px]"
          value-format="yyyy-MM-dd"
          :default-value="Date.now()"
        />
      </field-row>
      <field-row
        label="备注"
        label-width="72px"
        label-align="right"
        class="text-muted"
      >
        <n-input
          v-model:value="remark"
          placeholder="可空"
          maxlength="500"
          style="width: 260px"
        />
      </field-row>
    </div>

    <!-- 最近进货价提示（选品后的事实参考，纯展示） -->
    <div
      v-if="lastBuyHint"
      class="flex-none px-4 pt-1 text-xs text-muted"
    >
      {{ lastBuyHint }}
    </div>

    <!-- 明细 entry -->
    <div class="flex min-h-0 flex-1 flex-col px-4 pt-2">
      <pro-table
        mode="entry"
        caption="进货明细"
        persistence-key="purchase-form"
        :columns="entryColumns"
        :data="rows"
        :cell-errors="cellErrors"
        :summary="entrySummary"
        summary-label="合计"
        @insert-row="insertRow"
        @delete-row="deleteRow"
      />
    </div>

    <!-- 结算区 + actions -->
    <div class="flex flex-none items-center justify-between border-t border-line-weak px-4 py-3">
      <span
        v-if="orderNo"
        class="text-xs text-muted"
      >编辑：{{ orderNo }}</span>
      <span v-else />
      <div class="flex items-center gap-4">
        <span class="text-sm text-muted">合计</span>
        <span class="text-xl font-medium text-strong">{{ money(totalAmount) }}</span>
        <n-button @click="router.push('/purchase/list')">
          返回列表
        </n-button>
        <n-button
          type="primary"
          :loading="saving"
          @click="onSave(false)"
        >
          保存
        </n-button>
        <n-button
          v-if="editId == null"
          :disabled="saving"
          @click="onSave(true)"
        >
          保存并继续
        </n-button>
      </div>
    </div>
  </div>
</template>

