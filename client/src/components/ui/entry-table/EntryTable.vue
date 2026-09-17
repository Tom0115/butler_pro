<script setup lang="ts" generic="Row extends EntryRow">
import {
  computed,
  h,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  toRaw,
  watch,
  watchEffect,
  type FunctionalComponent,
} from 'vue';
import AppIcon from '../AppIcon.vue';
import { highlightText, splitKeywords } from './suggest';
import type { EntryColumn, EntryRow, EntrySuggest, EntrySuggestColumn } from './types';

defineOptions({ name: 'EntryTable' });

/**
 * 开单专用表格（脱离 DataTable/AG Grid 独立封装，键入密集场景）：
 * - table 做骨架（保留表格语义与 fixed 列宽，列宽由 colgroup 承载），td 内层用 flex 做单元格
 * - 列由 columns 动态传入；序号列自动生成，悬停行时序号让位给行操作：加号 = 在本行下方插入一行，减号 = 删除本行
 * - 点击可编辑单元格原位出现无边框输入框（视觉即单元格本身，主色描边）；
 *   悬停描边与空格的 placeholder 提示是纯 CSS（:hover），不切换元素、不进组件状态
 * - Enter（或 Tab）跳同一行下一可编辑格；行尾跳下一行第一个可编辑格；末行末格续行（在末尾插入一行）
 * - 行数据由消费方持有（rows 传入，组件原位改值，存原始字符串）：初始行数、换算/合计、增删的落地都归消费方；
 *   组件只表达意图 insert-row(index) / delete-row(index)，消费方同步改完 rows 后组件接管焦点（新行首个可编辑列）；
 *   消费方删行/换表时激活格按行对象身份自动失效（见 watchEffect），不会把值写进错位的行
 * - 表头右缘手柄拖拽调列宽：拖拽期间直写 <col> 宽度（原生重排，不进 Vue 状态），松手提交为覆盖值
 *   并按 persistenceKey 持久化；双击手柄重置。增量由未定宽的弹性列吸收（见 types.ts width 说明）
 * - totals 传入即渲染吸底合计行（tfoot）：合计数字对齐在各自的列下，随列宽联动；滚动容器用 scroll-padding
 *   让 focus/scrollIntoView 避开吸顶表头与吸底合计，续行聚焦的新行不会被盖住
 * - 列定义 suggest = 单元格候选补全（业务无关）：输入防抖搜索，候选下拉是滚动容器内的绝对定位层——
 *   随内容原生滚动、被容器裁剪（盖不到表格外），可给 columns 渲染成带表头的表格形式；
 *   ↑↓ 换高亮、Enter/Tab 选中并跳下一格、Esc 先关列表再退出编辑；回车时防抖未到或请求在途 → "到达即选首条"，
 *   旧请求按序号丢弃。搜什么/怎么画/填什么全由消费方在 suggest 里提供。
 *   长文本候选：列声明 secondary 折成固定行高的两行主列（名称加粗 + 规格副行，同字号主文字色、靠字重分层），
 *   key 直取的纯文本自动做命中词高亮
 *   并带 title 全文兜底；下拉宽度恒定（配置宽/单元格宽取大）再钳进容器可视宽，不换行、不随内容伸缩
 * - 行级动态锁：列声明 lockedWhen(row)，谓词为真的行上该格锁定——无 suggest 的格不可激活（is-locked 灰显、
 *   不进跳格链），有 suggest 的格降级为重搜入口（输入只用于搜索，离开未选中即回填原值）；
 *   开单语义：绑定系统商品的行锁身份字段（名称/规格/单位），散客自定义行全放开，点已绑定行名称格重选商品
 * 布局约定：sticky 表头/合计依赖 separate 边框（collapse 会丢边框）。
 */
const props = withDefaults(
  defineProps<{
    columns: EntryColumn[];
    rows: Row[];
    // 表格标题（仅供读屏，视觉隐藏）
    caption?: string;
    // 列宽调整的持久化键（localStorage），不传则调整只在本次挂载内有效
    persistenceKey?: string;
    // 合计行（列 key → 已格式化文本），传入即渲染吸底 tfoot，数字落在各自列下；数值计算与格式化归消费方
    totals?: Record<string, string>;
    // 合计行首格（序号列）的标签
    totalsLabel?: string;
  }>(),
  { caption: '明细', persistenceKey: undefined, totals: undefined, totalsLabel: '合计' },
);

const emit = defineEmits<{
  // 激活格变化（行下标 + 列 key）；null 表示离开表格
  'active-cell-change': [cell: { row: number; key: string } | null];
  // 列宽调整完成（拖拽提交或双击重置；width = null 表示已重置回列定义宽度）
  'column-width-change': [change: { key: string; width: number | null }];
  // 请求在 index 处插入一行（行内加号 = 当前行下一行；末行末格 Enter/Tab = rows.length）：消费方 splice 即可，焦点由组件接管
  'insert-row': [index: number];
  // 请求删除某行（行内减号）：消费方 splice 即可；被删行若在编辑中，激活格身份守卫会自动退出
  'delete-row': [index: number];
}>();

// 静态列 = 只展示或插槽列：不可激活、悬停无描边、不参与跳格
function isStatic(col: EntryColumn): boolean {
  return col.editable === false || !!col.slot;
}

// 行级硬锁定：锁定行上无 suggest 的身份格——不可激活、灰显、不进跳格链（值由档案带出，不是本单可改的内容）
function isLockedCell(row: Row, col: EntryColumn): boolean {
  return !isStatic(col) && !!col.lockedWhen?.(row) && !col.suggest;
}

// 搜索入口：锁定行上的 suggest 格——仍可激活，但输入只用于重新搜索，离开未选中即回填原值（快照见 setActive/clearActive）
function isSearchEntryCell(row: Row, col: EntryColumn): boolean {
  return !isStatic(col) && !!col.lockedWhen?.(row) && !!col.suggest;
}

// 某行的可跳格列（顺序即跳格顺序）：静态列与该行被锁定的格不参与——跳格链按行动态（绑定行/自定义行不同）
function navColumnsOf(row: Row): EntryColumn[] {
  return props.columns.filter((c) => !isStatic(c) && !(c.lockedWhen?.(row) ?? false));
}

// ---------------- 激活格 ----------------

// 激活格：行下标 + 列 key + 激活瞬间的行对象。shallowRef——深层 ref 会把行对象包成新代理，身份比对即失效
interface ActiveCell {
  row: number;
  key: string;
  rowObj: Row;
  // 搜索入口格的快照原值：离开未选中即回填，transient 输入不落行（选中路径经 pickSuggest 换格，快照随旧激活态丢弃）
  restoreValue?: string;
}
const activeCell = shallowRef<ActiveCell | null>(null);
const activeInputEl = ref<HTMLInputElement | null>(null);

function isActive(row: Row, key: string): boolean {
  const a = activeCell.value;
  return a != null && toRaw(a.rowObj) === toRaw(row) && a.key === key;
}

function setActive(row: number, key: string) {
  const rowObj = props.rows[row];
  if (!rowObj) return;
  const col = props.columns.find((c) => c.key === key);
  // 硬锁定格不接受激活（跳格链已排除，这里兜住 focusCell 等未校验入口）
  if (!col || isLockedCell(rowObj, col)) return;
  const cur = activeCell.value;
  // 已在该格（同下标、同列、同一行对象）则不动：点击激活格内的文本时保住光标位置，也不触发重渲染与全选；
  // 行对象不同（删行后同下标换了行）则照常切换
  if (cur && cur.row === row && cur.key === key && toRaw(cur.rowObj) === toRaw(rowObj)) return;
  // 离开搜索入口格且未选中：回填快照原值——无匹配回车等路径经 setActive 换格、不经 clearActive
  if (cur && cur.restoreValue != null) (cur.rowObj as EntryRow)[cur.key] = cur.restoreValue;
  activeCell.value = {
    row,
    key,
    rowObj,
    restoreValue: isSearchEntryCell(rowObj, col) ? String(rowObj[key] ?? '') : undefined,
  };
  emit('active-cell-change', { row, key });
}

function clearActive() {
  const a = activeCell.value;
  if (!a) return;
  // 搜索入口格未选中即离开：回填快照原值（泛型 Row 索引只读，经具体类型写入）
  if (a.restoreValue != null) (a.rowObj as EntryRow)[a.key] = a.restoreValue;
  activeCell.value = null;
  emit('active-cell-change', null);
}

function activate(row: number, col: EntryColumn) {
  if (isStatic(col)) return;
  setActive(row, col.key);
}

// 行集合变化后校正：激活行对象已不在原下标（消费方删行/换表）即退出编辑，防止下标错位把值写进别的行
watchEffect(() => {
  const a = activeCell.value;
  if (a && toRaw(props.rows[a.row]) !== toRaw(a.rowObj)) clearActive();
});

// 激活后聚焦并全选（单例输入框：同一时刻只有激活格渲染 input，函数 ref 收单例）
async function focusActive() {
  await nextTick();
  activeInputEl.value?.focus();
  activeInputEl.value?.select();
}
function setActiveInputEl(el: unknown) {
  activeInputEl.value = (el as HTMLInputElement | null) ?? null;
}
// 激活格切换：关掉上一格的候选列表，再聚焦新格
watch(activeCell, () => {
  closeSuggest();
  void focusActive();
});

// 下一可编辑格：同行下一列 → 下一行首格 → 末行末格请求在末尾插入一行续写（跳格链按行动态）
function moveNext(rowIndex: number, key: string) {
  const cols = navColumnsOf(props.rows[rowIndex] ?? ({} as Row));
  const idx = cols.findIndex((c) => c.key === key);
  const next = cols[idx + 1];
  if (next) {
    setActive(rowIndex, next.key);
    return;
  }
  if (rowIndex + 1 < props.rows.length) {
    // 落点按"下一行"的跳格链取首格（两行的锁定状态可能不同）
    setActive(rowIndex + 1, navColumnsOf(props.rows[rowIndex + 1])[0]!.key);
    return;
  }
  requestInsert(props.rows.length);
}

// Enter/Tab 跳格（候选列表开着或搜索在途时先交给候选逻辑处理）。
// 输入法组合态（isComposing，含确认候选词的 Enter）不跳格——否则中文输商品名会中途串格
function onCellKeydown(e: KeyboardEvent, rowIndex: number, col: EntryColumn) {
  if (e.isComposing) return;
  if (col.suggest && onSuggestKeydown(e)) return;
  if (e.key !== 'Enter' && e.key !== 'Tab') return;
  e.preventDefault();
  moveNext(rowIndex, col.key);
}

// Escape：候选列表开着先关列表，再按一次才离开编辑态（输入法组合态下的 Esc 先归输入法）
function onCellKeydownEscape(e: KeyboardEvent) {
  if (e.isComposing || e.key !== 'Escape') return;
  if (sgOpen.value) {
    closeSuggest();
    return;
  }
  clearActive();
}

// 编辑态输入框失焦（点击表格外）：回归原样。跳格时 activeCell 已切到新格，旧格 blur 不清状态。
// 切浏览器标签/切窗口/最小化同样会给输入框发 blur（relatedTarget 为空、页面整体失焦），但那不是"把焦点
// 移到别处"——保持编辑态与候选下拉，回标签页时 Chromium 会自动把焦点还原给输入框（不重跑 select 全选）；
// 页面内真实移焦（hasFocus 仍真，含点空白处 relatedTarget 为空的情形）照旧退出
function onCellBlur(e: FocusEvent, rowIndex: number, col: EntryColumn) {
  if (e.relatedTarget === null && !document.hasFocus()) return;
  const a = activeCell.value;
  if (a && a.row === rowIndex && a.key === col.key) clearActive();
}

// ---------------- 行增删（组件只表达意图，rows 由消费方增删） ----------------

// 请求在 index 处插入一行；消费方若在事件里同步插入，则把焦点落到新行首个可编辑列（异步插入的场景由消费方自行 focusCell）
function requestInsert(index: number) {
  const before = props.rows.length;
  emit('insert-row', index);
  const key = navColumnsOf(props.rows[index] ?? ({} as Row))[0]?.key;
  if (key && props.rows.length > before) setActive(index, key);
}

function requestDelete(index: number) {
  emit('delete-row', index);
}

// ---------------- 候选补全（列定义 suggest；表格管下拉/键盘/防抖/竞态，消费方管搜什么/怎么画/填什么） ----------------

const SUGGEST_MIN_WIDTH = 360;
// 下拉行高估算（与样式一致）：单行候选 32；两行主列（列声明 secondary）48；表头 30 + 上下 padding 8
const SG_ROW_H = 32;
const SG_STACKED_ROW_H = 48;
// 最大高度：单行形态约 7 条；两行形态行更高，放宽到约 6 条，不至于两行刚展开就出滚动条
const SG_MAX_H = 240;
const SG_STACKED_MAX_H = 330;

// UI 态（驱动下拉渲染）
const sgOpen = ref(false);
const sgLoading = ref(false);
const sgItems = shallowRef<unknown[]>([]);
const sgHighlight = ref(0);
// 当前展示候选对应的关键词（结果到达时随 items 一起更新，命中高亮据此分词；在途请求不提前改，避免旧列表闪新高亮）
const sgKeyword = ref('');
const sgStyle = shallowRef<Record<string, string>>({});
const sgListEl = ref<HTMLElement | null>(null);

// 过程态（不进响应式）：防抖定时器、待发请求、请求序号（旧响应丢弃）、"回车时结果未到 → 到达即选首条"
interface SuggestRequest {
  cfg: EntrySuggest;
  keyword: string;
  row: Row;
  rowIndex: number;
  key: string;
}
let sgTimer = 0;
let sgReq: SuggestRequest | null = null;
let sgSeq = 0;
let sgPickOnArrive = false;

// 当前激活列的候选配置
const activeSuggest = computed<EntrySuggest | null>(() => {
  const a = activeCell.value;
  if (!a) return null;
  return props.columns.find((c) => c.key === a.key)?.suggest ?? null;
});

// 候选单元格视图。表格形式：render 优先（消费方自理，不做高亮/title）；否则 key 直取纯文本并做命中词高亮，
// 列声明 secondary 时渲染主行 + 副行的两行结构（副行为空则退回单行）。列表形式走 suggest.render。
// 运行时声明 props：函数式组件不声明则全部按 attrs 落到根节点（item/column 会被序列化成 DOM 属性）
const SuggestItemView: FunctionalComponent<{
  item: unknown;
  column?: EntrySuggestColumn;
  keyword?: string;
}> = (p) => {
  if (p.column) {
    if (p.column.render) return p.column.render(p.item);
    const tokens = splitKeywords(p.keyword ?? '');
    const main = String((p.item as Record<string, unknown>)[p.column.key] ?? '');
    const sub = p.column.secondary?.(p.item) ?? '';
    if (!sub) return highlightText(main, tokens);
    return h('span', { class: 'sg-stack' }, [
      h('span', { class: 'sg-main' }, highlightText(main, tokens)),
      h('span', { class: 'sg-sub' }, highlightText(sub, tokens)),
    ]);
  }
  const cfg = activeSuggest.value;
  return cfg?.render ? cfg.render(p.item) : String(p.item);
};
SuggestItemView.props = ['item', 'column', 'keyword'];

// 纯文本列（key 直取）的 td 原生 title 兜底全文，两行主列把主/副行都带上；render 列由消费方自理
function sgCellTitle(col: EntrySuggestColumn, item: unknown): string | undefined {
  if (col.render) return undefined;
  const main = String((item as Record<string, unknown>)[col.key] ?? '');
  const sub = col.secondary?.(item) ?? '';
  const text = sub ? `${main}\n${sub}` : main;
  return text || undefined;
}

// 输入即防抖搜索。关键词直接读 input 值（不依赖 v-model 监听顺序）；输入法组合中不搜，Vue 在 compositionend 后
// 会补发一次 input 事件，此时再搜
function onCellInput(e: Event, row: Row, rowIndex: number, col: EntryColumn) {
  const cfg = col.suggest;
  if (!cfg || (e as InputEvent).isComposing) return;
  const keyword = (e.target as HTMLInputElement).value.trim();
  clearSuggestTimer();
  if (keyword.length < (cfg.minLength ?? 1)) {
    closeSuggest();
    return;
  }
  sgReq = { cfg, keyword, row, rowIndex, key: col.key };
  sgTimer = window.setTimeout(() => {
    sgTimer = 0;
    void runSearch();
  }, cfg.debounce ?? 200);
}

function clearSuggestTimer() {
  if (sgTimer) {
    clearTimeout(sgTimer);
    sgTimer = 0;
  }
}

async function runSearch() {
  const req = sgReq;
  if (!req) return;
  const seq = ++sgSeq;
  sgLoading.value = true;
  openSuggest();
  let items: unknown[];
  try {
    items = await req.cfg.search(req.keyword, req.row, req.rowIndex);
  } catch {
    // 搜索失败按无结果处理：接口错误的 toast 由 axios 拦截器统一弹（9.4 唯一弹点）
    items = [];
  }
  // 旧请求、列表已关闭、或焦点已不在发起搜索的那一格：丢弃
  if (seq !== sgSeq) return;
  const a = activeCell.value;
  if (!a || toRaw(a.rowObj) !== toRaw(req.row) || a.key !== req.key) return;
  sgLoading.value = false;
  sgItems.value = items;
  sgHighlight.value = 0;
  sgKeyword.value = req.keyword;
  // 高度按候选数估算、并据此决定是否上翻：结果到达后必须重算一次（打开时还是"搜索中"的一行高）
  updateSuggestPos();
  if (sgPickOnArrive) {
    sgPickOnArrive = false;
    if (items.length) pickSuggest(0);
  }
}

// 候选列表的键盘接管：返回 true 表示事件已处理（跳格逻辑不再执行）
function onSuggestKeydown(e: KeyboardEvent): boolean {
  if (sgOpen.value && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const n = sgItems.value.length;
    if (n) sgHighlight.value = (sgHighlight.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    return true;
  }
  if (e.key !== 'Enter' && e.key !== 'Tab') return false;
  // 防抖未到：立即搜并到达即选首条（快速输入后立刻回车不丢选择）
  if (sgTimer) {
    e.preventDefault();
    clearSuggestTimer();
    sgPickOnArrive = true;
    void runSearch();
    return true;
  }
  // 请求在途：到达即选首条
  if (sgLoading.value) {
    e.preventDefault();
    sgPickOnArrive = true;
    return true;
  }
  if (sgOpen.value && sgItems.value.length) {
    e.preventDefault();
    pickSuggest(sgHighlight.value);
    return true;
  }
  // 无匹配：关列表，交回普通跳格
  if (sgOpen.value) closeSuggest();
  return false;
}

// 选中候选：消费方写行 → 焦点落 pickJumpTo 指定格（setActive 自带聚焦+全选，打字即录）；
// 未配置、配错 key、或指向静态列时回落"下一可编辑格"，误配置优雅降级不卡焦点
function pickSuggest(i: number) {
  const a = activeCell.value;
  const cfg = activeSuggest.value;
  const item = sgItems.value[i];
  if (!a || !cfg || item === undefined) return;
  // 选中即接受：旧激活格（搜索入口）不再回填快照，onPick 的新值生效
  a.restoreValue = undefined;
  closeSuggest();
  cfg.onPick(item, a.rowObj, a.row);
  const jump = cfg.pickJumpTo;
  if (jump && jump !== a.key && navColumnsOf(a.rowObj).some((c) => c.key === jump)) {
    setActive(a.row, jump);
    return;
  }
  moveNext(a.row, a.key);
}

function openSuggest() {
  if (sgOpen.value) return;
  sgOpen.value = true;
  updateSuggestPos();
  window.addEventListener('resize', updateSuggestPos);
}

function closeSuggest() {
  clearSuggestTimer();
  sgReq = null;
  sgPickOnArrive = false;
  sgSeq++;
  sgLoading.value = false;
  if (!sgOpen.value) return;
  sgOpen.value = false;
  sgItems.value = [];
  sgHighlight.value = 0;
  window.removeEventListener('resize', updateSuggestPos);
}

// 下拉是滚动容器内的绝对定位层：坐标 = 视口坐标 − 容器视口原点 + 滚动量。
// 不用 Teleport + fixed——fixed 层在滚动时由合成线程先滚、JS 事件后追，会滞后一两帧浮在页面上；
// 绝对定位随内容原生滚动且被容器 overflow 裁剪，结构上盖不到表格外（z-index 只需压过吸顶表头/合计）。
// 下方空间不够且上方更宽裕时翻到单元格上方；高度按候选数与行形态估算，宽度取单元格宽与配置宽的较大者、
// 再钳进容器可视宽（下限仍不低于配置宽，极窄容器宁可被裁剪也不缩成不可用的窄条），左缘夹在可视区内
function updateSuggestPos() {
  const wrap = wrapEl.value;
  const td = activeInputEl.value?.closest('td');
  const cfg = activeSuggest.value;
  if (!wrap || !td || !cfg) return;
  const tdR = td.getBoundingClientRect();
  const wrapR = wrap.getBoundingClientRect();
  const width = Math.min(
    Math.max(tdR.width, cfg.width ?? SUGGEST_MIN_WIDTH),
    Math.max(wrap.clientWidth - 8, SUGGEST_MIN_WIDTH),
  );
  const left = Math.max(
    wrap.scrollLeft,
    Math.min(tdR.left - wrapR.left + wrap.scrollLeft, wrap.scrollLeft + wrap.clientWidth - width - 8),
  );
  const spaceBelow = wrapR.bottom - Math.max(wrapR.top, tdR.bottom);
  const stacked = !!cfg.columns?.some((c) => c.secondary);
  const estHeight = Math.min(
    stacked ? SG_STACKED_MAX_H : SG_MAX_H,
    sgItems.value.length ? 30 + sgItems.value.length * (stacked ? SG_STACKED_ROW_H : SG_ROW_H) + 8 : 34,
  );
  const spaceAbove = tdR.top - wrapR.top;
  const flip = spaceBelow < estHeight + 8 && spaceAbove > spaceBelow;
  const top = flip
    ? tdR.top - wrapR.top + wrap.scrollTop - estHeight - 4
    : tdR.bottom - wrapR.top + wrap.scrollTop;
  sgStyle.value = {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    width: `${width}px`,
    maxHeight: `${estHeight}px`,
  };
}

// 高亮项随键盘滚入列表可视区
watch(sgHighlight, () => {
  void nextTick(() => sgListEl.value?.querySelector('.is-highlight')?.scrollIntoView({ block: 'nearest' }));
});

onBeforeUnmount(closeSuggest);

// ---------------- 展示 ----------------

function cellText(row: Row, col: EntryColumn): string {
  const v = row[col.key];
  return col.format ? col.format(row) : v == null ? '' : String(v);
}

// 对齐映射为 class（默认左对齐不加类），td/th 不写内联样式；主表与候选下拉共用
const ALIGN_CLASS = { left: undefined, center: 'ta-center', right: 'ta-right' } as const;
function alignClass(align?: 'left' | 'center' | 'right'): string | undefined {
  return ALIGN_CLASS[align ?? 'left'];
}

// 候选下拉的列宽：数字按 px，字符串原样；不给则均分剩余（同主表 colgroup 规则）
function suggestColWidth(col: EntrySuggestColumn): string | undefined {
  return typeof col.width === 'number' ? `${col.width}px` : col.width || undefined;
}

// ---------------- 列宽（定义 + 拖拽覆盖 + 持久化）----------------

const MIN_COL_WIDTH = 60;
const IDX_COL_WIDTH = 56;
const storageKey = () => (props.persistenceKey ? `butler-entry-table-widths:${props.persistenceKey}` : null);

// 拖拽覆盖值（列 key → px），优先于列定义 width；整体替换以触发 colgroup 重渲染
const widthOverrides = shallowRef<Map<string, number>>(loadWidths());

function loadWidths(): Map<string, number> {
  const key = storageKey();
  if (!key) return new Map();
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const entries: Array<[string, number]> = [];
    for (const [k, v] of Object.entries(parsed)) if (typeof v === 'number' && v > 0) entries.push([k, v]);
    return new Map(entries);
  } catch {
    // 存储不可用或内容损坏：按无持久化处理
    return new Map();
  }
}

function persistWidths() {
  const key = storageKey();
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(widthOverrides.value)));
  } catch {
    // 隐私模式/配额不足：静默降级为仅本次挂载有效
  }
}

// 列实际宽度：拖拽覆盖值 > 列定义（数字按 px，字符串原样）；undefined = 弹性列，均分剩余空间
function effectiveWidth(col: EntryColumn): string | undefined {
  const override = widthOverrides.value.get(col.key);
  if (override != null) return `${override}px`;
  return typeof col.width === 'number' ? `${col.width}px` : col.width || undefined;
}

// <col> 与 <table> 的 DOM 句柄：拖拽期间直写宽度（不经 Vue 状态，原生重排零重渲染）
const wrapEl = ref<HTMLElement | null>(null);
const tableEl = ref<HTMLTableElement | null>(null);
const colEls = new Map<string, HTMLTableColElement>();
function setColEl(key: string) {
  return (el: unknown) => {
    if (el) colEls.set(key, el as HTMLTableColElement);
    else colEls.delete(key);
  };
}

// 列的像素宽：px 定义直接取数；百分比/未定宽从当前渲染尺寸物化
function pixelWidth(col: EntryColumn): number {
  const w = effectiveWidth(col);
  const n = w?.endsWith('px') ? Number.parseFloat(w) : Number.NaN;
  if (Number.isFinite(n)) return n;
  return colEls.get(col.key)?.getBoundingClientRect().width ?? MIN_COL_WIDTH;
}

// 无弹性列（全部定宽）时，表格总宽跟随列宽之和（横向滚动消化），拖拽才不会被浏览器按比例"回弹"；
// 有弹性列时保持 width:100%，增量由弹性列吸收
function syncTableWidth(widths: Map<string, number>) {
  const table = tableEl.value;
  if (!table) return;
  if (props.columns.some((c) => effectiveWidth(c) == null)) {
    table.style.width = '';
    return;
  }
  let sum = IDX_COL_WIDTH;
  for (const c of props.columns) sum += Math.round(widths.get(c.key) ?? pixelWidth(c));
  table.style.width = `${sum}px`;
}

function clampWidth(col: EntryColumn, width: number): number {
  return Math.max(col.minWidth ?? MIN_COL_WIDTH, Math.round(width));
}

// 消费方换列定义（弹性列增减）后重新判定表格总宽的钉住/放开
watch(
  () => props.columns,
  () => void nextTick(() => syncTableWidth(new Map())),
);

interface ResizeDrag {
  col: EntryColumn;
  colEl: HTMLTableColElement;
  handle: HTMLElement;
  startX: number;
  startWidth: number;
  delta: number;
  raf: number;
  // 拖拽开始时各列的像素宽快照（供全定宽场景累加表格总宽）
  widths: Map<string, number>;
}
let drag: ResizeDrag | null = null;

// 指针事件 + setPointerCapture：鼠标/触屏统一，拖出表头仍持续跟踪；pointermove 经 rAF 合帧后直写 <col>
function onResizeStart(e: PointerEvent, col: EntryColumn) {
  if (drag || col.resizable === false || e.button !== 0) return;
  const colEl = colEls.get(col.key);
  const handle = e.currentTarget as HTMLElement | null;
  if (!colEl || !handle) return;
  e.preventDefault();
  const widths = new Map(props.columns.map((c) => [c.key, pixelWidth(c)] as const));
  const startWidth = widths.get(col.key) ?? MIN_COL_WIDTH;
  // 未定宽/百分比列先物化为 px，之后的增量才有确定基准
  colEl.style.width = `${startWidth}px`;
  drag = { col, colEl, handle, startX: e.clientX, startWidth, delta: 0, raf: 0, widths };
  handle.classList.add('is-resizing');
  handle.setPointerCapture(e.pointerId);
  handle.addEventListener('pointermove', onResizeMove);
  handle.addEventListener('pointerup', onResizeEnd);
  handle.addEventListener('pointercancel', onResizeEnd);
}

function onResizeMove(e: PointerEvent) {
  const d = drag;
  if (!d) return;
  d.delta = e.clientX - d.startX;
  if (d.raf) return;
  d.raf = requestAnimationFrame(() => {
    d.raf = 0;
    if (drag !== d) return;
    const width = clampWidth(d.col, d.startWidth + d.delta);
    d.colEl.style.width = `${width}px`;
    d.widths.set(d.col.key, width);
    syncTableWidth(d.widths);
  });
}

function onResizeEnd() {
  const d = drag;
  if (!d) return;
  drag = null;
  if (d.raf) cancelAnimationFrame(d.raf);
  d.handle.classList.remove('is-resizing');
  d.handle.removeEventListener('pointermove', onResizeMove);
  d.handle.removeEventListener('pointerup', onResizeEnd);
  d.handle.removeEventListener('pointercancel', onResizeEnd);
  // 未真正拖动（如双击前的单击）：不产生覆盖值，物化的内联宽度还原为定义值
  if (Math.abs(d.delta) < 1) {
    d.colEl.style.width = effectiveWidth(d.col) ?? '';
    syncTableWidth(d.widths);
    return;
  }
  const width = clampWidth(d.col, d.startWidth + d.delta);
  d.colEl.style.width = `${width}px`;
  d.widths.set(d.col.key, width);
  widthOverrides.value = new Map(widthOverrides.value).set(d.col.key, width);
  syncTableWidth(d.widths);
  persistWidths();
  emit('column-width-change', { key: d.col.key, width });
}

// 双击手柄：清除覆盖值，回到列定义宽度（弹性列回到均分）
function resetWidth(col: EntryColumn) {
  if (!widthOverrides.value.has(col.key)) return;
  const next = new Map(widthOverrides.value);
  next.delete(col.key);
  widthOverrides.value = next;
  // Vue 对 undefined→undefined 的样式不打补丁，拖拽时直写的内联宽度须手动还原
  const colEl = colEls.get(col.key);
  if (colEl) colEl.style.width = effectiveWidth(col) ?? '';
  // 等 colgroup 按新定义重渲染后再按实际尺寸同步表格总宽（全定宽场景）
  void nextTick(() => syncTableWidth(new Map()));
  persistWidths();
  emit('column-width-change', { key: col.key, width: null });
}

defineExpose({
  // 编程式聚焦某个单元格（供消费方做默认焦点等）
  focusCell(row: number, key: string) {
    setActive(row, key);
  },
});
</script>

<template>
  <div
    ref="wrapEl"
    class="entry-table-wrap"
    :class="{ 'has-footer': totals }"
  >
    <table
      ref="tableEl"
      class="entry-table"
    >
      <caption class="sr-only">
        {{ caption }}
      </caption>
      <colgroup>
        <col class="idx-col">
        <col
          v-for="col in columns"
          :key="col.key"
          :ref="setColEl(col.key)"
          :style="{ width: effectiveWidth(col) }"
        >
      </colgroup>
      <thead>
        <tr>
          <th
            class="idx"
            scope="col"
          >
            #
          </th>
          <th
            v-for="col in columns"
            :key="col.key"
            scope="col"
            :class="alignClass(col.align)"
          >
            {{ col.label }}
            <span
              v-if="col.resizable !== false"
              class="col-resizer"
              aria-hidden="true"
              @pointerdown="onResizeStart($event, col)"
              @dblclick="resetWidth(col)"
            />
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, ri) in rows"
          :key="ri"
        >
          <td class="idx">
            <span class="idx-num">{{ ri + 1 }}</span>
            <span class="row-ops">
              <button
                type="button"
                class="row-op is-add"
                tabindex="-1"
                title="在下方插入一行"
                aria-label="在下方插入一行"
                @click="requestInsert(ri + 1)"
              >
                <app-icon
                  name="plus"
                  :size="12"
                  :stroke-width="2.5"
                />
              </button>
              <button
                type="button"
                class="row-op is-del"
                tabindex="-1"
                title="删除本行"
                aria-label="删除本行"
                @click="requestDelete(ri)"
              >
                <app-icon
                  name="minus"
                  :size="12"
                  :stroke-width="2.5"
                />
              </button>
            </span>
          </td>
          <td
            v-for="col in columns"
            :key="col.key"
            class="entry-cell"
            :class="[
              alignClass(col.align),
              {
                'is-active': isActive(row, col.key),
                'is-static': isStatic(col) || isLockedCell(row, col),
                'is-locked': isLockedCell(row, col),
              },
            ]"
            @click="activate(ri, col)"
          >
            <div class="entry-cell-inner">
              <slot
                v-if="col.slot"
                :name="col.slot"
                :row="row"
                :index="ri"
              />
              <input
                v-else-if="isActive(row, col.key)"
                :ref="setActiveInputEl"
                v-model="row[col.key]"
                class="entry-input"
                :placeholder="col.placeholder"
                :aria-label="col.label"
                :inputmode="col.inputMode"
                :aria-autocomplete="col.suggest ? 'list' : undefined"
                :aria-expanded="col.suggest ? sgOpen : undefined"
                autocomplete="off"
                @input="onCellInput($event, row, ri, col)"
                @keydown="onCellKeydown($event, ri, col)"
                @keydown.esc="onCellKeydownEscape"
                @blur="onCellBlur($event, ri, col)"
              >
              <span
                v-else
                class="entry-text"
                :class="{ 'is-blank': !cellText(row, col) }"
                :data-placeholder="col.placeholder"
                :title="cellText(row, col) || undefined"
              >{{ cellText(row, col) }}</span>
            </div>
          </td>
        </tr>
      </tbody>
      <tfoot v-if="totals">
        <tr>
          <td class="idx">
            {{ totalsLabel }}
          </td>
          <td
            v-for="col in columns"
            :key="col.key"
            :class="alignClass(col.align)"
          >
            {{ totals[col.key] ?? '' }}
          </td>
        </tr>
      </tfoot>
    </table>
    <!-- 候选下拉：滚动容器内的绝对定位层（随内容滚动、被容器裁剪，盖不到表格外）；
         mousedown.prevent 保住输入框焦点（否则点候选先触发 blur 退出编辑），click 才选中 -->
    <div
      v-if="sgOpen && activeSuggest"
      ref="sgListEl"
      class="entry-suggest"
      :style="sgStyle"
      role="listbox"
      @mousedown.prevent
    >
      <div
        v-if="sgLoading && !sgItems.length"
        class="entry-suggest-hint"
      >
        搜索中…
      </div>
      <div
        v-else-if="!sgItems.length"
        class="entry-suggest-hint"
      >
        {{ activeSuggest.emptyText ?? '无匹配' }}
      </div>
      <!-- 表格形式：表头 + 列对齐的 mini 表格（列由 suggest.columns 定义） -->
      <table
        v-else-if="activeSuggest.columns"
        class="entry-suggest-table"
      >
        <colgroup>
          <col
            v-for="c in activeSuggest.columns"
            :key="c.key"
            :style="{ width: suggestColWidth(c) }"
          >
        </colgroup>
        <thead>
          <tr>
            <th
              v-for="c in activeSuggest.columns"
              :key="c.key"
              :class="alignClass(c.align)"
              scope="col"
            >
              {{ c.title }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(item, i) in sgItems"
            :key="activeSuggest.itemKey ? activeSuggest.itemKey(item) : i"
            :class="{ 'is-highlight': i === sgHighlight }"
            role="option"
            :aria-selected="i === sgHighlight"
            @mouseenter="sgHighlight = i"
            @click="pickSuggest(i)"
          >
            <td
              v-for="c in activeSuggest.columns"
              :key="c.key"
              :class="[alignClass(c.align), { 'is-stacked': !!c.secondary }]"
              :title="sgCellTitle(c, item)"
            >
              <suggest-item-view
                :item="item"
                :column="c"
                :keyword="sgKeyword"
              />
            </td>
          </tr>
        </tbody>
      </table>
      <!-- 列表形式：无 columns 时的简单行 -->
      <template v-else>
        <div
          v-for="(item, i) in sgItems"
          :key="activeSuggest.itemKey ? activeSuggest.itemKey(item) : i"
          class="entry-suggest-item"
          :class="{ 'is-highlight': i === sgHighlight }"
          role="option"
          :aria-selected="i === sgHighlight"
          @mouseenter="sgHighlight = i"
          @click="pickSuggest(i)"
        >
          <suggest-item-view :item="item" />
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
/* 行高/内边距/配色收口成变量：改一处全联动。声明在滚动容器根上（候选下拉在容器子树内可继承）。
   主色/危险色接全局 token（index.css @theme，与 naive 主题同源），中性色为组件局部值 */
.entry-table-wrap {
  --et-row-h: 34px;
  --et-cell-pad-x: 8px;
  --et-idx-w: 56px;
  --et-border: #e8e8e8;
  --et-primary: var(--color-primary, #1677ff);
  --et-error: var(--color-error, #d03050);
  --et-row-hover: var(--color-primary-bg, #e6f4ff);
  --et-th-bg: #fafafa;
  --et-text: rgba(0, 0, 0, 0.88);
  --et-text-weak: rgba(0, 0, 0, 0.45);
}

.entry-table-wrap {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: auto;
  background: #fff;
  /* 吸顶表头会盖住向上滚入视口的行：scrollIntoView/focus 的滚动按表头高度避让 */
  scroll-padding-top: var(--et-row-h);
}

.entry-table-wrap.has-footer {
  /* 吸底合计行同理避让 */
  scroll-padding-bottom: var(--et-row-h);
}

.entry-table {
  width: 100%;
  /* separate + 零间距：sticky 表头在 collapse 下会丢边框 */
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  font-size: 14px;
  /* 等宽数字：数量/金额列键入时字形宽度稳定 */
  font-variant-numeric: tabular-nums;
  /* 顶线画在 th 上（随表头一起粘住，卷动后头顶不断线），表格自身只留左线 */
  border-left: 1px solid var(--et-border);
}

.entry-table .idx-col {
  width: var(--et-idx-w);
}

.entry-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  height: var(--et-row-h);
  padding: 0 var(--et-cell-pad-x);
  background: var(--et-th-bg);
  font-weight: 500;
  color: var(--et-text);
  text-align: left;
  user-select: none;
  border-top: 1px solid var(--et-border);
  border-right: 1px solid var(--et-border);
  border-bottom: 1px solid var(--et-border);
}

/* 列宽手柄：贴 th 右缘 8px 命中区（全在本列内，不越界到下一列被其背景遮挡），视觉为悬停/拖拽时的 2px 主色线 */
.col-resizer {
  position: absolute;
  top: 0;
  right: 0;
  width: 8px;
  height: 100%;
  cursor: col-resize;
  touch-action: none;
}

.col-resizer::after {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 2px;
}

.col-resizer:hover::after,
.col-resizer.is-resizing::after {
  background: var(--et-primary);
}

.entry-table td {
  padding: 0;
  height: var(--et-row-h);
  vertical-align: middle;
  overflow: hidden;
  border-right: 1px solid var(--et-border);
  border-bottom: 1px solid var(--et-border);
}

.entry-table .ta-center {
  text-align: center;
}

.entry-table .ta-right {
  text-align: right;
}

/* td 保持 table-cell（骨架），flex 下沉到内层 div——td 直接改 display 会脱离表格格式上下文导致布局塌陷 */
.entry-cell-inner {
  display: flex;
  align-items: center;
  width: 100%;
  height: 100%;
}

.entry-table .idx {
  text-align: center;
  color: var(--et-text-weak);
}

/* 合计行：吸底，数字继承列对齐落在各自列下；
   顶部 1px 线用 box-shadow 画——在流内与末行底边框重合成一条线，盖住滚动中的数据行时则成为分隔线
   （用 border-top 会在流内与末行底边叠成 2px） */
.entry-table tfoot td {
  position: sticky;
  bottom: 0;
  z-index: 1;
  height: var(--et-row-h);
  padding: 0 var(--et-cell-pad-x);
  background: var(--et-th-bg);
  font-weight: 500;
  color: var(--et-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: 0 -1px 0 var(--et-border);
}

.entry-table tfoot td.idx {
  color: var(--et-text);
}

/* 序号格即行把手：悬停该行时序号让位给行操作（加=下方插入、减=删除），悬停才出现，平时零噪音 */
.row-ops {
  display: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 100%;
}

.entry-table tbody tr:hover .idx-num {
  display: none;
}

.entry-table tbody tr:hover .row-ops {
  display: flex;
}

/* 圆形底色 + 白色线形图标：加号主色、减号危险色 */
.row-op {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 50%;
  color: #fff;
  cursor: pointer;
}

.row-op.is-add {
  background: var(--et-primary);
}

.row-op.is-del {
  background: var(--et-error);
}

.row-op:hover {
  opacity: 0.85;
}

/* 可编辑格：文本光标提示"点击即可填写" */
.entry-table tbody td.entry-cell:not(.is-static) {
  cursor: text;
}

/* 行悬停高亮：品牌色浅阶；激活格不高亮（高亮不得盖到 input 上） */
.entry-table tbody tr:hover td.entry-cell:not(.is-active) {
  background: var(--et-row-hover);
}

/* 可编辑格自身悬停：白底 + 主色描边（与激活态同款），静态格只跟随行高亮 */
.entry-table tbody tr:hover td.entry-cell:not(.is-static):hover {
  background: #fff;
}

/* 编辑态 / 可编辑格悬停统一描边：inset box-shadow 即"输入框边框"，不参与布局、与 1px 边框不打架 */
.entry-table td.entry-cell.is-active,
.entry-table tbody td.entry-cell:not(.is-static):hover {
  box-shadow: inset 0 0 0 1px var(--et-primary);
}

/* 空的可编辑格悬停时用 placeholder 提示（纯 CSS，不切换元素） */
.entry-table td.entry-cell:not(.is-static):hover .entry-text.is-blank::before {
  content: attr(data-placeholder);
  color: var(--et-text-weak);
}

/* 绑定行被锁的身份格：值由商品档案带出、本单不可改——灰显提示；is-static 已排除 text 光标与悬停描边 */
.entry-table td.entry-cell.is-locked .entry-text {
  color: var(--et-text-weak);
}

/* 与 .entry-text 同为 flex 居中的单行盒（高度自适应行高，不撑满单元格）：
   input 一旦 height:100%，Chrome 会在输入框内部再做一次垂直居中，其像素吸附比普通块低 1px，
   激活切换 span↔input 时文字上下跳动；高度自适应后两者逐像素重合（实测验证） */
.entry-input {
  flex: 1;
  /* input 作 flex 子项的自动最小宽度 = 固有宽度（约 170px），窄列（数量/单价等）里会溢出单元格 */
  min-width: 0;
  padding: 0 var(--et-cell-pad-x);
  border: none;
  outline: none;
  background: transparent;
  font: inherit;
  color: inherit;
  /* Chromium UA 样式给 input 写死 text-align: start，须显式继承 td 的对齐（右对齐列否则激活即左跳） */
  text-align: inherit;
}

.entry-input::placeholder {
  color: var(--et-text-weak);
}

.entry-text {
  flex: 1;
  min-width: 0;
  padding: 0 var(--et-cell-pad-x);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 候选下拉：滚动容器内的绝对定位层（位置由脚本按激活格算成内容坐标），随内容原生滚动、被容器裁剪；
   z-index 只需压过吸顶表头/合计（z=1），结构上盖不到表格外 */
.entry-suggest {
  position: absolute;
  z-index: 2;
  overflow-y: auto;
  padding: 4px 0;
  background: #fff;
  border: 1px solid var(--et-border);
  border-radius: 4px;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.12);
  font-size: 13px;
  color: var(--et-text);
}

.entry-suggest-item {
  padding: 0 12px;
  height: 32px;
  line-height: 32px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

/* 表格形式的下拉：列对齐依赖真实表格；表头在列表内吸顶，行整行高亮 */
.entry-suggest-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-variant-numeric: tabular-nums;
}

.entry-suggest-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 5px 8px;
  background: var(--et-th-bg);
  font-weight: 500;
  color: var(--et-text-weak);
  text-align: left;
  white-space: nowrap;
}

.entry-suggest-table td {
  padding: 6px 8px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 两行主列（列声明 secondary）：主行 20 + 副行 18 + 上下 padding 10 = 48px 固定行高（与脚本 SG_STACKED_ROW_H 一致）。
   名称加粗（600）、规格常规（400），两行同为 13px 主文字色——规格是区分性主键（电气元器件类按型号选品），
   层级靠字重表达而非弱化成注释。
   td 的 text-overflow 只管自身行内内容，块级子行要各自省略——两行互不影响、超长各截各的。
   内部节点由函数式组件 SuggestItemView 渲染，拿不到 scoped 属性，经 :deep 从 td 向下选 */
.entry-suggest-table td.is-stacked {
  height: 48px;
  padding: 5px 8px;
}

.entry-suggest-table td :deep(.sg-main),
.entry-suggest-table td :deep(.sg-sub) {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.entry-suggest-table td :deep(.sg-main) {
  line-height: 20px;
}

.entry-suggest-table td :deep(.sg-sub) {
  line-height: 18px;
}

/* 命中词：主色加粗、不铺底色（与整行高亮底叠加仍清晰） */
.entry-suggest-table td :deep(.sg-hl) {
  color: var(--et-primary);
  font-weight: 600;
}

.entry-suggest-table tbody tr {
  cursor: pointer;
}

.entry-suggest-table tbody tr.is-highlight {
  background: var(--et-row-hover);
}

/* 候选下拉的列对齐 class（主表的 .ta-* 挂在 .entry-table 子树，下拉在其外） */
.entry-suggest .ta-center {
  text-align: center;
}

.entry-suggest .ta-right {
  text-align: right;
}

.entry-suggest-hint {
  padding: 6px 12px;
  color: var(--et-text-weak);
}
</style>
