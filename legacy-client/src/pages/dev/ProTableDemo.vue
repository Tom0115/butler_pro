<script setup lang="ts">
import { computed, reactive, ref, toRaw } from 'vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import {
  defineSuggest,
  type ProCellError,
  type ProColumn,
  type ProRow,
  type ProSorterState,
  type ProSuggest,
} from '@/components/ui/pro-table';
import { productSuggest } from '@/components/domain/product-suggest';
import { toastUndo } from '@/api/toast';
import { money } from '@/utils/format';

defineOptions({ name: 'DevProTable' });

// 开发用演示页：ProTable 组件回归护栏载体（无菜单入口，URL 直达 /dev/pro-table）。
// ?mode=entry 开单形态（键盘流/候选/校验标记；?fixed=1 固定行、?real=1 真实商品接口、
// ?rows=N 性能基准）；默认 display 形态（排序/选择/分页/固定列/空态/加载——?empty=1 空数据）。
// 下方常驻 remote 演示区（服务端分页 + 远程排序的接线样板）。

const params = new URLSearchParams(window.location.search);
const entryMode = params.get('mode') === 'entry';
const fixedRows = params.has('fixed');
const emptyMode = params.has('empty');
// 首启自适应基线默认关（e2e 宽度断言锚定定义宽——基线引入数据依赖宽度会让回归脆弱），
// ?bl=1 显式开（基线行为用例载体）
const baselineMode = params.has('bl');

// ============================================================================
// entry 形态（移植自 EntryTableDemo，列名/行为对齐——e2e 断言锚点）
// ============================================================================

interface DemoRow extends ProRow {
  // 绑定系统商品的行标记（商品候选选中写入）：非空 = 身份字段（编码/名称/品牌/规格/单位）锁定
  productId: string | null;
  code: string;
  brand: string;
  name: string;
  spec: string;
  unit: string;
  qty: string | number | null;
  price: string | number | null;
  discount: string | number | null;
  remark: string;
}

const emptyRow = (): DemoRow => ({
  productId: null,
  code: '',
  brand: '',
  name: '',
  spec: '',
  unit: '',
  qty: null,
  price: null,
  // 折扣率默认 100（不打折）：显式落在格子里，与"空值按 100 参与计算"的口径互为印证
  discount: '100',
  remark: '',
});
const INITIAL_ROWS = 5;
const entryRows = reactive<DemoRow[]>(Array.from({ length: INITIAL_ROWS }, emptyRow));
const toNum = (v: unknown): number => Number(v) || 0;
const isEffective = (r: DemoRow) => String(r.name ?? '').trim() !== '';

// ---------------- 商品候选：静态数据 + 150ms 模拟延迟（覆盖异步与竞态），?real=1 走商品接口 ----------------

interface MockProduct {
  id: string;
  code: string;
  name: string;
  spec: string;
  brand: string;
  unit: string;
  price: string;
  purchasePrice: string;
  qty: string;
}
// 末两条为超长名称/规格样本：验证两行主列的各行省略、title 全文与命中高亮；
// 「空气开关」系列：同名不同规格样本 + 层内滚动场景（搜「开」命中 7 条超出可视触发滚动）
const MOCK_PRODUCTS: MockProduct[] = [
  { id: '1', code: '100001', name: '小型断路器', spec: 'NXB-63 2P C63', brand: '正泰', unit: '瓶', price: '3.50', purchasePrice: '2.60', qty: '120.00' },
  { id: '2', code: '100002', name: '小型断路器', spec: 'NXB-63 2P C40', brand: '正泰', unit: '罐', price: '3.00', purchasePrice: '2.20', qty: '48.00' },
  { id: '3', code: '100003', name: '雪碧', spec: '500ml', brand: '可口可乐', unit: '瓶', price: '3.50', purchasePrice: '2.60', qty: '96.00' },
  { id: '4', code: '100004', name: '农夫山泉', spec: '550ml', brand: '农夫山泉', unit: '瓶', price: '2.00', purchasePrice: '1.30', qty: '240.00' },
  { id: '5', code: '100005', name: '农夫山泉', spec: '1.5L', brand: '农夫山泉', unit: '瓶', price: '4.50', purchasePrice: '3.20', qty: '60.00' },
  { id: '6', code: '100006', name: '康师傅红烧牛肉面', spec: '袋装', brand: '康师傅', unit: '袋', price: '4.00', purchasePrice: '3.10', qty: '80.00' },
  { id: '7', code: '100007', name: '康师傅红烧牛肉面', spec: '桶装', brand: '康师傅', unit: '桶', price: '5.50', purchasePrice: '4.30', qty: '36.00' },
  { id: '8', code: '100008', name: '统一冰红茶', spec: '500ml', brand: '统一', unit: '瓶', price: '3.00', purchasePrice: '2.10', qty: '72.00' },
  { id: '9', code: '100009', name: '旺旺雪饼', spec: '84g', brand: '旺旺', unit: '袋', price: '6.00', purchasePrice: '4.50', qty: '30.00' },
  { id: '10', code: '100010', name: '奥利奥', spec: '97g 原味', brand: '亿滋', unit: '包', price: '7.50', purchasePrice: '5.80', qty: '25.00' },
  { id: '11', code: '100587', name: '德力西小型断路器空气开关家用漏电保护器带过载短路保护', spec: '2P 63A DZ47-60 漏电保护型', brand: '德力西', unit: '台', price: '68.00', purchasePrice: '46.50', qty: '45.00' },
  { id: '12', code: '100903', name: '飞利浦LED面板灯嵌入式600x600厨房卫生间办公室照明灯具', spec: '36W 4000K 中性白光 铝合金边框', brand: '飞利浦', unit: '片', price: '45.00', purchasePrice: '31.00', qty: '88.00' },
  { id: '13', code: '100904', name: '正泰空气开关', spec: 'NXB-63 1P C16', brand: '正泰', unit: '个', price: '9.90', purchasePrice: '6.80', qty: '200.00' },
  { id: '14', code: '100905', name: '正泰空气开关', spec: 'NXB-63 1P C25', brand: '正泰', unit: '个', price: '10.50', purchasePrice: '7.20', qty: '160.00' },
  { id: '15', code: '100906', name: '正泰空气开关', spec: 'NXB-63 2P C32', brand: '正泰', unit: '个', price: '19.80', purchasePrice: '13.60', qty: '90.00' },
  { id: '16', code: '100907', name: '正泰空气开关', spec: 'NXB-63 3P C40', brand: '正泰', unit: '个', price: '32.00', purchasePrice: '22.50', qty: '48.00' },
  { id: '17', code: '100908', name: '正泰空气开关', spec: 'NXB-63 4P C63', brand: '正泰', unit: '个', price: '49.00', purchasePrice: '34.00', qty: '36.00' },
  { id: '18', code: '100909', name: '正泰空气开关', spec: 'NXB-63 1P+N C20', brand: '正泰', unit: '个', price: '15.80', purchasePrice: '10.90', qty: '120.00' },
];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mockProductSuggest = defineSuggest<MockProduct>({
  search: async (keyword) => {
    await wait(150);
    const words = keyword.toLowerCase().split(/\s+/).filter(Boolean);
    // 与服务端 search_text 成分对齐：编码/名称/规格/品牌
    return MOCK_PRODUCTS.filter((p) => {
      const text = `${p.code} ${p.name} ${p.spec} ${p.brand}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  },
  itemKey: (p) => p.id,
  columns: [
    { key: 'code', title: '编码', width: 90 },
    { key: 'name', title: '商品', secondary: (p) => p.spec },
    { key: 'brand', title: '品牌', width: 90 },
    { key: 'unit', title: '单位', width: 48, align: 'center' },
    { key: 'price', title: '销售价', width: 84, align: 'right', render: (p) => money(p.price) },
    { key: 'purchasePrice', title: '进货价', width: 84, align: 'right', render: (p) => money(p.purchasePrice) },
    { key: 'qty', title: '库存', width: 90, align: 'right', render: (p) => p.qty },
  ],
  onPick: (p, row) => {
    row.productId = p.id;
    row.code = p.code;
    row.brand = p.brand;
    row.name = p.name;
    row.spec = p.spec;
    row.unit = p.unit;
    row.price = p.price;
    if (row.qty == null || row.qty === '') row.qty = '1';
  },
  pickJumpTo: 'qty',
  width: 800,
  // 空态主行单句（次行"回车跳下一格"由层统一附加，2026-10-05 弹层级空态规格）
  emptyText: '无匹配商品',
});
// real 模式复用领域适配器 product-suggest（EntrySuggest 形状）；行参数型 EntryRow 比 ProRow 窄，
// 经 defineSuggest 擦除后结构全兼容——演示页直接断言（领域适配器正式迁移时统一换 ProSuggest）
const nameSuggest = (params.has('real') ? productSuggest() : mockProductSuggest) as ProSuggest;

// 绑定系统商品的行锁身份字段（lockedWhen 行级锁，谓词 = 已选商品）
const lockIdentity = (row: Record<string, unknown>) => row.productId != null;

const entryColumns: ProColumn[] = [
  {
    key: 'code',
    title: '商品编码',
    width: 90,
    lockedWhen: lockIdentity,
    defaultHidden: true,
  },
  {
    key: 'name',
    title: '商品名称',
    width: 230,
    placeholder: '输入商品名称/规格/编码/别名',
    suggest: nameSuggest,
    lockedWhen: lockIdentity,
    movable: true,
  },
  { key: 'spec', title: '规格型号', width: 130, lockedWhen: lockIdentity },
  { key: 'brand', title: '品牌', width: 90, lockedWhen: lockIdentity, defaultHidden: true },
  { key: 'unit', title: '单位', width: 80, align: 'center', lockedWhen: lockIdentity },
  { key: 'qty', title: '数量', width: 100, align: 'right', inputMode: 'decimal', minimalDecimal: true },
  { key: 'price', title: '单价', width: 100, align: 'right', inputMode: 'decimal', warnZero: true },
  {
    key: 'discount',
    title: '折扣率',
    width: 90,
    align: 'right',
    inputMode: 'decimal',
    minimalDecimal: true,
    emptyDefault: '100',
    // 税率孪生（2026-10-05 定位时序回归载体）：openOnActivate + 同步 search + 无预选——
    // 与真实开单 taxRateSuggest（sale-suggests.ts）同范式，落格即弹的决策格路径靠它锁
    // "任何开法都贴锚格"的统一几何（e2e pro-table 折扣率用例）
    suggest: defineSuggest<{ rate: number }>({
      search: () => [100, 95, 90, 88, 85].map((rate) => ({ rate })),
      itemKey: (it) => String(it.rate),
      render: (it) => `${it.rate}%`,
      onPick: (it, row) => {
        (row as DemoRow).discount = it.rate;
      },
      openOnActivate: true,
      noInitialHighlight: true,
      width: 180,
    }),
    baselineBlankWhen: (row) => !isEffective(row as DemoRow),
    weakWhen: (row) => String((row as DemoRow).discount ?? '').trim() === '100',
    format: (row) => {
      const v = String((row as DemoRow).discount ?? '').trim();
      return v === '' ? '' : `${v}%`;
    },
  },
  {
    key: 'priceAfter',
    title: '折扣价',
    width: 100,
    align: 'right',
    editable: false,
    format: (row) => {
      const r = row as DemoRow;
      return toNum(r.qty) && toNum(r.price)
        ? money((toNum(r.price) * (toNum(r.discount) || 100)) / 100)
        : '';
    },
  },
  {
    key: 'amount',
    title: '金额',
    width: 130,
    align: 'right',
    editable: false,
    format: (row) => {
      const r = row as DemoRow;
      return isEffective(r)
        ? money((toNum(r.qty) * toNum(r.price) * (toNum(r.discount) || 100)) / 100)
        : '';
    },
  },
  // 备注不设 width = 弹性列：吃掉宽屏余量，也吸收其他列拖拽调宽的增量
  { key: 'remark', title: '备注' },
];

// 模拟校验失败标记（e2e 载体）：标两个格子验证红描边 / 输入即消 / 增删行全清
const demoCellErrors = ref<ProCellError[]>([]);
function mockValidationFail() {
  demoCellErrors.value = [
    { row: 0, key: 'qty', message: '数量必填且须为正数' },
    { row: 1, key: 'price', message: '单价格式不正确' },
  ];
}

function copyRowAbove(index: number) {
  if (index < 1) return;
  const src = entryRows[index - 1];
  const dst = entryRows[index];
  if (src && dst) Object.assign(dst, src);
}

const totalQty = computed(() => entryRows.reduce((s, r) => s + toNum(r.qty), 0));
const totalAmount = computed(() =>
  entryRows.reduce((s, r) => s + (toNum(r.qty) * toNum(r.price) * (toNum(r.discount) || 100)) / 100, 0),
);
const entrySummary = computed(() => [
  { label: '数量', value: String(totalQty.value) },
  { label: '金额', value: money(totalAmount.value) },
]);

function insertRow(index: number) {
  entryRows.splice(index, 0, emptyRow());
}

const isBlankRow = (r: DemoRow) => Object.values(r).every((v) => v === '' || v == null);

function deleteRow(index: number) {
  const [removed] = entryRows.splice(index, 1);
  let placeholder: DemoRow | null = null;
  if (entryRows.length === 0) {
    placeholder = emptyRow();
    entryRows.push(placeholder);
  }
  if (!removed || isBlankRow(removed)) return;
  toastUndo(`已删除第 ${index + 1} 行`, () => {
    if (
      placeholder &&
      entryRows.length === 1 &&
      toRaw(entryRows[0]!) === placeholder &&
      isBlankRow(placeholder)
    )
      entryRows.splice(0, 1);
    entryRows.splice(Math.min(index, entryRows.length), 0, removed);
  });
}

// entry ref（focusCell 契约 + 性能基准）
const entryTableRef = ref<{ focusCell: (row: number, key: string) => void } | null>(null);

// ---------------- 性能基准（仅开发，/dev/pro-table?mode=entry&rows=N 预填 + __proBench） ----------------

function makeRow(i: number): DemoRow {
  return {
    ...emptyRow(),
    name: `商品 ${i + 1}`,
    spec: '500ml',
    unit: '箱',
    qty: (i % 9) + 1,
    price: ((i % 7) + 2) * 1.5,
    discount: 90,
  };
}
function setRows(n: number) {
  entryRows.length = 0;
  for (let i = 0; i < n; i++) entryRows.push(makeRow(i));
}
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
onMounted(() => {
  if (!entryMode) return;
  const n = Number(params.get('rows') ?? 0);
  if (n > 0) setRows(n);
  (window as unknown as Record<string, unknown>).__proBench = {
    async renderMs(count: number) {
      setRows(count);
      const t0 = performance.now();
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
    async clickMs(rowIdx = -1) {
      const trs = document.querySelectorAll('.pt-table tbody tr');
      const tr = trs[rowIdx < 0 ? trs.length + rowIdx : rowIdx];
      const td = tr?.querySelectorAll('td')[1] as HTMLElement | undefined;
      if (!td) return 'no cell';
      const t0 = performance.now();
      td.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
    async enterMs() {
      const input = document.activeElement as HTMLInputElement | null;
      if (!input || !input.classList.contains('pt-input')) return 'no active input';
      const t0 = performance.now();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
    async typeMs() {
      const input = document.activeElement as HTMLInputElement | null;
      if (!input || !input.classList.contains('pt-input')) return 'no active input';
      const t0 = performance.now();
      input.value = String(Math.random()).slice(0, 5);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
  };
});

// ============================================================================
// display 形态（本地排序 / 选择 / 本地分页 / 固定列 / 空态 / 加载 / 面板）
// ============================================================================

interface DisplayRow extends ProRow {
  id: string;
  code: string;
  name: string;
  spec: string;
  brand: string;
  unit: string;
  qty: string;
  price: string;
  status: 'enabled' | 'disabled';
}

// 26 行样本（本地分页 8/页 → 4 页，覆盖翻页与选择保持）；价格有 3.5/10.5 等混排覆盖数值排序
const displayData: DisplayRow[] = Array.from({ length: 26 }, (_, i) => {
  const m = MOCK_PRODUCTS[i % MOCK_PRODUCTS.length]!;
  return {
    id: String(i + 1),
    code: m.code,
    name: m.name,
    spec: m.spec,
    brand: m.brand,
    unit: m.unit,
    qty: String(((i * 37) % 240) + 1),
    price: m.price,
    status: i % 7 === 0 ? 'disabled' : 'enabled',
  };
});

const displayColumns: ProColumn[] = [
  { key: 'code', title: '编码', width: 90, sorter: true },
  // 名称固定在左侧（声明式 fixed；固定列必须定宽）
  { key: 'name', title: '名称', width: 200, sorter: true, fixed: 'left' },
  { key: 'spec', title: '规格' },
  { key: 'brand', title: '品牌', width: 100 },
  { key: 'unit', title: '单位', width: 64, align: 'center' },
  {
    key: 'qty',
    title: '库存数量',
    width: 100,
    align: 'right',
    sorter: true,
    sortValue: (row) => Number(row.qty),
    format: (row) => String(row.qty),
  },
  {
    key: 'price',
    title: '销售价',
    width: 100,
    align: 'right',
    sorter: true,
    sortValue: (row) => Number(row.price),
    format: (row) => money(String(row.price)),
  },
  {
    key: 'status',
    title: '状态',
    width: 80,
    align: 'center',
    // 位置墙载体（e2e）：状态列钉在中心区尾部，验证其他列拖拽/菜单移动不得挤动墙列
    movable: false,
    format: (row) => (row.status === 'enabled' ? '启用' : '停用'),
  },
  // 操作列固定在右侧（slot：e2e 的 row-dblclick 豁免样板）
  { key: 'actions', title: '操作', width: 120, align: 'center', fixed: 'right', slot: 'actions' },
];

const displayEmptyData = emptyMode ? [] : displayData;

// 本地选择（v-model 样板）
const selectedKeys = ref<(string | number)[]>([]);
const selectedCount = computed(() => selectedKeys.value.length);

// 加载遮罩开关（e2e 载体）
const loading = ref(false);
function toggleLoading() {
  loading.value = !loading.value;
}

// 行事件展示（e2e 断言锚点）
const lastClick = ref('');
const lastDblclick = ref('');
function onRowClick(row: ProRow, _index: number) {
  lastClick.value = `${row.name}`;
}
function onRowDblclick(row: ProRow, _index: number, key: string | undefined) {
  lastDblclick.value = `${row.name}#${key ?? ''}`;
}

// 远程排序展示（e2e 断言锚点：v-model:sorter 只外抛不本地重排）
const localSorter = ref<ProSorterState | null>(null);

// ============================================================================
// remote 演示区（服务端分页 + 远程排序的接线样板：页面切片数据 + 分页条外抛）
// ============================================================================

const remotePage = ref(1);
const remotePageSize = ref(8);
const remoteSorter = ref<ProSorterState | null>(null);
// 模拟服务端：按排序键排好序再切片（remote 模式表格不做本地处理，数据什么样就显示什么样）
const remoteData = computed(() => {
  let list = [...displayData];
  const s = remoteSorter.value;
  if (s?.order) {
    const dir = s.order === 'asc' ? 1 : -1;
    const key = s.key as keyof DisplayRow;
    list.sort((a, b) => {
      const va = a[key];
      const vb = b[key];
      const na = Number(va);
      const nb = Number(vb);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return (na - nb) * dir;
      return String(va).localeCompare(String(vb), 'zh') * dir;
    });
  }
  const start = (remotePage.value - 1) * remotePageSize.value;
  return list.slice(start, start + remotePageSize.value);
});
</script>

<template>
  <div class="flex h-full w-full flex-col gap-3 p-4">
    <div class="flex items-center gap-3">
      <h3 class="text-lg font-semibold text-strong">
        {{ entryMode ? 'ProTable 开单形态演示（开发用）' : 'ProTable 展示形态演示（开发用）' }}
      </h3>
      <a
        class="text-xs text-primary"
        :href="entryMode ? '/dev/pro-table' : '/dev/pro-table?mode=entry'"
      >
        切换到{{ entryMode ? '展示' : '开单' }}形态
      </a>
    </div>

    <!-- entry 形态 -->
    <div
      v-if="entryMode"
      id="entry-demo"
      class="flex min-h-0 flex-1 flex-col"
    >
      <div class="flex flex-none items-center gap-3 pb-2">
        <button
          type="button"
          class="rounded-xs border border-line px-2 py-0.5 text-xs text-muted hover:border-primary hover:text-primary"
          @click="mockValidationFail"
        >
          模拟校验失败
        </button>
      </div>
      <div class="min-h-0 flex-1">
        <pro-table
          ref="entryTableRef"
          mode="entry"
          caption="开单明细"
          persistence-key="dev-pro-table"
          :columns="entryColumns"
          :data="entryRows"
          :cell-errors="demoCellErrors"
          :fixed-rows="fixedRows"
          :summary="entrySummary"
          summary-label="合计"
          @insert-row="insertRow"
          @copy-row-above="copyRowAbove"
          @delete-row="deleteRow"
        />
      </div>
    </div>

    <!-- display 形态 -->
    <template v-else>
      <div
        id="display-local"
        class="flex min-h-[420px] flex-1 flex-col"
      >
        <div class="min-h-0 flex-1">
          <pro-table
            v-model:selected-keys="selectedKeys"
            v-model:sorter="localSorter"
            caption="商品列表（本地）"
            persistence-key="dev-pro-table-display"
            :auto-baseline="baselineMode"
            :columns="displayColumns"
            :data="displayEmptyData"
            row-key="id"
            selectable
            :empty="emptyMode ? '未找到匹配商品，试试用空格分开关键词' : undefined"
            :loading="loading"
            :pagination="{ mode: 'local', pageSize: 8 }"
            :summary="[
              { label: '已选', value: `${selectedCount} 项` },
              { label: '库存合计', value: String(displayData.reduce((s, r) => s + Number(r.qty), 0)) },
            ]"
            summary-label="汇总"
            @row-click="onRowClick"
            @row-dblclick="onRowDblclick"
          >
            <template #actions="{ row }">
              <button
                type="button"
                class="text-xs text-primary"
                @click.stop="lastClick = `查看:${row.name}`"
                @dblclick.stop
              >
                查看
              </button>
            </template>
          </pro-table>
        </div>
        <div class="flex flex-none items-center gap-3 pt-2 text-xs text-muted">
          <button
            type="button"
            class="rounded-xs border border-line px-2 py-0.5 hover:border-primary hover:text-primary"
            @click="toggleLoading"
          >
            模拟加载
          </button>
          <span>点击：{{ lastClick || '—' }}</span>
          <span>双击：{{ lastDblclick || '—' }}</span>
          <span>排序：{{ localSorter ? `${localSorter.key} ${localSorter.order ?? '无'}` : '未排序' }}</span>
        </div>
      </div>

      <!-- remote 接线样板（服务端分页 + 远程排序） -->
      <div
        id="display-remote"
        class="flex h-[340px] flex-none flex-col"
      >
        <div class="flex flex-none pb-1.5 text-xs text-muted">
          远程排序：<span class="remote-sorter-label">{{
            remoteSorter ? `${remoteSorter.key} ${remoteSorter.order ?? '无'}` : '未排序'
          }}</span>
        </div>
        <div class="min-h-0 flex-1">
          <pro-table
            v-model:page="remotePage"
            v-model:page-size="remotePageSize"
            v-model:sorter="remoteSorter"
            caption="商品列表（远程）"
            :auto-baseline="baselineMode"
            :columns="displayColumns"
            :data="remoteData"
            row-key="id"
            remote
            :pagination="{ mode: 'remote', total: displayData.length }"
            @row-click="onRowClick"
          >
            <template #actions="{ row }">
              <button
                type="button"
                class="text-xs text-primary"
                @click.stop="lastClick = `查看:${row.name}`"
              >
                查看
              </button>
            </template>
          </pro-table>
        </div>
      </div>
    </template>
  </div>
</template>
