<template>
  <div class="flex h-full flex-col gap-4 overflow-auto p-4">
    <section class="flex flex-col gap-2">
      <n-text
        depth="1"
        tag="h2"
        class="text-14 font-medium"
      >
        DataTable（数据展示）
      </n-text>
      <div class="flex items-center gap-2">
        <n-text
          depth="3"
          class="text-12"
        >
          已选 {{ selectedKeys.length }} 项
        </n-text>
        <n-text
          depth="3"
          class="text-12"
        >
          排序 {{ sorterText }}
        </n-text>
        <n-button
          size="tiny"
          @click="remoteSim = !remoteSim"
        >
          {{ remoteSim ? '切回本地分页' : '模拟 remote 分页' }}
        </n-button>
      </div>
      <div class="h-80">
        <data-table
          v-if="!remoteSim"
          v-model:selected-keys="selectedKeys"
          v-model:sorter="sorter"
          row-key="id"
          caption="演示数据"
          persistence-key="dev.table.display"
          selectable
          :auto-baseline="false"
          :data="allRows"
          :columns="displayColumns"
          :pagination="{ mode: 'local', pageSize: 20 }"
        >
          <template #amount="{ row }">
            <span class="font-mono">{{ money(row.amount) }}</span>
          </template>
        </data-table>
        <data-table
          v-else
          v-model:selected-keys="selectedKeys"
          v-model:sorter="sorter"
          v-model:page="page"
          row-key="id"
          caption="演示数据"
          persistence-key="dev.table.display"
          selectable
          remote
          :auto-baseline="false"
          :data="remotePageRows"
          :columns="displayColumns"
          :pagination="{ mode: 'remote', total: allRows.length }"
        >
          <template #amount="{ row }">
            <span class="font-mono">{{ money(row.amount) }}</span>
          </template>
        </data-table>
      </div>
    </section>
    <section class="flex flex-col gap-2">
      <n-text
        depth="1"
        tag="h2"
        class="text-14 font-medium"
      >
        EntryTable（开单）
      </n-text>
      <div class="flex items-center gap-2">
        <n-button
          size="tiny"
          @click="() => void simulateSaveError()"
        >
          模拟保存失败标错
        </n-button>
        <n-button
          size="tiny"
          @click="clearMarks"
        >
          清除标记
        </n-button>
        <n-text
          depth="3"
          class="text-12"
        >
          行数 {{ lines.length }}
        </n-text>
      </div>
      <entry-table
        ref="entryRef"
        caption="销售明细"
        persistence-key="dev.table.entry"
        :data="lines"
        :columns="lineColumns"
        :max-height="340"
        :cell-errors="cellErrors"
        :summary="summarySegments"
        @insert-row="lineOps.insertAt"
        @delete-row="lineOps.removeAt"
        @copy-row-above="(i) => lineOps.copyAboveInto(i, keepLineKey)"
      />
    </section>
  </div>
</template>

<script setup lang="ts">
import { NButton } from 'naive-ui';
import { money, groupDigits } from '@/utils/format';
import DataTable from '@/components/ui/table/data-table/DataTable.vue';
import EntryTable from '@/components/ui/table/entry-table/EntryTable.vue';
import type { EntryTableInstance } from '@/components/ui/table/entry-table/instance';
import type { DisplayColumn } from '@/components/ui/table/core/column';
import { defineSuggest } from '@/components/ui/table/core/column';
import type { EntryColumn } from '@/components/ui/table/core/column';
import type { TableSorterState, TableSummarySegment, TableCellError } from '@/components/ui/table/core/types';
import { useEntryLines } from '@/components/ui/table/entry-table/use-entry-lines';

defineOptions({ name: 'DevTableDemo' });

interface DemoRow {
  id: string;
  name: string;
  spec: string;
  unit: string;
  amount: string;
  qty: string;
  status: 'ok' | 'warn';
}

const NAMES = ['墙壁开关', 'LED 灯泡', 'PVC 线管', '空气开关', '插座面板', '电线卷', '配电箱', '胶布'];
const SPECS = ['86 型', 'E27 5W', 'φ20', '1P 16A', '五孔', '2.5mm²', '12 路', '电工级'];

const allRows: DemoRow[] = Array.from({ length: 53 }, (_, i) => ({
  id: `r${String(i + 1).padStart(3, '0')}`,
  name: `${NAMES[i % NAMES.length]} ${Math.floor(i / NAMES.length) + 1} 号`,
  spec: SPECS[i % SPECS.length],
  unit: i % 3 === 0 ? '个' : i % 3 === 1 ? '卷' : '箱',
  amount: `${((i + 1) * 137) % 9000}.${(i * 7) % 100 < 10 ? '0' : ''}${(i * 7) % 100}`,
  qty: `${i + 1}`,
  status: i % 5 === 0 ? 'warn' : 'ok',
}));

const remoteSim = ref(false);
const page = ref(1);
const selectedKeys = ref<string[]>([]);
const sorter = ref<TableSorterState | null>(null);
const sorterText = computed(() =>
  sorter.value?.order == null ? '未排序' : `${sorter.value.key} ${sorter.value.order}`,
);

const remotePageRows = computed(() => {
  const start = (page.value - 1) * 20;
  return allRows.slice(start, start + 20);
});

const displayColumns: DisplayColumn<DemoRow>[] = [
  { key: 'name', title: '商品名称', sorter: true, sortFn: 'text' },
  { key: 'spec', title: '规格', width: 110, lockWidth: true },
  { key: 'unit', title: '单位', width: 80, lockWidth: true, align: 'center' },
  { key: 'qty', title: '数量', width: 100, lockWidth: true, align: 'right', sorter: true },
  { key: 'amount', title: '金额', width: 140, lockWidth: true, align: 'right', sorter: true, slot: 'amount' },
  {
    key: 'status',
    title: '状态',
    width: 90,
    lockWidth: true,
    align: 'center',
    sorter: true,
    format: (row) => (row.status === 'ok' ? '正常' : '预警'),
    weakWhen: (row) => row.status === 'warn',
  },
];

interface DemoLine {
  key: number;
  productId: string | null;
  name: string;
  spec: string;
  unit: string;
  qty: string;
  price: string;
  discountRate: string;
  amount: string;
}

let lineKeySeq = 0;

function createLine(): DemoLine {
  lineKeySeq += 1;
  return { key: lineKeySeq, productId: null, name: '', spec: '', unit: '', qty: '1', price: '0', discountRate: '100', amount: '0.00' };
}

const lineOps = useEntryLines<DemoLine>({
  createLine,
  initialBlankCount: 8,
  isFilled: (line) => line.productId != null || line.name.trim() !== '',
});

const lines = lineOps.lines;

const entryRef = ref<EntryTableInstance | null>(null);
const cellErrors = ref<TableCellError[]>([]);

function keepLineKey(target: DemoLine, source: DemoLine): void {
  const key = target.key;
  Object.assign(target, source);
  target.key = key;
}

const PRODUCT_POOL = [
  { id: 'p1', name: '墙壁开关', spec: '86 型', unit: '个', price: '12.50' },
  { id: 'p2', name: 'LED 灯泡', spec: 'E27 5W', unit: '个', price: '3.80' },
  { id: 'p3', name: 'PVC 线管', spec: 'φ20', unit: '卷', price: '6.20' },
  { id: 'p4', name: '空气开关', spec: '1P 16A', unit: '个', price: '28.00' },
  { id: 'p5', name: '插座面板', spec: '五孔', unit: '个', price: '9.90' },
];

const productSuggest = defineSuggest<(typeof PRODUCT_POOL)[number], DemoLine>({
  search(keyword) {
    const lower = keyword.toLowerCase();
    return PRODUCT_POOL.filter(
      (p) => p.name.toLowerCase().includes(lower) || p.spec.toLowerCase().includes(lower),
    );
  },
  columns: [
    { key: 'name', title: '名称', width: 140 },
    { key: 'spec', title: '规格', width: 100, secondary: () => '' },
    { key: 'unit', title: '单位', width: 60, align: 'center' },
    { key: 'price', title: '参考价', width: 90, align: 'right' },
  ],
  onPick(item, row) {
    row.productId = item.id;
    row.name = item.name;
    row.spec = item.spec;
    row.unit = item.unit;
    row.price = item.price;
    row.qty = '1';
    recalcRow(row);
    lineOps.ensureTailBlank();
  },
  pickJumpTo: 'qty',
});

function recalcRow(row: DemoLine): void {
  const discounted = moneyToNumber(row.price) * (moneyToNumber(row.discountRate) / 100);
  row.amount = (discounted * moneyToNumber(row.qty)).toFixed(2);
}

function moneyToNumber(v: string): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

const lineColumns: EntryColumn<DemoLine>[] = [
  {
    key: 'name',
    title: '品名',
    width: 220,
    inputMode: 'text',
    suggest: productSuggest,
    lockedWhen: (row) => row.productId != null,
    onChange: () => {},
  },
  { key: 'spec', title: '规格', width: 120, lockWidth: true, editable: false },
  { key: 'unit', title: '单位', width: 70, lockWidth: true, align: 'center', editable: false },
  {
    key: 'qty',
    title: '数量',
    width: 90,
    lockWidth: true,
    align: 'right',
    inputMode: 'decimal',
    minimalDecimal: true,
    emptyDefault: '1',
    min: '0',
    warnZero: true,
    onChange: (row) => {
      recalcRow(row);
      lineOps.ensureTailBlank();
    },
  },
  {
    key: 'price',
    title: '单价',
    width: 100,
    lockWidth: true,
    align: 'right',
    inputMode: 'decimal',
    emptyDefault: '0',
    warnZero: true,
    onChange: (row) => recalcRow(row),
  },
  {
    key: 'discountRate',
    title: '折扣率',
    width: 90,
    lockWidth: true,
    align: 'right',
    inputMode: 'decimal',
    minimalDecimal: true,
    emptyDefault: '100',
    min: '0',
    max: '100',
    baselineBlankWhen: () => false,
    onChange: (row) => recalcRow(row),
  },
  {
    key: 'amount',
    title: '金额',
    width: 120,
    lockWidth: true,
    align: 'right',
    editable: false,
    emptyDefault: '0',
    format: (row) => groupDigits(row.amount),
    baselineBlankWhen: (row) => row.productId == null && row.name.trim() === '',
    hideable: false,
  },
  {
    key: 'remark',
    title: '备注',
    inputMode: 'text',
    weakWhen: () => false,
  },
];

const summarySegments = computed<TableSummarySegment[]>(() => {
  const total = lines.value.reduce((sum, line) => sum + moneyToNumber(line.amount), 0);
  const filled = lineOps.filledIndexes().length;
  return [
    { label: '商品', value: String(filled) },
    { label: '合计', value: money(total.toFixed(2)) },
  ];
});

function simulateSaveError(): void {
  const filled = lineOps.filledIndexes();
  if (filled.length === 0) return;
  cellErrors.value = [
    { row: filled[0]!, key: 'qty', message: '数量必须大于 0' },
    { row: filled[0]!, key: 'price', message: '单价不能为 0' },
  ];
  entryRef.value?.focusCell(filled[0]!, 'qty');
}

function clearMarks(): void {
  cellErrors.value = [];
}
</script>
