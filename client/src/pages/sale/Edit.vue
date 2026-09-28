<script setup lang="ts">
defineOptions({ name: 'SaleEdit' });
import { NButton, NCard, NInput, NSpin } from 'naive-ui';
import type { ICellRendererParams } from 'ag-grid-community';
import { useMutation, useQuery } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import { DEFAULT_TAX_RATE } from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import FormShell from '@/components/shells/FormShell.vue';
import { PosNumberCell } from './pos-cells';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { cmpMoney, lineAmountText, moneyText, subText, sumText, taxText } from '@/utils/money';
import { normTax } from './use-sale-lines';

/** 销售单编辑（3.3）：保存时服务端自动冲正重出（B6/D1）；结算金额驱动 + 默认翻转
 * （E3，2026-09-28）：散客单=实收代管禁用（悬停解释）；客户单=可输、缺省 0.00 挂账、
 * 全收一键置应收，落库标记服务端派生；客户下拉置顶"零售散客"项（walkin） */

interface EditLine {
  key: number;
  /** null = 自定义行（非库存商品，手打名称） */
  productId: number | null;
  name: string;
  code: string | null;
  spec: string | null;
  unitName: string | null;
  unit: string | null; // 自定义行手输单位（标准行由档案带出）
  listPrice: string | null; // 档案售价快照（只读展示；服务端在保存时按档案刷新，不随提交上送）
  qty: string | null;
  unitPrice: string | null;
  discountRate: number;
  taxRate: number; // 行级税率（自由输入 0–100 两位小数，0 = 免税）；提交前 normTax 归一
}

let seq = 1;

const router = useRouter();
const route = useRoute();
const orderId = Number(route.params.id);

const lines = ref<EditLine[]>([]);
// 实收按字面入账（金额驱动，E3）：留空=按新净额收清、挂账 0、部分实收；
// 散客禁用输入（D3 物理化），清客户回散客联动复位（见 customerId 声明后的 watch）
const pay = reactive<{ paidAmount: string | null }>({ paidAmount: null });
const remark = ref('');
const customerId = ref<number | null>(null);
// 散客↔客户边界：实收回默认（→散客=应收代管；→客户=0.00 挂账，由 paidDisplay 呈现）；
// 客户间切换保留已输值——与开单页同构（E3 默认翻转）
watch(customerId, (id, old) => {
  if ((id == null) !== (old == null)) pay.paidAmount = null;
});
const discountAmount = ref<string | null>(null);
const updatedAt = ref('');

const detailQuery = useQuery({
  queryKey: ['sale', 'detail', orderId],
  queryFn: () => salesApi.salesDetail({ id: orderId }),
});
const { data: detailData, isFetching } = detailQuery;

// 契约明细 → 行状态（仅初始化一次：编辑页数据不随后台 refetch 回灌覆盖未保存编辑）
watch(
  detailData,
  (d) => {
    if (!d || lines.value.length > 0) return;
    lines.value = (d.items ?? []).map((it) => ({
      key: seq++,
      productId: it.productId,
      name: it.productName,
      code: it.productCode,
      spec: it.spec,
      unitName: it.unitName,
      unit: it.unitName,
      listPrice: it.listPrice,
      qty: it.qty,
      unitPrice: it.unitPrice,
      discountRate: it.discountRate,
      taxRate: it.taxRate,
    }));
    pay.paidAmount = d.paidAmount;
    customerId.value = d.customerId;
    remark.value = d.remark ?? '';
    discountAmount.value =
      d.discountAmount != null && cmpMoney(d.discountAmount, '0') > 0 ? d.discountAmount : null;
    updatedAt.value = d.updatedAt;
  },
  { immediate: true },
);

const gross = computed(() =>
  sumText(...lines.value.map((l) => lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'))),
);
// 数量/税额合计（与开单页合计行同口径）：数量 canonical 求和后最简展示（20.00 → 20）；
// 税额 = Σ round2(行金额 × 归一税率)（折前口径）
const qtyTotal = computed(() =>
  String(Number(sumText(...lines.value.map((l) => l.qty ?? '0')))),
);
const taxTotal = computed(() =>
  sumText(
    ...lines.value.map((l) => taxText(lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'), normTax(l.taxRate))),
  ),
);
// 折前价税合计 = Σ行(金额 + 税额)——价税口径 2026-09-26：应收 = 折前价税 − 优惠（含税）
const grossWithTax = computed(() => sumText(gross.value, taxTotal.value));
// 整单优惠（D8）：与开单页同口径（钳制 0 ≤ 优惠 ≤ 折前价税合计）；已出库单冲正重出后现结流水按新净额重建
const discountValue = computed(() => {
  const raw = discountAmount.value;
  if (raw == null || cmpMoney(raw, '0') <= 0) return '0.00';
  return cmpMoney(raw, grossWithTax.value) > 0 ? moneyText(grossWithTax.value) : moneyText(raw);
});
const netTotal = computed(() => subText(grossWithTax.value, discountValue.value));

// 展示与提交统一模型（与开单页同构，E3 默认翻转）：散客单=应收代管（禁用+悬停解释）；
// 客户单=可输、缺省 0.00 挂账、全收一键置应收
const paidDisplay = computed(() =>
  customerId.value == null ? netTotal.value : (pay.paidAmount ?? '0.00'),
);

function collectFull() {
  pay.paidAmount = moneyText(netTotal.value);
}

function patch(key: number, part: Partial<EditLine>) {
  lines.value = lines.value.map((l) => (l.key === key ? { ...l, ...part } : l));
}

function removeLine(key: number) {
  if (lines.value.length > 1) {
    lines.value = lines.value.filter((x) => x.key !== key);
  }
}

const { mutate: saveMutate, isPending: saving } = useMutation({
  mutationFn: () =>
    salesApi.salesUpdate({
      id: orderId,
      customerId: customerId.value,
      saleDate: dayjs().format('YYYY-MM-DD'),
      remark: remark.value.trim() || null,
      discountAmount: discountValue.value,
      // 金额驱动（E3）：实收按字面入账（散客=应收代管，客户=输入值），超收钳制同开单页
      paidAmount:
        cmpMoney(paidDisplay.value, netTotal.value) > 0
          ? netTotal.value
          : paidDisplay.value,
      expectedUpdatedAt: updatedAt.value,
      items: lines.value
        .filter((l) => cmpMoney(l.qty ?? '0', '0') > 0)
        .map((l) => ({
          productId: l.productId,
          // 自定义行（productId 空）：名称/单位随行提交；标准行由商品档案带出
          name: l.productId == null ? (l.name.trim() || null) : null,
          unit: l.productId == null ? (l.unit?.trim() || null) : null,
          qty: l.qty!,
          unitPrice: l.unitPrice!,
          discountRate: l.discountRate,
          taxRate: normTax(l.taxRate),
          remark: null,
        })),
    }),
  onSuccess: () => {
    toastSuccess('保存成功');
    void router.push('/sale/list');
  },
});

/** 删除行按钮格 */
const EditDeleteCell = defineComponent({
  name: 'EditDeleteCell',
  props: { params: { type: Object, required: true } },
  setup(p) {
    return () => {
      const line = (p.params as ICellRendererParams<EditLine>).data;
      if (!line) return null;
      return h(
        NButton,
        { text: true, size: 'small', type: 'error', onClick: () => removeLine(line.key) },
        () => h(UiIcon, { name: 'trash', size: 14 }),
      );
    };
  },
});

const lineColumns: DataTableColumn<EditLine>[] = [
  {
    colId: 'product',
    headerName: '商品名称',
    flex: 1,
    minWidth: 180,
    // 自定义行（productId 空）无编码，只显示手打名称
    valueGetter: (p) => (p.data ? `${p.data.code ?? ''} ${p.data.name}`.trim() : ''),
  },
  {
    field: 'spec',
    headerName: '规格型号',
    width: 110,
    valueFormatter: (p) => p.value ?? '—',
  },
  {
    field: 'qty',
    headerName: '数量',
    width: 100,
    cellRenderer: PosNumberCell,
    cellRendererParams: {
      stringMode: true,
      min: '0',
      read: (row: EditLine) => row.qty,
      write: (row: EditLine, v: string | number | null) => patch(row.key, { qty: v as string | null }),
    },
  },
  { field: 'unitName', headerName: '单位', width: 60, valueFormatter: (p) => p.value ?? '—' },
  {
    field: 'listPrice',
    headerName: '档案售价',
    width: 90,
    valueFormatter: (p) => p.value ?? '—',
  },
  {
    field: 'unitPrice',
    headerName: '折后单价',
    width: 110,
    cellRenderer: PosNumberCell,
    cellRendererParams: {
      stringMode: true,
      min: '0',
      read: (row: EditLine) => row.unitPrice,
      write: (row: EditLine, v: string | number | null) =>
        patch(row.key, { unitPrice: v as string | null }),
    },
  },
  {
    field: 'discountRate',
    headerName: '折扣率',
    width: 90,
    cellRenderer: PosNumberCell,
    cellRendererParams: {
      min: 0.01,
      max: 100,
      read: (row: EditLine) => row.discountRate,
      write: (row: EditLine, v: string | number | null) =>
        patch(row.key, { discountRate: v == null ? 100 : (v as number) }),
    },
  },
  {
    colId: 'amount',
    headerName: '金额',
    width: 110,
    cellClass: 'ag-right-aligned-cell',
    headerClass: 'ag-right-aligned-header',
    valueGetter: (p) => (p.data ? lineAmountText(p.data.unitPrice ?? '0', p.data.qty ?? '0') : '0'),
    valueFormatter: (p) => money(p.value),
  },
  // 列序：金额 → 税率 → 税额（税率×金额=税额 的算式阅读序，与开单页/详情抽屉一致）
  {
    field: 'taxRate',
    headerName: '税率',
    width: 70,
    cellRenderer: PosNumberCell,
    cellRendererParams: {
      min: 0,
      max: 100,
      read: (row: EditLine) => row.taxRate,
      write: (row: EditLine, v: string | number | null) =>
        patch(row.key, { taxRate: v == null ? DEFAULT_TAX_RATE : (v as number) }),
    },
  },
  {
    colId: 'taxAmount',
    headerName: '税额',
    width: 90,
    cellClass: 'ag-right-aligned-cell',
    headerClass: 'ag-right-aligned-header',
    // normTax 归一后折算——预览与提交口径一致（预览 = 落库）
    valueGetter: (p) =>
      p.data
        ? taxText(lineAmountText(p.data.unitPrice ?? '0', p.data.qty ?? '0'), normTax(p.data.taxRate))
        : '0.00',
    valueFormatter: (p) => money(p.value),
  },
  {
    colId: 'actions',
    headerName: '',
    width: 40,
    resizable: false,
    cellRenderer: EditDeleteCell,
  },
];
</script>

<template>
  <form-shell>
    <n-spin
      v-if="isFetching && lines.length === 0"
      style="display: block; margin: 80px auto; width: fit-content"
    />
    <div
      v-else
      style="max-width: 1100px"
    >
      <h4 class="mb-[16px] text-xl font-semibold leading-[1.35] text-black/88">
        编辑销售单（保存后自动冲正重出）
      </h4>
      <data-table
        row-key="key"
        size="small"
        :grid-options="{ domLayout: 'autoHeight' }"
        :columns="lineColumns"
        :row-data="lines"
      />

      <div style="margin-top: 8px; text-align: right">
        <span style="margin-right: 12px">数量合计：{{ qtyTotal }}</span>
        <span style="margin-right: 12px">税额合计：{{ money(taxTotal) }}</span>
        <strong style="font-size: 16px">折前价税合计：{{ money(grossWithTax) }}</strong>
        <strong
          v-if="cmpMoney(discountValue, '0') > 0"
          style="font-size: 16px; margin-left: 12px"
        >
          折后应收：{{ money(netTotal) }}
        </strong>
      </div>

      <n-card
        size="small"
        style="margin-top: 16px"
      >
        <div style="display: flex; gap: 16px; flex-wrap: wrap; align-items: flex-start">
          <div>
            <span>客户（赊账/部分收款必选）</span>
            <div style="margin-top: 4px; width: 200px">
              <customer-select
                v-model:value="customerId"
                allow-clear
                walkin
                placeholder="散客"
              />
            </div>
          </div>
          <div>
            <span>整单优惠</span>
            <div style="margin-top: 4px">
              <money-input
                :model-value="discountAmount ?? ''"
                :precision="2"
                min="0"
                placeholder="0.00"
                style="width: 160px"
                @update:model-value="(v: string) => (discountAmount = v === '' ? null : v)"
              />
            </div>
          </div>
          <div>
            <span>实收金额</span>
            <div style="margin-top: 4px; display: flex; gap: 8px; align-items: center">
              <n-tooltip :disabled="customerId != null" trigger="hover">
                <template #trigger>
                  <money-input
                    :model-value="paidDisplay"
                    :precision="2"
                    min="0"
                    :disabled="customerId == null"
                    style="width: 160px"
                    @update:model-value="(v: string) => (pay.paidAmount = v === '' ? null : v)"
                  />
                </template>
                散客现结自动收清；挂账 / 部分收款请先选客户
              </n-tooltip>
              <n-button v-if="customerId != null" :focusable="false" @click="collectFull">
                全收
              </n-button>
            </div>
          </div>
          <div style="flex: 1; min-width: 200px">
            <span>备注</span>
            <div style="margin-top: 4px">
              <n-input
                v-model:value="remark"
                :maxlength="500"
              />
            </div>
          </div>
        </div>
      </n-card>
    </div>
    <template #footer>
      <n-button @click="router.push('/sale/list')">
        取消
      </n-button>
      <n-button
        type="primary"
        :loading="saving"
        @click="() => saveMutate()"
      >
        保存
      </n-button>
    </template>
  </form-shell>
</template>
