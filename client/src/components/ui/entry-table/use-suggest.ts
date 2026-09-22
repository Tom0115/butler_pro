import { computed, ref, shallowRef, toRaw, watch, onBeforeUnmount, type Ref } from 'vue';
import type { ActiveCell } from './use-active-cell';
import type { EntryColumn, EntryRow, EntrySuggest } from './types';

// 下拉行高估算与排版参数（2026-09-22 校准：字号 13→14 对齐主表、表头 30→34 对齐主表表头——
// 候选含决策数字且与主表同视野叠加，可读性与阅读节奏一致优先于密度；行高随之 32/48→34/52，
// 最大高 240/330→250/360 保持约 6 条可见）：单行候选 34；两行主列（列声明 secondary）52；
// 表头 34（SG_TH_H 单源）；上下 padding 8 = 列表形态 4px×2（表格形态滚动容器零 padding——
// sticky 表头下 padding 顶带是天窗；估算偏保守 ~6px 属安全方向，宁高估不裁剪）；loading/空态
// 预留 68（= 表头 34 + 行 34，spinner + 引导文案垂直居中，结果到达的高度跳动从 68→结果高）
export const SG_ROW_H = 34;
export const SG_STACKED_ROW_H = 52;
// 行高单源（表格 td 高与列表形态 .entry-suggest-item 高同源）：导出供 EntrySuggestLayer 内联
// 绑定为 CSS 变量 --et-sg-row-h / --et-sg-stack-h（表头 SG_TH_H → --et-sg-th-h 同款配方，
// 主表 IDX_COL_WIDTH → --et-idx-w 先例）
export const SG_TH_H = 34;
const SG_HINT_H = 68;
const SG_PADDING_Y = 8;
// 下拉最大高度：两形态均约 6 条可见，不至于刚展开就出滚动条
const SG_MAX_H = 250;
const SG_STACKED_MAX_H = 360;
const SUGGEST_MIN_WIDTH = 360;
// 滚动退场的结算窗口：窗口内无新 scroll 事件即视为滚动停止 → 重定位并按锚点可见性决定复现
const SCROLL_SETTLE_MS = 150;
// 渲染上限保险丝：候选场景本质是搜索过滤，截断 + 提示继续打字优于渲染千行——虚拟化对"绝对定位层 +
// sticky 表头 + 32/48 混排行高"的复杂度不成比例，行业候选下拉（GitHub/Google）同样截断不虚拟化
const SG_MAX_ITEMS = 100;
// 列定义 suggest 的缺省行为（EntrySuggest.debounce / minLength 未声明时）
const DEFAULT_DEBOUNCE_MS = 200;
const DEFAULT_MIN_LENGTH = 1;

// 一次待发/在途的搜索请求（非响应式过程态）：候选配置 + 关键词 + 发起格身份（竞态比对的基准）
interface SuggestRequest<Row extends EntryRow> {
  cfg: EntrySuggest;
  keyword: string;
  row: Row;
  rowIndex: number;
  key: string;
}

// 候选下拉状态机（业务无关：表格管下拉/键盘/防抖/竞态，消费方管搜什么/怎么画/填什么）：
// - 输入防抖搜索：关键词直接读 input 值；输入法组合中不搜，Vue 在 compositionend 后会补发一次 input 事件
// - 竞态：回车时防抖未到 → 立即搜并"到达即选首条"；请求在途 → 到达即选首条；旧请求按序号丢弃；
//   焦点已离开发起格的响应丢弃；"搜索中/无匹配"共用提示层（EntrySuggestLayer）
// - 选中候选：消费方写行（onPick）→ 焦点落 pickJumpTo 指定格（未配置/配错 key 回落下一可编辑格）
// - 定位：body 下的 fixed 层（EntrySuggestLayer Teleport 出表格），坐标即视口坐标——不受 wrap 的
//   overflow 裁剪与高度钳制（少行宿主被钳成一条缝盖住锚行的根因）；槽位保证不落在数据行上（见
//   computeSuggestStyle），滚动时退场隐藏、停止后重定位复现（见 onViewportScroll）
export function useSuggest<Row extends EntryRow>(options: {
  columns: () => EntryColumn[];
  activeCell: Ref<ActiveCell<Row> | null>;
  // 激活格输入框：fixed 定位以它所在 td 为锚（视口坐标的唯一来源）
  activeInputEl: Ref<HTMLInputElement | null>;
  navColumnsOf: (row: Row) => EntryColumn[];
  setActive: (row: number, key: string) => void;
  moveNext: (rowIndex: number, key: string) => void;
}) {
  // ---------------- UI 态（驱动下拉渲染）与过程态（不进响应式） ----------------

  const sgOpen = ref(false);
  const sgLoading = ref(false);
  const sgItems = shallowRef<unknown[]>([]);
  const sgHighlight = ref(0);
  // 当前展示候选对应的关键词（结果到达时随 items 一起更新，命中高亮据此分词；在途请求不提前改，避免旧列表闪新高亮）
  const sgKeyword = ref('');
  const sgStyle = ref<Record<string, string>>({});
  // 结果是否超过渲染上限被截断（EntrySuggestLayer 尾部提示行的显示依据）
  const sgTruncated = ref(false);
  // 滚动退场中（层临时不可见）：候选/高亮/在途状态全保留，滚动停止后重定位复现
  const sgHidden = ref(false);

  // 防抖定时器、待发请求、请求序号（旧响应丢弃）、"回车时结果未到 → 到达即选首条"
  // 滚动结算定时器（退场后的复现判定）
  let sgTimer = 0;
  let sgReq: SuggestRequest<Row> | null = null;
  let sgSeq = 0;
  let sgPickOnArrive = false;
  let sgScrollTimer = 0;

  // 当前激活列的候选配置
  const activeSuggest = computed<EntrySuggest | null>(() => {
    const a = options.activeCell.value;
    if (!a) return null;
    return options.columns().find((c) => c.key === a.key)?.suggest ?? null;
  });

  // ---------------- 搜索流 ----------------

  // 输入即防抖搜索。关键词直接读 input 值（不依赖 v-model 监听顺序）；输入法组合中不搜，Vue 在 compositionend
  // 后会补发一次 input 事件，此时再搜
  function onCellInput(e: Event, row: Row, rowIndex: number, col: EntryColumn) {
    const cfg = col.suggest;
    if (!cfg || (e as InputEvent).isComposing) return;
    const keyword = (e.target as HTMLInputElement).value.trim();
    clearSuggestTimer();
    if (keyword.length < (cfg.minLength ?? DEFAULT_MIN_LENGTH)) {
      closeSuggest();
      return;
    }
    sgReq = { cfg, keyword, row, rowIndex, key: col.key };
    sgTimer = window.setTimeout(() => {
      sgTimer = 0;
      void runSearch();
    }, cfg.debounce ?? DEFAULT_DEBOUNCE_MS);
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
      // 搜索失败按无结果处理：接口错误的 toast 由 axios 拦截器统一弹（frontend.md 唯一弹点）
      items = [];
    }
    // 旧请求、列表已关闭、或焦点已不在发起搜索的那一格：丢弃
    if (seq !== sgSeq) return;
    const a = options.activeCell.value;
    if (!a || toRaw(a.rowObj) !== toRaw(req.row) || a.key !== req.key) return;
    sgLoading.value = false;
    // 截断发生在状态机层：键盘 ↑↓ 高亮、回车选中与展示三者天然一致（都只见前 SG_MAX_ITEMS 条）
    sgTruncated.value = items.length > SG_MAX_ITEMS;
    sgItems.value = items.slice(0, SG_MAX_ITEMS);
    sgHighlight.value = 0;
    sgKeyword.value = req.keyword;
    // 高度按候选数估算、并据此决定是否上翻：结果到达后必须重算一次（打开时还是"搜索中"的一行高）
    updateSuggestPos();
    if (sgPickOnArrive) {
      sgPickOnArrive = false;
      if (items.length) pickSuggest(0);
    }
  }

  // ---------------- 键盘接管 ----------------

  // 候选流是否占用键盘（事件期同步读取，勿做成 computed——sgTimer 是闭包内普通定时器 id、
  // 非响应式依赖）：列表开着、或有搜索在途（防抖未发/请求未回）——期间方向键不参与跨格/跨行
  // 导航，用户此刻在编辑搜索词（打完字 200ms 内按 ← 挪光标不应被解释成跳格）
  function isSuggestBusy(): boolean {
    return sgOpen.value || sgLoading.value || sgTimer > 0;
  }

  // 候选列表的键盘接管：返回 true 表示事件已处理（跳格逻辑不再执行）
  function onSuggestKeydown(e: KeyboardEvent): boolean {
    if (isSuggestBusy() && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const n = sgItems.value.length;
      if (n) sgHighlight.value = (sgHighlight.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      return true;
    }
    if (e.key !== 'Enter' && e.key !== 'Tab') return false;
    // 结果未就绪（防抖未到 / 请求在途）→ 到达即选首条：快速输入后立刻回车不丢选择。
    // 防抖未到时顺带立即发起搜索；在途的旧请求由 runSearch 的序号比对自然丢弃
    if (sgTimer || sgLoading.value) {
      e.preventDefault();
      sgPickOnArrive = true;
      if (sgTimer) {
        clearSuggestTimer();
        void runSearch();
      }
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

  // ---------------- 选中候选 ----------------

  // 选中候选：消费方写行 → 焦点落 pickJumpTo 指定格（setActive 自带聚焦+全选，打字即录）；
  // 未配置、配错 key、或指向静态列时回落"下一可编辑格"，误配置优雅降级不卡焦点
  function pickSuggest(i: number) {
    const a = options.activeCell.value;
    const cfg = activeSuggest.value;
    const item = sgItems.value[i];
    if (!a || !cfg || item === undefined) return;
    // 选中即接受：旧激活格（搜索入口）不再回填快照，onPick 的新值生效
    a.restoreValue = undefined;
    closeSuggest();
    cfg.onPick(item, a.rowObj, a.row);
    const jump = cfg.pickJumpTo;
    if (jump && jump !== a.key && options.navColumnsOf(a.rowObj).some((c) => c.key === jump)) {
      options.setActive(a.row, jump);
      return;
    }
    options.moveNext(a.row, a.key);
  }

  // ---------------- 开关与定位 ----------------

  function openSuggest() {
    if (sgOpen.value) return;
    sgOpen.value = true;
    sgHidden.value = false;
    updateSuggestPos();
    window.addEventListener('resize', updateSuggestPos);
    // capture：scroll 不冒泡，捕获阶段才能在 window 上收齐 wrap 滚/页面级宿主滚/任何容器滚
    window.addEventListener('scroll', onViewportScroll, { capture: true, passive: true });
  }

  function closeSuggest() {
    clearSuggestTimer();
    sgReq = null;
    sgPickOnArrive = false;
    sgSeq++;
    sgLoading.value = false;
    if (sgScrollTimer) {
      clearTimeout(sgScrollTimer);
      sgScrollTimer = 0;
    }
    if (!sgOpen.value) return;
    sgOpen.value = false;
    sgItems.value = [];
    sgHighlight.value = 0;
    sgTruncated.value = false;
    window.removeEventListener('resize', updateSuggestPos);
    window.removeEventListener('scroll', onViewportScroll, true);
  }

  // 层是 body 下的 fixed 元素：锚 td 的 rect 即视口坐标，直接可用（无「− 容器原点 + scrollTop」换算）。
  // 槽位与宽高的几何计算见 computeSuggestStyle（纯函数）
  function updateSuggestPos() {
    const td = options.activeInputEl.value?.closest('td');
    const cfg = activeSuggest.value;
    if (!td || !cfg) return;
    sgStyle.value = computeSuggestStyle(td, cfg, sgItems.value.length);
  }

  // 滚动退场（2026-09-22 定稿，取代旧架构「层放 wrap 内随内容原生滚动」）：fixed 层不在任何滚动
  // 内容里，滚动时锚点动、层不动——不处理就是浮在错位内容上追赶（合成线程先滚、JS 事件后追，
  // 滞后一两帧；2026-09-21 实测否决过 body+fixed 就是这个原因）。标准处置 = 滚动即隐藏
  // （floating-ui 的 hide 中间件 / VS Code 补全浮层同款）：任何非层内滚动 → 立即退场；滚动停止
  // （SCROLL_SETTLE_MS 无新事件）→ 重定位后按锚点可见性决定复现。层内滚动（↑↓ 高亮的
  // scrollIntoView 滚的是层自己的 overflow 容器）必须排除，否则每次方向键层都闪没
  function onViewportScroll(e: Event) {
    const t = e.target;
    if (t instanceof Element && t.closest('.entry-suggest')) return;
    sgHidden.value = true;
    if (sgScrollTimer) clearTimeout(sgScrollTimer);
    sgScrollTimer = window.setTimeout(() => {
      sgScrollTimer = 0;
      if (!sgOpen.value) return;
      const td = options.activeInputEl.value?.closest('td');
      if (!td) return;
      const r = td.getBoundingClientRect();
      // 锚定格滚出视口：保持隐藏（焦点与编辑态仍在），下一次滚动结算时再试
      if (r.top >= window.innerHeight || r.bottom <= 0) return;
      updateSuggestPos();
      sgHidden.value = false;
    }, SCROLL_SETTLE_MS);
  }

  // ---------------- 生命周期 ----------------

  // 激活格切换：关掉上一格的候选列表（聚焦由 useActiveCell 自行 watch）
  watch(options.activeCell, () => {
    closeSuggest();
  });

  onBeforeUnmount(closeSuggest);

  return {
    sgOpen,
    sgLoading,
    sgItems,
    sgHighlight,
    sgKeyword,
    sgTruncated,
    sgStyle,
    sgHidden,
    activeSuggest,
    onCellInput,
    onSuggestKeydown,
    isSuggestBusy,
    pickSuggest,
    closeSuggest,
  };
}

// 表格在用户眼里的可视底：表格盒底（含合计行）∩ 实际在滚动的纵向祖先可视底 ∩ 视口底。
// 只认「实际在滚」（scrollHeight > clientHeight）而非仅看 overflow 值——页根这类 overflow:auto
// 但内容永不超高的祖先不该把底缘抬到自己身上。契约宿主（表格内滚）内容不满时 wrap 不滚，底缘 =
// 表格盒底（层落进 wrap 的行下空白区）；滚动时底缘 = wrap 可视底（末行在折线下时层落到可视表底
// 之下，不进折线）；页面级滚动宿主（POS 经 DocShell 的 n-scrollbar）同理取交集。
// 布局读取仅在下拉打开/结果到达/滚动结算/resize 时执行，不在滚动热路径上
function visualTableBottom(tableEl: HTMLElement): number {
  let bottom = Math.min(tableEl.getBoundingClientRect().bottom, window.innerHeight);
  let p = tableEl.parentElement;
  while (p && p !== document.documentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll' || oy === 'hidden') && p.scrollHeight > p.clientHeight + 1) {
      bottom = Math.min(bottom, p.getBoundingClientRect().bottom);
    }
    p = p.parentElement;
  }
  return bottom;
}

// 候选下拉的定位样式（fixed 视口坐标，纯计算，与状态机解耦）：
// 宽 = max(单元格宽, 配置宽) 钳进视口；左缘对齐锚格、钳进视口。
// 纵向「不盖数据行优先」的槽位判定：
// - 末行锚定（POS 全流程——末行选品追加新空行，搜索格永远在末行），或表格可视底以下摆得下
//   最低可视高（表头 + 2 行）→ 层从表格可视底展开：先占行下空白、不够就越出表格盖到表外内容
//   （合计/结算卡——临时盖、选完即回），任何数据格不被覆盖；
// - 否则（超长表中部行、表格底在折线下）→ 现状语义兜底：锚下方优先 + 高度钳制 + 上翻，全按
//   视口计——此场景盖住下方行不可避免（行业惯例，松手即回），但永不裁顶
function computeSuggestStyle(
  td: HTMLElement,
  cfg: EntrySuggest,
  itemCount: number,
): Record<string, string> {
  const tdR = td.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(
    Math.max(tdR.width, cfg.width ?? SUGGEST_MIN_WIDTH),
    Math.max(vw - 2 * SG_PADDING_Y, SUGGEST_MIN_WIDTH),
  );
  const left = Math.max(SG_PADDING_Y, Math.min(tdR.left, vw - width - SG_PADDING_Y));
  const stacked = !!cfg.columns?.some((c) => c.secondary);
  const estHeight = Math.min(
    stacked ? SG_STACKED_MAX_H : SG_MAX_H,
    itemCount
      ? SG_TH_H + itemCount * (stacked ? SG_STACKED_ROW_H : SG_ROW_H) + SG_PADDING_Y
      : SG_HINT_H,
  );
  const GAP = 4; // 层缘与锚定格/视口底的视觉间隙
  const rowH = stacked ? SG_STACKED_ROW_H : SG_ROW_H;
  const minUsableH = SG_TH_H + 2 * rowH + SG_PADDING_Y;
  const tableEl = td.closest('table');
  const anchorTr = td.closest('tr');
  const tbody = td.closest('tbody');
  const isLastRow = !!anchorTr && anchorTr === tbody?.lastElementChild;
  const tableBottom = tableEl ? visualTableBottom(tableEl) : tdR.bottom;
  let top: number;
  let maxHeight: number;
  if (tableEl && (isLastRow || vh - GAP - tableBottom >= minUsableH)) {
    // 表格底槽：末行锚定时贴着锚行（表格盒底 = 末行底 + 合计），越出表格也只盖表外内容
    top = tableBottom;
    maxHeight = Math.max(0, Math.min(estHeight, vh - GAP - tableBottom));
  } else {
    // 锚下方优先 + 高度钳制（视口版）：下方可用 = 摆得下完整估算高、或至少摆得下最低可视高——
    // 大候选差几十像素不构成放弃该侧的理由，钳 maxHeight + 内部滚动看其余候选；仅上方可用才上翻
    // （此时 top ≥ 0 恒成立）；两侧都不可用（极矮视口）贴视口底兜底，永不裁顶
    const fitsFull = Math.min(estHeight, minUsableH);
    const availBelow = vh - GAP - tdR.bottom;
    const availAbove = tdR.top - GAP;
    if (availBelow >= fitsFull) {
      top = tdR.bottom;
      maxHeight = Math.min(estHeight, availBelow);
    } else if (availAbove >= fitsFull) {
      maxHeight = Math.min(estHeight, availAbove);
      top = tdR.top - maxHeight - GAP;
    } else {
      maxHeight = Math.max(0, Math.min(estHeight, vh - 2 * GAP));
      top = Math.max(GAP, Math.min(tdR.bottom, vh - GAP - maxHeight));
    }
  }
  return {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    width: `${width}px`,
    maxHeight: `${Math.round(maxHeight)}px`,
  };
}
