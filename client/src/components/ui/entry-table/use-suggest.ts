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
// 比较制上翻的偏置行数：上方比下方多看得见 2 条候选才值得翻（派生偏置 = 本常量 × 行高）
const FLIP_BIAS_ROWS = 2;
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
//   overflow 裁剪与高度钳制；纵向锚格正下方优先、锚格永不被盖（见 computeSuggestStyle），滚动时
//   退场隐藏、停止后重定位复现（见 onViewportScroll）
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

// 候选下拉的定位样式（fixed 视口坐标，纯计算，与状态机解耦）：
// 宽 = max(单元格宽, 配置宽) 钳进视口；左缘对齐锚格、钳进视口。
// 纵向「锚格正下方优先 + 比较制上翻」（2026-09-22 三次修订定稿）：盖住下方/上方的行、合计、
// 表外内容（结算卡）都是接受的标准下拉语义，选完即回；**唯一不可覆盖物是锚格本身**（正在打字
// 的格恒完整可见）。五段判定：
// ① 下方放得下完整候选高 → 下方完整展开（combobox 自然方向，绝大多数场景）；
// ② 下方放不下完整、且上方显著更宽（≥ 最低可视高 且 ≥ 下方 + FLIP_BIAS_ROWS 行高——上方
//    至少多看得见 2 条才值得让眼睛反向）→ 上翻，层底贴锚格顶留缝；下方挤成两三行的缝、上方
//    完整 6 条是本分支要救的场景（绝对阈值版只防"下方没法用"，不防"下方很挤上方很宽"）；
// ③ 下方 ≥ 最低可视高 → 下方钳高 + 层内滚动（两侧接近时保住自然方向）；
// ④ 下方连最低可视高都放不下、上方可以 → 上翻；
// ⑤ 两侧都极矮 → 整层放空间大的一侧，绝不骑在锚格上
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
  const availBelow = vh - GAP - tdR.bottom;
  const availAbove = tdR.top - GAP;
  let top: number;
  let maxHeight: number;
  if (availBelow >= estHeight) {
    top = tdR.bottom;
    maxHeight = estHeight;
  } else if (availAbove >= minUsableH && availAbove >= availBelow + FLIP_BIAS_ROWS * rowH) {
    // 比较制上翻：纯"完整放不下就翻"太激进（下方 5 行/上方 6 行也翻），纯比例在小数值区
    // 误翻（下 50/上 80 翻过去也只 1 行）——量化偏置两头都稳
    maxHeight = Math.min(estHeight, availAbove);
    top = tdR.top - maxHeight - GAP;
  } else if (availBelow >= minUsableH) {
    top = tdR.bottom;
    maxHeight = Math.min(estHeight, availBelow);
  } else if (availAbove >= minUsableH) {
    maxHeight = Math.min(estHeight, availAbove);
    top = tdR.top - maxHeight - GAP;
  } else {
    if (availBelow >= availAbove) {
      top = tdR.bottom;
      maxHeight = Math.max(0, Math.min(estHeight, availBelow));
    } else {
      maxHeight = Math.max(0, Math.min(estHeight, availAbove));
      top = Math.max(0, tdR.top - maxHeight - GAP);
    }
  }
  return {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    width: `${width}px`,
    maxHeight: `${Math.round(maxHeight)}px`,
  };
}
