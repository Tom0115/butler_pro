<script setup lang="ts">
import { computed, reactive, ref, toRaw } from 'vue';
import EntryTable from '@/components/ui/entry-table/EntryTable.vue';
import { defineSuggest, type EntryColumn, type EntryRow } from '@/components/ui/entry-table';
import { productSuggest } from '@/components/domain/product-suggest';
import { toastUndo } from '@/api/toast';
import { money } from '@/utils/format';

defineOptions({ name: 'DevEntryTable' });

/** 开发用演示页：迭代开单表格需求用（无菜单入口，URL 直达 /dev/entry-table；?real=1 商品候选走真实接口，需已登录） */

interface DemoRow extends EntryRow {
  // 绑定系统商品的行标记（商品候选选中写入）：非空 = 身份字段（编码/名称/品牌/规格/单位）锁定
  productId: number | null;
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
// 初始行数：行结构与初始数量都由持有 rows 的页面决定（组件不拥有数据，不再提供补位行）
const INITIAL_ROWS = 5;
const rows = reactive<DemoRow[]>(Array.from({ length: INITIAL_ROWS }, emptyRow));
// 单元格存的是原始字符串，换算前统一转数（非法/空按 0）
const toNum = (v: unknown): number => Number(v) || 0;
// 有效行（打名称/选品）——"行有数据"判据，与 POS 的 isEffectiveLine 同构：金额/折扣率的
// 显示时机门（行生效才显示，2026-09-29）
const isEffective = (r: DemoRow) => String(r.name ?? '').trim() !== '';

// ---------------- 商品候选：默认静态数据 + 150ms 模拟延迟（覆盖异步与竞态），?real=1 走商品接口 ----------------
interface MockProduct {
  id: number;
  code: string;
  name: string;
  spec: string;
  brand: string;
  unit: string;
  price: string;
  purchasePrice: string;
  qty: string;
}
// 末两条为超长名称/规格样本：验证两行主列的各行省略、title 全文与命中高亮
const MOCK_PRODUCTS: MockProduct[] = [
  {
    id: 1,
    code: '100001',
    name: '小型断路器',
    spec: 'NXB-63 2P C63',
    brand: '正泰',
    unit: '瓶',
    price: '3.50',
    purchasePrice: '2.60',
    qty: '120.00',
  },
  {
    id: 2,
    code: '100002',
    name: '小型断路器',
    spec: 'NXB-63 2P C40',
    brand: '正泰',
    unit: '罐',
    price: '3.00',
    purchasePrice: '2.20',
    qty: '48.00',
  },
  {
    id: 3,
    code: '100003',
    name: '雪碧',
    spec: '500ml',
    brand: '可口可乐',
    unit: '瓶',
    price: '3.50',
    purchasePrice: '2.60',
    qty: '96.00',
  },
  {
    id: 4,
    code: '100004',
    name: '农夫山泉',
    spec: '550ml',
    brand: '农夫山泉',
    unit: '瓶',
    price: '2.00',
    purchasePrice: '1.30',
    qty: '240.00',
  },
  {
    id: 5,
    code: '100005',
    name: '农夫山泉',
    spec: '1.5L',
    brand: '农夫山泉',
    unit: '瓶',
    price: '4.50',
    purchasePrice: '3.20',
    qty: '60.00',
  },
  {
    id: 6,
    code: '100006',
    name: '康师傅红烧牛肉面',
    spec: '袋装',
    brand: '康师傅',
    unit: '袋',
    price: '4.00',
    purchasePrice: '3.10',
    qty: '80.00',
  },
  {
    id: 7,
    code: '100007',
    name: '康师傅红烧牛肉面',
    spec: '桶装',
    brand: '康师傅',
    unit: '桶',
    price: '5.50',
    purchasePrice: '4.30',
    qty: '36.00',
  },
  {
    id: 8,
    code: '100008',
    name: '统一冰红茶',
    spec: '500ml',
    brand: '统一',
    unit: '瓶',
    price: '3.00',
    purchasePrice: '2.10',
    qty: '72.00',
  },
  {
    id: 9,
    code: '100009',
    name: '旺旺雪饼',
    spec: '84g',
    brand: '旺旺',
    unit: '袋',
    price: '6.00',
    purchasePrice: '4.50',
    qty: '30.00',
  },
  {
    id: 10,
    code: '100010',
    name: '奥利奥',
    spec: '97g 原味',
    brand: '亿滋',
    unit: '包',
    price: '7.50',
    purchasePrice: '5.80',
    qty: '25.00',
  },
  {
    id: 11,
    code: '100587',
    name: '德力西小型断路器空气开关家用漏电保护器带过载短路保护',
    spec: '2P 63A DZ47-60 漏电保护型',
    brand: '德力西',
    unit: '台',
    price: '68.00',
    purchasePrice: '46.50',
    qty: '45.00',
  },
  {
    id: 12,
    code: '100903',
    name: '飞利浦LED面板灯嵌入式600x600厨房卫生间办公室照明灯具',
    spec: '36W 4000K 中性白光 铝合金边框',
    brand: '飞利浦',
    unit: '片',
    price: '45.00',
    purchasePrice: '31.00',
    qty: '88.00',
  },
  // 「空气开关」系列（2026-09-22 补）：同名不同规格样本 + e2e 层内滚动场景（搜「开」命中 7 条，
  // 超出两行形态可视约 6 条触发滚动；追加在德力西之后，不影响既有用例「开 → 首条德力西」断言）
  {
    id: 13,
    code: '100904',
    name: '正泰空气开关',
    spec: 'NXB-63 1P C16',
    brand: '正泰',
    unit: '个',
    price: '9.90',
    purchasePrice: '6.80',
    qty: '200.00',
  },
  {
    id: 14,
    code: '100905',
    name: '正泰空气开关',
    spec: 'NXB-63 1P C25',
    brand: '正泰',
    unit: '个',
    price: '10.50',
    purchasePrice: '7.20',
    qty: '160.00',
  },
  {
    id: 15,
    code: '100906',
    name: '正泰空气开关',
    spec: 'NXB-63 2P C32',
    brand: '正泰',
    unit: '个',
    price: '19.80',
    purchasePrice: '13.60',
    qty: '90.00',
  },
  {
    id: 16,
    code: '100907',
    name: '正泰空气开关',
    spec: 'NXB-63 3P C40',
    brand: '正泰',
    unit: '个',
    price: '32.00',
    purchasePrice: '22.50',
    qty: '48.00',
  },
  {
    id: 17,
    code: '100908',
    name: '正泰空气开关',
    spec: 'NXB-63 4P C63',
    brand: '正泰',
    unit: '个',
    price: '49.00',
    purchasePrice: '34.00',
    qty: '36.00',
  },
  {
    id: 18,
    code: '100909',
    name: '正泰空气开关',
    spec: 'NXB-63 1P+N C20',
    brand: '正泰',
    unit: '个',
    price: '15.80',
    purchasePrice: '10.90',
    qty: '120.00',
  },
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
  // 与 product-suggest 同形态：编码 | 商品（名称 + 规格副行）| 品牌 | 单位 | 销售价 | 进货价 | 库存；
  // 数字列走 render（render 列不参与命中高亮），否则搜"00"会把 120.00 里的 00 也染色
  columns: [
    { key: 'code', title: '编码', width: 90 },
    { key: 'name', title: '商品', secondary: (p) => p.spec },
    { key: 'brand', title: '品牌', width: 90 },
    { key: 'unit', title: '单位', width: 48, align: 'center' },
    {
      key: 'price',
      title: '销售价',
      width: 84,
      align: 'right',
      render: (p) => money(p.price),
    },
    {
      key: 'purchasePrice',
      title: '进货价',
      width: 84,
      align: 'right',
      render: (p) => money(p.purchasePrice),
    },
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
    // 与 product-suggest 一致：数量默认 1（仅空时，换商品保留已录数量）
    if (row.qty == null || row.qty === '') row.qty = '1';
  },
  // 与 product-suggest 一致：选中直落数量格
  pickJumpTo: 'qty',
  width: 800,
  emptyText: '无匹配商品，回车跳下一格',
});
const nameSuggest = new URLSearchParams(window.location.search).has('real')
  ? productSuggest()
  : mockProductSuggest;

// 固定行文档形态（fixedRows）：URL ?fixed=1 启用——行集合不可变（隐藏 ⊕⊖、禁 Ctrl+D、
// 末行末格 Enter 不续行）；e2e 用例载体（生产样例：盘点明细 StocktakeItemsTable）
const fixedRows = new URLSearchParams(window.location.search).has('fixed');

// 绑定系统商品的行锁身份字段（lockedWhen 行级锁，谓词 = 已选商品）：名称格锁后有 suggest，降级为重搜入口；
// 规格/单位硬锁（不可激活）；散客自定义行（productId 为空）全放开
const lockIdentity = (row: Record<string, unknown>) => row.productId != null;

const columns: EntryColumn[] = [
  {
    key: 'code',
    label: '商品编码',
    width: 90,
    lockedWhen: lockIdentity,
    // 默认收起：编码在候选下拉已展示，行内列留给按码叫货的习惯（面板可开）
    defaultHidden: true,
  },
  {
    key: 'name',
    label: '商品名称',
    width: 230,
    placeholder: '输入商品名称/规格/编码/别名',
    suggest: nameSuggest,
    lockedWhen: lockIdentity,
    // 示例：位置墙——录入主链锚点不可挪动，其他列拖拽排序时不得跨到它前面
    movable: true,
  },
  { key: 'spec', label: '规格型号', width: 130, lockedWhen: lockIdentity },
  {
    key: 'brand',
    label: '品牌',
    width: 90,
    lockedWhen: lockIdentity,
    // 默认收起：同店品牌冗余度最高，候选下拉已展示（面板可开）
    defaultHidden: true,
  },
  { key: 'unit', label: '单位', width: 80, align: 'center', lockedWhen: lockIdentity },
  { key: 'qty', label: '数量', width: 100, align: 'right', inputMode: 'decimal', minimalDecimal: true },
  { key: 'price', label: '单价', width: 100, align: 'right', inputMode: 'decimal', warnZero: true },
  {
    key: 'discount',
    label: '折扣率',
    width: 90,
    align: 'right',
    inputMode: 'decimal',
    minimalDecimal: true,
    // 回退基线 100（空行初始化值；显式删空离格也落 100——与 POS 折扣率同构）
    emptyDefault: '100',
    // 满折扣弱色 + 空行留白门（2026-09-29 二次定稿，与 POS 同款）：行生效显示基线（100 弱色），
    // 空行基线不算数据留白（悬停提示基线），用户改过的非基线值任何时候都显示；
    // 浏览带 % 编辑裸值
    weakWhen: (row) => String((row as DemoRow).discount ?? '').trim() === '100',
    format: (row) => {
      const r = row as DemoRow;
      const v = String(r.discount ?? '').trim();
      if (v === '') return '';
      if (!isEffective(r) && v === '100') return '';
      return `${v}%`;
    },
  },
  {
    key: 'priceAfter',
    label: '折扣价',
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
    label: '金额',
    width: 130,
    align: 'right',
    editable: false,
    // 派生列显示时机（与 POS 同款）：行生效（打名称/选品）才显示——空行是壳留白，
    // 生效行真算值实色（缺数量/单价按 0 兜底）
    format: (row) => {
      const r = row as DemoRow;
      return isEffective(r)
        ? money((toNum(r.qty) * toNum(r.price) * (toNum(r.discount) || 100)) / 100)
        : '';
    },
  },
  // 备注不设 width = 弹性列：吃掉宽屏余量，也吸收其他列拖拽调宽的增量（见 EntryColumn.width 说明）
  { key: 'remark', label: '备注' },
];

// 模拟校验失败标记（e2e 载体）：标两个格子验证红描边 / 输入即消 / 增删行全清；
// 每次点击传新对象 = 新一轮标记（组件重置内部撤下记录）
const demoCellErrors = ref<Record<string, string>>({});
function mockValidationFail() {
  demoCellErrors.value = { '0:qty': '数量必填且须为正数', '1:price': '单价格式不正确' };
}

// Ctrl+D 复制上一行（组件守卫空行后外抛）：原位 Object.assign 保行对象身份（激活格归属不断）
function copyRowAbove(index: number) {
  if (index < 1) return;
  const src = rows[index - 1];
  const dst = rows[index];
  if (src && dst) Object.assign(dst, src);
}

const totalQty = computed(() => rows.reduce((s, r) => s + toNum(r.qty), 0));
const totalAmount = computed(() =>
  rows.reduce(
    (s, r) => s + (toNum(r.qty) * toNum(r.price) * (toNum(r.discount) || 100)) / 100,
    0,
  ),
);
// 合计条：有序段数组（表外固定，与列解耦——2026-09-28 取代列对齐 tfoot）
const totals = computed(() => [
  { label: '数量', value: String(totalQty.value) },
  { label: '金额', value: money(totalAmount.value) },
]);

// 行内加号 = 在本行下方插入
function insertRow(index: number) {
  rows.splice(index, 0, emptyRow());
}

const isBlankRow = (r: DemoRow) => Object.values(r).every((v) => v === '' || v == null);

// 删行不弹确认：空行直接删；有内容的行给 5 秒"撤销"（原位插回）；
// 删空后自动补一行空白，保证表格永远可继续录入（撤销时该补位行若仍空白则一并移除）
function deleteRow(index: number) {
  const [removed] = rows.splice(index, 1);
  let placeholder: DemoRow | null = null;
  if (rows.length === 0) {
    placeholder = emptyRow();
    rows.push(placeholder);
  }
  if (!removed || isBlankRow(removed)) return;
  toastUndo(`已删除第 ${index + 1} 行`, () => {
    // reactive 数组取出的是代理，须 toRaw 后再与原始对象比对身份
    if (
      placeholder &&
      rows.length === 1 &&
      toRaw(rows[0]) === placeholder &&
      isBlankRow(placeholder)
    )
      rows.splice(0, 1);
    rows.splice(Math.min(index, rows.length), 0, removed);
  });
}

// ---------------- 性能基准（仅开发，/dev/entry-table?rows=N 预填 + window.__entryBench 压测） ----------------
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
  rows.length = 0;
  for (let i = 0; i < n; i++) rows.push(makeRow(i));
}
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
onMounted(() => {
  const n = Number(new URLSearchParams(window.location.search).get('rows') ?? 0);
  if (n > 0) setRows(n);
  (window as unknown as Record<string, unknown>).__entryBench = {
    /** 渲染 N 行整表（重置数据 + 等两帧）的耗时 ms */
    async renderMs(n: number) {
      setRows(n);
      const t0 = performance.now();
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
    /** 点击激活某行某格（默认最后一行）到渲染完成的耗时 ms */
    async clickMs(rowIdx = -1) {
      const tr =
        document.querySelectorAll('tbody tr')[
          rowIdx < 0 ? document.querySelectorAll('tbody tr').length + rowIdx : rowIdx
        ];
      const td = tr?.querySelectorAll('td')[1] as HTMLElement | undefined;
      if (!td) return 'no cell';
      const t0 = performance.now();
      td.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
    /** 激活格上 Enter 跳格的耗时 ms（须先有一格处于编辑态） */
    async enterMs() {
      const input = document.activeElement as HTMLInputElement | null;
      if (!input || !input.classList.contains('entry-input')) return 'no active input';
      const t0 = performance.now();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
    /** 激活格上键入一个字符（v-model 全表 diff）的耗时 ms */
    async typeMs() {
      const input = document.activeElement as HTMLInputElement | null;
      if (!input || !input.classList.contains('entry-input')) return 'no active input';
      const t0 = performance.now();
      input.value = String(Math.random()).slice(0, 5);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
  };
});
</script>

<template>
  <div class="flex h-full w-full flex-col gap-[12px] p-[16px]">
    <div class="flex items-center gap-[12px]">
      <h3 class="text-[16px] font-semibold text-black/88">
        开单表格演示（开发用）
      </h3>
      <button
        type="button"
        class="rounded-[4px] border border-[#e8e8e8] px-[8px] py-[2px] text-[12px] text-black/65 hover:border-[#1677ff] hover:text-[#1677ff]"
        @click="mockValidationFail"
      >
        模拟校验失败
      </button>
    </div>
    <div class="min-h-0 flex-1">
      <entry-table
        :columns="columns"
        :rows="rows"
        :totals="totals"
        :cell-errors="demoCellErrors"
        :fixed-rows="fixedRows"
        caption="开单明细"
        persistence-key="dev-entry-table"
        @insert-row="insertRow"
        @copy-row-above="copyRowAbove"
        @delete-row="deleteRow"
      />
    </div>
  </div>
</template>
