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
          第 {{ page }} / {{ pageCount }} 页
        </n-text>
        <n-text
          depth="3"
          class="text-12"
        >
          可见列 {{ visibleColsText }}
        </n-text>
        <n-text
          depth="3"
          class="text-12"
        >
          激活格 {{ activeCellText }}
        </n-text>
        <n-text
          depth="3"
          class="text-12"
        >
          最近双击 {{ lastDblclick }}
        </n-text>
        <n-text
          depth="3"
          class="text-12"
        >
          最近操作 {{ lastAction }}
        </n-text>
        <n-button
          size="tiny"
          @click="demoLoading = !demoLoading"
        >
          {{ demoLoading ? '关闭 loading' : '模拟 loading' }}
        </n-button>
        <n-button
          size="tiny"
          @click="demoEmpty = !demoEmpty"
        >
          {{ demoEmpty ? '恢复数据' : '模拟空数据' }}
        </n-button>
        <n-button
          size="tiny"
          @click="cellHighlightOn = !cellHighlightOn"
        >
          {{ cellHighlightOn ? '关闭描框' : '开启描框' }}
        </n-button>
        <n-button
          size="tiny"
          @click="gridLinesOn = !gridLinesOn"
        >
          {{ gridLinesOn ? '关闭网格线' : '开启网格线' }}
        </n-button>
        <n-button
          size="tiny"
          @click="borderedOn = !borderedOn"
        >
          {{ borderedOn ? '关闭外框' : '开启外框' }}
        </n-button>
        <n-button
          size="tiny"
          @click="displayRef?.resetWidths()"
        >
          重置列宽
        </n-button>
      </div>
      <div class="h-80">
        <data-table
          ref="displayRef"
          v-model:selected-keys="selectedKeys"
          row-key="id"
          caption="演示数据"
          persistence-key="dev.table.display"
          selectable
          show-index
          scrollbar-mode="strip"
          :start-index="(page - 1) * PAGE_SIZE + 1"
          :data="demoData"
          :columns="displayColumns"
          :loading="demoLoading"
          :cell-highlight="cellHighlightOn"
          :grid-lines="gridLinesOn"
          :bordered="borderedOn"
          @cell-click="onCellClick"
          @row-dblclick="onDemoDblclick"
        >
          <template #amount="{ row }">
            <span class="font-mono">{{ money(row.amount) }}</span>
          </template>
          <template #actions="{ row }">
            <n-button
              text
              type="primary"
              @click.stop="onActionClick(row)"
            >
              查看
            </n-button>
          </template>
        </data-table>
      </div>
      <div class="flex items-center justify-between">
        <n-text
          depth="3"
          class="text-12"
        >
          共 {{ allRows.length }} 条
        </n-text>
        <n-pagination
          v-model:page="page"
          :page-size="PAGE_SIZE"
          :item-count="allRows.length"
        />
      </div>
    </section>
    <section class="flex flex-col gap-2">
      <n-text
        depth="1"
        tag="h2"
        class="text-14 font-medium"
      >
        DataTable（auto 高度）
      </n-text>
      <data-table
        height="auto"
        row-key="id"
        caption="自动高度演示"
        :column-settings="false"
        :data="allRows.slice(0, 2)"
        :columns="autoColumns"
      />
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
        <n-button
          size="tiny"
          @click="entryRef?.resetWidths()"
        >
          重置列宽
        </n-button>
        <n-button
          size="tiny"
          @click="multiSuggestEnabled = !multiSuggestEnabled"
        >
          候选模式：{{ multiSuggestEnabled ? '多选' : '单选' }}
        </n-button>
        <n-text
          depth="3"
          class="text-12"
        >
          行数 {{ lines.length }}
        </n-text>
      </div>
      <n-text
        depth="3"
        class="text-12"
      >
        候选测试：开关（>100 条截断） · 电缆（20 条滚动） · 超长（省略） · 慢（加载骨架） · zzzz（空态） · 当前{{ multiSuggestEnabled ? '多选（Ctrl+Space 勾选 / Enter 确认）' : '单选' }}
      </n-text>
      <entry-table
        ref="entryRef"
        caption="销售明细"
        persistence-key="dev.table.entry"
        :rows="lines"
        :columns="visibleLineColumns"
        :max-height="340"
        :cell-errors="cellErrors"
        :summary="summarySegments"
        @cell-change="onCellChange"
        @insert-row="onInsertRow"
        @delete-row="onDeleteRow"
        @copy-row-above="onCopyRowAbove"
      >
        <template #lead>
          <column-settings
            :columns="entryPanelColumns"
            :can-reset="entryCanReset"
            @toggle="toggleEntryColumn"
            @reset="resetEntryColumns"
          >
            <template #trigger>
              <n-button
                text
                title="配置展示列"
                aria-label="配置展示列"
              >
                <app-icon
                  name="columns-3"
                  class="text-14"
                />
              </n-button>
            </template>
          </column-settings>
        </template>
      </entry-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { NButton } from 'naive-ui';
import { money, groupDigits } from '@/utils/format';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import DataTable from '@/components/ui/table/data-table/DataTable.vue';
import EntryTable from '@/components/ui/table/entry-table/EntryTable.vue';
import ColumnSettings from '@/components/ui/table/shared/ColumnSettings.vue';
import type { EntryTableInstance } from '@/components/ui/table/entry-table/instance';
import type { DataTableInstance } from '@/components/ui/table/data-table/instance';
import type { DataTableColumn } from '@/components/ui/table/data-table/types';
import { defineSuggest } from '@/components/ui/table/entry-table/types';
import type { EntryColumn, EntryCellError } from '@/components/ui/table/entry-table/types';
import type { TableSummarySegment } from '@/components/ui/table/shared/summary-types';
import type { TablePanelColumn } from '@/components/ui/table/shared/column-settings-types';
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

const PAGE_SIZE = 20;
const page = ref(1);
const selectedKeys = ref<string[]>([]);
const activeCellText = ref('');
const lastDblclick = ref('');
const lastAction = ref('');
const demoLoading = ref(false);
const demoEmpty = ref(false);
const cellHighlightOn = ref(true);
const gridLinesOn = ref(false);
const borderedOn = ref(false);
const displayRef = ref<DataTableInstance | null>(null);

const pageCount = computed(() => Math.max(1, Math.ceil(allRows.length / PAGE_SIZE)));

const pageRows = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE;
  return allRows.slice(start, start + PAGE_SIZE);
});

const demoData = computed(() => (demoEmpty.value ? [] : pageRows.value));

const visibleColsText = computed(
  () => displayRef.value?.getVisibleColumns().map((column) => column.title).join('、') ?? '',
);

function onCellClick(row: DemoRow, _index: number, columnKey: string): void {
  activeCellText.value = `${row.name} / ${columnKey}`;
}

function onDemoDblclick(row: DemoRow, _index: number, key?: string): void {
  lastDblclick.value = `${row.name} / ${key ?? '无列'}`;
}

function onActionClick(row: DemoRow): void {
  lastAction.value = row.name;
}

const displayColumns: DataTableColumn<DemoRow>[] = [
  { key: 'name', title: '商品名称', width: 200, fixed: 'left' },
  { key: 'spec', title: '规格', flex: 1, minWidth: 120 },
  { key: 'unit', title: '单位', width: 80, align: 'center' },
  { key: 'qty', title: '数量', width: 100, align: 'right' },
  { key: 'amount', title: '金额', width: 140, align: 'right', slot: 'amount' },
  {
    key: 'status',
    title: '状态',
    width: 90,
    align: 'center',
    format: (row) => (row.status === 'ok' ? '正常' : '预警'),
  },
  {
    key: 'actions',
    title: '操作',
    width: 100,
    fixed: 'right',
    slot: 'actions',
  },
];

const autoColumns: DataTableColumn<DemoRow>[] = [
  { key: 'name', title: '商品名称', width: 600 },
  { key: 'spec', title: '规格', width: 400 },
  { key: 'status', title: '状态', width: 300, align: 'center' },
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
const cellErrors = ref<EntryCellError[]>([]);

function onCellChange(info: {
  rowKey: string;
  key: string;
  value: string;
  source: 'input' | 'commit' | 'cancel';
}): void {
  lineOps.setCell(info.rowKey, info.key, info.value);
  const line = lines.value.find((candidate) => String(candidate.key) === info.rowKey);
  if (line) recalcRow(line);
}

function onInsertRow(info: { afterRowKey: string }): void {
  lineOps.insertBelow(info.afterRowKey);
}

function onDeleteRow(info: { rowKey: string }): void {
  lineOps.remove(info.rowKey);
}

function onCopyRowAbove(info: { rowKey: string }): void {
  lineOps.copyAboveInto(info.rowKey, keepLineKey);
}

function keepLineKey(target: DemoLine, source: DemoLine): void {
  const key = target.key;
  Object.assign(target, source);
  target.key = key;
}

interface DemoProduct {
  id: string;
  name: string;
  spec: string;
  unit: string;
  purchasePrice: string;
  salePrice: string;
  remark: string;
}

const BASE_PRODUCTS: DemoProduct[] = [
  {
    id: 'p-wall-switch',
    name: '墙壁开关',
    spec: '86 型',
    unit: '个',
    purchasePrice: '7.50',
    salePrice: '12.50',
    remark: '家用 10A',
  },
  {
    id: 'p-led',
    name: 'LED 灯泡',
    spec: 'E27 5W 暖白',
    unit: '个',
    purchasePrice: '2.10',
    salePrice: '3.80',
    remark: '低功耗',
  },
  {
    id: 'p-pvc',
    name: 'PVC 线管',
    spec: 'φ20',
    unit: '卷',
    purchasePrice: '4.10',
    salePrice: '6.20',
    remark: '',
  },
  {
    id: 'p-breaker',
    name: '空气开关',
    spec: '1P 16A',
    unit: '个',
    purchasePrice: '22.00',
    salePrice: '28.00',
    remark: '家用配电',
  },
  {
    id: 'p-socket',
    name: '插座面板',
    spec: '五孔',
    unit: '个',
    purchasePrice: '6.50',
    salePrice: '9.90',
    remark: '带保护门',
  },
];

const EDGE_PRODUCTS: DemoProduct[] = [
  {
    id: 'edge-long-name',
    name: '超长商品名称：工业级阻燃铜芯聚氯乙烯绝缘电线电缆 BV-450/750V 2.5平方毫米 红色 100米/卷（含税）',
    spec: 'BV-450/750V 2.5mm²',
    unit: '卷',
    purchasePrice: '185.00',
    salePrice: '236.00',
    remark: '长名称应单行省略并显示完整 title',
  },
  {
    id: 'edge-long-spec',
    name: '超长规格电缆',
    spec: 'GB/T 5023.3-2008 IEC 60227-3 450/750V 2.5mm² 多股铜芯 聚氯乙烯绝缘 红色 100m/卷 ±0.5% 阻燃护套',
    unit: '卷',
    purchasePrice: '198.50',
    salePrice: '245.00',
    remark: '超长规格省略测试',
  },
  {
    id: 'edge-empty-spec',
    name: '空规格商品',
    spec: '',
    unit: '个',
    purchasePrice: '0.00',
    salePrice: '1.00',
    remark: '',
  },
  {
    id: 'edge-short-name',
    name: 'A',
    spec: '单字符名称',
    unit: '套件（含安装配件）',
    purchasePrice: '0.01',
    salePrice: '0.01',
    remark: '短名称、长单位与最小价格',
  },
  {
    id: 'edge-special',
    name: '开关<防水盖> & "防溅"',
    spec: '86型/10A/250V（含密封圈）',
    unit: '个',
    purchasePrice: '8.80',
    salePrice: '12.50',
    remark: '特殊字符 < > & " 转义测试',
  },
  {
    id: 'edge-large-price',
    name: '配电箱',
    spec: '12路 暗装',
    unit: '台',
    purchasePrice: '99999.99',
    salePrice: '1234567.89',
    remark: '超大价格边界',
  },
  {
    id: 'edge-slow',
    name: '慢加载测试商品',
    spec: '输入“慢”异步返回 600ms',
    unit: '个',
    purchasePrice: '1.00',
    salePrice: '2.00',
    remark: '加载骨架 3 行',
  },
];

const SWITCH_PRODUCTS: DemoProduct[] = Array.from({ length: 120 }, (_, index) => {
  const seq = String(index + 1).padStart(3, '0');
  const spec =
    index % 3 === 0
      ? `86 型 ${seq} 位`
      : index % 3 === 1
        ? `暗装 1P ${10 + (index % 50)}A`
        : `明装 5 孔 带USB ${index + 1} 代`;
  return {
    id: `switch-${seq}`,
    name: `通用开关 ${seq}`,
    spec,
    unit: index % 5 === 0 ? '个' : '套',
    purchasePrice: (3.2 + (index % 17) * 1.15).toFixed(2),
    salePrice: (5.8 + (index % 13) * 1.35).toFixed(2),
    remark: index % 7 === 0 ? `整件 ${12 + (index % 8)} 只装箱，长备注用于省略测试……` : '',
  };
});

const CABLE_COLORS = ['红', '蓝', '黄绿'];
const CABLE_PRODUCTS: DemoProduct[] = Array.from({ length: 20 }, (_, index) => {
  const seq = String(index + 1).padStart(2, '0');
  return {
    id: `cable-${seq}`,
    name: `电缆 ${seq} 号`,
    spec:
      index % 2 === 0
        ? `BV 2.5mm² ${CABLE_COLORS[index % 3]} 100m`
        : `YJV 3×${(2.5 + (index % 4) * 1.5).toFixed(1)}mm² 1kV ${15 + index}m`,
    unit: '卷',
    purchasePrice: (120 + index * 7.5).toFixed(2),
    salePrice: (168 + index * 9.2).toFixed(2),
    remark: index % 4 === 0 ? '成卷包装，含合格证' : '',
  };
});

const PRODUCT_POOL: DemoProduct[] = [
  ...BASE_PRODUCTS,
  ...EDGE_PRODUCTS,
  ...SWITCH_PRODUCTS,
  ...CABLE_PRODUCTS,
];

const productSuggestColumns = [
  { key: 'name', title: '名称', width: 180, minWidth: 96 },
  { key: 'spec', title: '规格', width: 180, minWidth: 96 },
  { key: 'unit', title: '单位', width: 72, minWidth: 60, align: 'center' as const },
  { key: 'purchasePrice', title: '进货价', width: 96, minWidth: 80, align: 'right' as const },
  { key: 'salePrice', title: '销售价', width: 96, minWidth: 80, align: 'right' as const },
  { key: 'remark', title: '备注', width: 176, minWidth: 88 },
];

function searchProductPool(keyword: string): DemoProduct[] | Promise<DemoProduct[]> {
  const lower = keyword.toLowerCase();
  const matched = PRODUCT_POOL.filter(
    (product) =>
      product.name.toLowerCase().includes(lower) ||
      product.spec.toLowerCase().includes(lower),
  );
  if (lower === '慢') {
    return new Promise((resolve) => {
      window.setTimeout(() => resolve(matched), 600);
    });
  }
  return matched;
}

function fillProductLine(row: DemoLine, item: DemoProduct): void {
  row.productId = item.id;
  row.name = item.name;
  row.spec = item.spec;
  row.unit = item.unit;
  row.price = item.salePrice;
  row.qty = '1';
  recalcRow(row);
}

const productSuggest = defineSuggest<DemoProduct, DemoLine>({
  search: searchProductPool,
  itemKey: (item) => item.id,
  persistenceKey: 'dev.product-suggest',
  columns: productSuggestColumns,
  onPick(item, ctx) {
    fillProductLine(ctx.row, item);
    lineOps.ensureTailBlank();
  },
  pickJumpTo: 'qty',
});

const multiProductSuggest = defineSuggest<DemoProduct, DemoLine>({
  search: searchProductPool,
  itemKey: (item) => item.id,
  selectionMode: 'multiple',
  persistenceKey: 'dev.product-suggest',
  columns: productSuggestColumns,
  onPickMany(items, ctx) {
    let currentKey = ctx.rowKey;
    let currentRow = ctx.row;
    items.forEach((item, index) => {
      if (index > 0) {
        const nextKey = lineOps.insertBelow(currentKey);
        if (nextKey == null) return;
        const nextRow = lines.value.find((candidate) => String(candidate.key) === nextKey);
        if (!nextRow) return;
        currentKey = nextKey;
        currentRow = nextRow;
      }
      fillProductLine(currentRow, item);
    });
    lineOps.ensureTailBlank();
    const index = lines.value.findIndex((line) => String(line.key) === currentKey);
    const nextLine =
      index >= 0
        ? lines.value
            .slice(index + 1)
            .find((line) => line.productId == null && line.name.trim() === '')
        : undefined;
    if (!nextLine) return;
    return { rowKey: String(nextLine.key), columnKey: 'name' };
  },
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
    hideable: false,
  },
  { key: 'spec', title: '规格', width: 120, editable: false, hideable: false },
  {
    key: 'unit',
    title: '单位',
    width: 70,
    align: 'center',
    editable: false,
    hideable: false,
  },
  {
    key: 'qty',
    title: '数量',
    width: 90,
    align: 'right',
    inputMode: 'decimal',
    minimalDecimal: true,
    emptyDefault: '1',
    min: '0',
    warnZero: true,
    hideable: false,
  },
  {
    key: 'price',
    title: '单价',
    width: 100,
    align: 'right',
    inputMode: 'decimal',
    emptyDefault: '0',
    warnZero: true,
    hideable: false,
  },
  {
    key: 'discountRate',
    title: '折扣率',
    width: 90,
    align: 'right',
    inputMode: 'decimal',
    minimalDecimal: true,
    emptyDefault: '100',
    min: '0',
    max: '100',
  },
  {
    key: 'amount',
    title: '金额',
    width: 120,
    align: 'right',
    editable: false,
    emptyDefault: '0',
    format: (row) => groupDigits(row.amount),
    blankWhen: (row) => row.productId == null && row.name.trim() === '',
    hideable: false,
  },
  {
    key: 'remark',
    title: '备注',
    inputMode: 'text',
    flex: 1,
    minWidth: 120,
  },
];

const hiddenEntryKeys = ref<Set<string>>(new Set());
const multiSuggestEnabled = ref(true);

const visibleLineColumns = computed(() =>
  lineColumns
    .filter((column) => !hiddenEntryKeys.value.has(String(column.key)))
    .map((column) =>
      String(column.key) === 'name' && multiSuggestEnabled.value
        ? { ...column, suggest: multiProductSuggest }
        : column,
    ),
);

const entryPanelColumns = computed<TablePanelColumn[]>(() =>
  lineColumns.map((column) => {
    const key = String(column.key);
    return {
      key,
      title: column.title,
      visible: !hiddenEntryKeys.value.has(key),
      hideable: column.hideable !== false,
    };
  }),
);

const entryCanReset = computed(() => hiddenEntryKeys.value.size > 0);

function toggleEntryColumn(key: string): void {
  const column = lineColumns.find((candidate) => String(candidate.key) === key);
  if (!column || column.hideable === false) return;
  const next = new Set(hiddenEntryKeys.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  hiddenEntryKeys.value = next;
}

function resetEntryColumns(): void {
  hiddenEntryKeys.value = new Set();
}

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
  const firstIndex = filled[0];
  if (firstIndex == null) return;
  const line = lines.value[firstIndex];
  if (!line) return;
  const rowKey = String(line.key);
  cellErrors.value = [
    { rowKey, key: 'qty', message: '数量必须大于 0' },
    { rowKey, key: 'price', message: '单价不能为 0' },
  ];
  entryRef.value?.focusCell(rowKey, 'qty');
}

function clearMarks(): void {
  cellErrors.value = [];
}
</script>
