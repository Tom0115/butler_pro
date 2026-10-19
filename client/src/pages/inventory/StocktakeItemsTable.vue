<script setup lang="ts">
import type { StocktakeDto } from '@butler/api-contracts';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow, ProSummarySegment } from '@/components/ui/pro-table';
import { money } from '@/utils/format';
import { cmpMoney, subText, sumText } from '@/utils/money';

defineOptions({ name: 'StocktakeItemsTable' });

interface StocktakeItemsTableProps {
  detail: StocktakeDto;
  /** draft 且有权限时可编辑实盘数 */
  canEdit: boolean;
}

const props = defineProps<StocktakeItemsTableProps>();

/** 盘点明细表（ProTable entry，固定行文档）：账面数 / 实盘录入 / 差异预览（差异 = 实盘 − 账面，正盘盈负盘亏）。
 * 行模型内部持有（ProTable 契约：行对象宿主持有、组件原位写值）；仅 detail.id 变化时重建——
 * 同 id 的后台 refetch 不回灌（冲掉未保存录入、打断编辑焦点），保存成功后宿主调 syncFromDetail 重灌。
 * 2026-10-04 表格大统一收尾：EntryTable 退役改 ProTable entry（fixedRows 形态当初即为它造）。 */

interface StocktakeLine extends ProRow {
  itemId: number;
  name: string;
  code: string | null;
  spec: string | null;
  unit: string | null;
  bookQty: string;
  /** null = 未盘；运行时清空退出残留 '' 同视（2026-10-12 移除 emptyDefault 后不再落基线值） */
  actualQty: string | null;
}

const lines = ref<StocktakeLine[]>([]);
// 写过即算未保存录入（含改回原值——提交语义与旧版 editRows 一致）
const dirtyIds = new Set<number>();
let initedId: number | null = null;

function initLines(detail: StocktakeDto) {
  initedId = detail.id;
  dirtyIds.clear();
  lines.value = (detail.items ?? []).map((it) => ({
    itemId: it.id,
    name: it.productName,
    code: it.productCode,
    spec: it.spec,
    unit: it.unitName,
    bookQty: it.bookQty,
    actualQty: it.actualQty,
  }));
}

watch(
  () => props.detail,
  (d) => {
    if (!d || d.id === initedId) return;
    initLines(d);
  },
  { immediate: true },
);

// 未盘判定（三处显示与提交过滤共用）：无数据（null）或清空退出残留（''）。0 与空是
// 两回事——显式录 0 = 货架空了，空 = 没盘；差异列不显示 0 的原因：0 会把"漏盘"伪装成
// "盘了相符"（确认跳过未盘行不记差异，服务端口径一致），留空才能暴露漏盘
function isUntaken(line: StocktakeLine): boolean {
  return line.actualQty == null || line.actualQty === '';
}

// 差异预览（本地计算，与服务端同式）：实盘 − 账面；未盘无差异（留空不用 —，见上）
function diffOf(line: StocktakeLine): string | null {
  return isUntaken(line) ? null : subText(line.actualQty!, line.bookQty);
}

function diffText(line: StocktakeLine): string {
  const d = diffOf(line);
  if (d == null) return '';
  // 盘点只记数量差异：剥掉 money() 的货币符号（正 +2.00 / 负 -2.00 同构，2026-10-12
  // 修负数分支漏 slice 的不对称——盘亏曾显示"¥-2.00"）
  return cmpMoney(d, '0') > 0 ? `+${money(d).slice(1)}` : money(d).slice(1);
}

function diffStyle(line: StocktakeLine): Record<string, string> | undefined {
  const d = diffOf(line);
  if (d == null) return { color: 'var(--pt-text-weak)' };
  if (cmpMoney(d, '0') > 0) return { color: 'var(--bp-warning)' };
  if (cmpMoney(d, '0') < 0) return { color: 'var(--bp-error)' };
  return undefined;
}

const columns = computed<ProColumn[]>(() => [
  // 列序与列头对齐实时库存惯例（2026-10-12 用户定稿：编码/名称/规格/单位/账面数/实盘数/
  // 差异——「商品」更名「名称」平权；无备注列：行级原因低频，单头备注 + 操作日志承接，
  // 迁移成本不匹配，规格走档案关联不快照）
  { key: 'code', title: '编码', width: 80, editable: false, format: (row) => (row as StocktakeLine).code || '—' },
  // 名称 = 弹性列（不设 width，吸收宽屏余量与拖拽增量）
  { key: 'name', title: '名称', editable: false, format: (row) => (row as StocktakeLine).name },
  {
    key: 'spec',
    title: '规格',
    width: 120,
    editable: false,
    // 无规格留空（2026-10-12 用户定稿，不用 — 占位）
    format: (row) => (row as StocktakeLine).spec || '',
  },
  {
    key: 'unit',
    title: '单位',
    width: 60,
    align: 'center',
    editable: false,
    format: (row) => (row as StocktakeLine).unit || '—',
  },
  {
    key: 'bookQty',
    title: '账面数',
    width: 90,
    align: 'right',
    editable: false,
    format: (row) => String((row as StocktakeLine).bookQty ?? ''),
  },
  {
    key: 'actualQty',
    title: '实盘数',
    width: 110,
    align: 'right',
    inputMode: 'decimal',
    // 无 emptyDefault（2026-10-12 移除 '0' 基线）：清空退出 = 未盘（保持原值、不落 0、
    // 不标脏）——原基线把误触清空兜成 0，保存确认后即清库存（差异 = −账面数）；
    // 显式录 0 仍合法（货架空了），与清空未盘严格区分
    // 语义值域下限：退出激活归一钳制（负数不是实盘数）
    min: 0,
    editable: props.canEdit,
    placeholder: '实盘数',
    // 未盘 = 无数据语义，弱色降噪
    weakWhen: (row) => isUntaken(row as StocktakeLine),
    format: (row) => (isUntaken(row as StocktakeLine) ? '未盘' : String((row as StocktakeLine).actualQty)),
    onChange: (row) => dirtyIds.add((row as StocktakeLine).itemId),
  },
  // 差异列走 slot（正负染色超出 format 文本通道；纯展示列不进跳格链，slot 列天然如此）
  { key: 'diff', title: '差异', width: 100, align: 'right', slot: 'diff' },
]);

// 表底汇总条（行业盘点单标配的盘盈盘亏总览，2026-10-12）：行数/已盘/盘盈/盘亏随录入
// 实时跳；盘盈盘亏同时给行数与件数合计，正负与差异列同构（+ 剥符号 / 负带号），0 行显 '0'
const summary = computed<ProSummarySegment[]>(() => {
  const diffs = lines.value.filter((l) => !isUntaken(l)).map((l) => diffOf(l)!);
  const surplus = diffs.filter((d) => cmpMoney(d, '0') > 0);
  const shortage = diffs.filter((d) => cmpMoney(d, '0') < 0);
  return [
    { label: '商品', value: String(lines.value.length) },
    { label: '已盘', value: `${diffs.length}` },
    {
      label: '盘盈',
      value: surplus.length ? `${surplus.length} 行 +${sumText(...surplus)}` : '0',
    },
    {
      label: '盘亏',
      value: shortage.length ? `${shortage.length} 行 ${sumText(...shortage)}` : '0',
    },
  ];
});

// ---- 行定位（2026-10-12，商品上量的核心摩擦）：搜索 + 状态 chips 纯显示层过滤——
// 行对象引用不动，已录值/脏标记/保存提交/确认进度全部全量口径不受影响；汇总条恒为
// 整单事实（过滤是"找行工具"，不改变数字）
type RowState = 'all' | 'untaken' | 'taken' | 'diff';
const rowState = ref<RowState>('all');
const keyword = ref('');

const counts = computed(() => {
  const untaken = lines.value.filter((l) => isUntaken(l)).length;
  const diff = lines.value.filter((l) => {
    const d = diffOf(l);
    return d != null && cmpMoney(d, '0') !== 0;
  }).length;
  return { all: lines.value.length, untaken, taken: lines.value.length - untaken, diff };
});

const visibleLines = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return lines.value.filter((l) => {
    if (kw && !`${l.code ?? ''} ${l.name} ${l.spec ?? ''}`.toLowerCase().includes(kw)) return false;
    if (rowState.value === 'untaken' && !isUntaken(l)) return false;
    if (rowState.value === 'taken' && isUntaken(l)) return false;
    if (rowState.value === 'diff') {
      const d = diffOf(l);
      if (d == null || cmpMoney(d, '0') === 0) return false;
    }
    return true;
  });
});

// checkable tag 单选：忽略取消勾选（定位态恒有一个激活档）
function setRowState(s: RowState, checked: boolean) {
  if (!checked) return;
  rowState.value = s;
}

// ---- 差异结论统计区（2026-10-12 重设计：整单结论提到表格前，打开即见盘盈盘亏）----
// 与汇总条同源（lines 实时口径）；进度按事实比例——确认后若存在漏盘，进度条不满会
// 诚实暴露（与差异留空同一设计语言）；盘盈/盘亏 0 行时中性色不染色
const surplusAgg = computed(() => {
  const arr = lines.value
    .filter((l) => !isUntaken(l))
    .map((l) => diffOf(l)!)
    .filter((d) => cmpMoney(d, '0') > 0);
  return { count: arr.length, text: arr.length ? sumText(...arr) : '0.00' };
});
const shortageAgg = computed(() => {
  const arr = lines.value
    .filter((l) => !isUntaken(l))
    .map((l) => diffOf(l)!)
    .filter((d) => cmpMoney(d, '0') < 0);
  return { count: arr.length, text: arr.length ? sumText(...arr) : '0.00' };
});
const progressPct = computed(() =>
  counts.value.all ? Math.round((counts.value.taken / counts.value.all) * 100) : 0,
);

defineExpose({
  /** 未保存的实盘录入（写入过的行）；提交用。清空过的行（脏标记已挂但值已空）视同未盘
   *  不提交——emptyDefault 移除后这里堵死"误清空落 0 清库存"的最后一道通道 */
  editedItems: (): Array<{ itemId: number; actualQty: string }> => {
    const out: Array<{ itemId: number; actualQty: string }> = [];
    for (const itemId of dirtyIds) {
      const line = lines.value.find((l) => l.itemId === itemId);
      if (line && !isUntaken(line)) out.push({ itemId, actualQty: line.actualQty! });
    }
    return out;
  },
  /** 保存成功后重灌（服务端已落库：canonical 展示 + 脏标记清零）；等 invalidate 完成 detail 刷新后调用 */
  syncFromDetail: () => {
    if (props.detail) initLines(props.detail);
  },
});
</script>

<template>
  <div class="flex min-w-0 flex-col">
    <!-- 差异结论统计区（2026-10-12 重设计）：整单结论提到表格前，打开即见盘盈盘亏；
         进度按事实比例（确认后存在漏盘时进度条不满，诚实暴露）；盘盈/盘亏 0 行中性色不染色 -->
    <div class="flex items-stretch border-b border-line-weak pb-3.5">
      <div class="min-w-0 flex-1">
        <div class="text-xs text-muted">
          商品行数
        </div>
        <div class="mt-1 text-2xl font-semibold leading-tight text-strong tabular-nums">
          {{ counts.all }}
        </div>
        <div class="mt-1.5 text-xs text-faint">
          全部启用商品
        </div>
      </div>
      <div class="min-w-0 flex-1 border-l border-line-weak pl-6">
        <div class="text-xs text-muted">
          实盘进度
        </div>
        <div class="mt-1 text-2xl font-semibold leading-tight text-strong tabular-nums">
          {{ counts.taken }} / {{ counts.all }}
        </div>
        <div class="mt-2 h-1 w-full max-w-[160px] overflow-hidden rounded-full bg-line">
          <div
            class="h-full rounded-full bg-primary"
            :style="{ width: progressPct + '%' }"
          />
        </div>
      </div>
      <div class="min-w-0 flex-1 border-l border-line-weak pl-6">
        <div class="text-xs text-muted">
          盘盈
        </div>
        <div
          class="mt-1 text-2xl font-semibold leading-tight tabular-nums"
          :class="surplusAgg.count ? 'text-warning' : 'text-strong'"
        >
          {{ surplusAgg.count ? '+' + surplusAgg.text : '0.00' }}
        </div>
        <div class="mt-1.5 text-xs text-faint">
          {{ surplusAgg.count }} 行
        </div>
      </div>
      <div class="min-w-0 flex-1 border-l border-line-weak pl-6">
        <div class="text-xs text-muted">
          盘亏
        </div>
        <div
          class="mt-1 text-2xl font-semibold leading-tight tabular-nums"
          :class="shortageAgg.count ? 'text-error' : 'text-strong'"
        >
          {{ shortageAgg.count ? shortageAgg.text : '0.00' }}
        </div>
        <div class="mt-1.5 text-xs text-faint">
          {{ shortageAgg.count }} 行
        </div>
      </div>
    </div>
    <!-- 行定位工具行：chips 计数恒为全量口径（整单事实），搜索即输即滤（编码/名称/规格
         contains）；过滤把编辑行滤走时 ProTable 行集合校正自动退出编辑，值已写行对象不丢 -->
    <div class="mb-2.5 flex flex-wrap items-center gap-2">
      <div class="flex items-center gap-1.5">
        <n-tag
          checkable
          size="small"
          :checked="rowState === 'all'"
          @update:checked="(v: boolean) => setRowState('all', v)"
        >
          全部 {{ counts.all }}
        </n-tag>
        <n-tag
          checkable
          size="small"
          :checked="rowState === 'untaken'"
          @update:checked="(v: boolean) => setRowState('untaken', v)"
        >
          未盘 {{ counts.untaken }}
        </n-tag>
        <n-tag
          checkable
          size="small"
          :checked="rowState === 'taken'"
          @update:checked="(v: boolean) => setRowState('taken', v)"
        >
          已盘 {{ counts.taken }}
        </n-tag>
        <n-tag
          checkable
          size="small"
          :checked="rowState === 'diff'"
          @update:checked="(v: boolean) => setRowState('diff', v)"
        >
          有差异 {{ counts.diff }}
        </n-tag>
      </div>
      <n-input
        v-model:value="keyword"
        size="small"
        clearable
        placeholder="搜索编码 / 名称 / 规格定位行"
        class="ml-auto w-[220px]"
      />
    </div>
    <pro-table
      mode="entry"
      caption="盘点明细"
      persistence-key="inventory-stocktake-items"
      fixed-rows
      :columns="columns"
      :data="visibleLines"
      :summary="summary"
      summary-label="汇总"
    >
      <template #diff="{ row }">
        <span :style="diffStyle(row as StocktakeLine)">{{ diffText(row as StocktakeLine) }}</span>
      </template>
    </pro-table>
  </div>
</template>

<style scoped>
/* entry 自带视口封顶（--pt-entry-cap = 100dvh − 380 页框预算），但该预算按标准 entry
   页框（开单页）定——盘点详情页框含差异结论统计区（约 +100px），使用方按实际页框
   覆盖预算：表 = 视口剩余高自适应（与商品列表同一机制），页面不出现滚动条 */
:deep(.pt-root.mode-entry) {
  --pt-entry-cap: max(calc(100dvh - 480px), calc(var(--pt-row-h) * 4 + var(--pt-summary-h) + 2px));
}
</style>
