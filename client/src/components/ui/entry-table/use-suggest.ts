import { computed, ref, shallowRef, toRaw, watch, onBeforeUnmount, type Ref } from 'vue';
import type { ActiveCell } from './use-active-cell';
import type { EntryColumn, EntryRow, EntrySuggest } from './types';

// 下拉行高估算（与 EntrySuggestLayer 样式一致，改样式须同步这里）：单行候选 32；两行主列（列声明
// secondary）48；表头 30 + 上下 padding 8；loading/空提示一行 34
const SG_ROW_H = 32;
const SG_STACKED_ROW_H = 48;
const SG_HEADER_H = 30;
const SG_HINT_H = 34;
const SG_PADDING_Y = 8;
// 下拉最大高度：单行形态约 7 条；两行形态行更高，放宽到约 6 条，不至于两行刚展开就出滚动条
const SG_MAX_H = 240;
const SG_STACKED_MAX_H = 330;
const SUGGEST_MIN_WIDTH = 360;
// 上翻判定的安全余量（估算高度之外还差这几像素就算放不下）——与 SG_PADDING_Y 语义不同：
// 那个是高度估算的 padding 分量，这个是翻页决策的容差
const FLIP_GAP = 8;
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
// - 定位：滚动容器内的绝对定位层，坐标 = 视口坐标 − 容器视口原点 + 滚动量；随内容原生滚动、被容器裁剪
export function useSuggest<Row extends EntryRow>(options: {
  columns: () => EntryColumn[];
  activeCell: Ref<ActiveCell<Row> | null>;
  // 激活格输入框：定位以它所在 td 为锚
  activeInputEl: Ref<HTMLInputElement | null>;
  // 滚动容器根（.entry-table-wrap）：定位坐标系——依赖其 position:relative 作包含块
  // （见 EntryTable.vue），漏了则滚动后整层错位 scrollTop（内容坐标按根坐标解释）
  wrapEl: Ref<HTMLElement | null>;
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

  // 防抖定时器、待发请求、请求序号（旧响应丢弃）、"回车时结果未到 → 到达即选首条"
  let sgTimer = 0;
  let sgReq: SuggestRequest<Row> | null = null;
  let sgSeq = 0;
  let sgPickOnArrive = false;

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
      // 搜索失败按无结果处理：接口错误的 toast 由 axios 拦截器统一弹（9.4 唯一弹点）
      items = [];
    }
    // 旧请求、列表已关闭、或焦点已不在发起搜索的那一格：丢弃
    if (seq !== sgSeq) return;
    const a = options.activeCell.value;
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

  // ---------------- 键盘接管 ----------------

  // 候选列表的键盘接管：返回 true 表示事件已处理（跳格逻辑不再执行）
  function onSuggestKeydown(e: KeyboardEvent): boolean {
    if (sgOpen.value && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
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
  // 宽高与上翻的几何计算见 computeSuggestStyle（纯函数）
  function updateSuggestPos() {
    const wrap = options.wrapEl.value;
    const td = options.activeInputEl.value?.closest('td');
    const cfg = activeSuggest.value;
    if (!wrap || !td || !cfg) return;
    sgStyle.value = computeSuggestStyle(wrap, td, cfg, sgItems.value.length);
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
    sgStyle,
    activeSuggest,
    onCellInput,
    onSuggestKeydown,
    pickSuggest,
    closeSuggest,
  };
}

// 候选下拉的定位样式（纯计算，与状态机解耦）：
// 宽 = max(单元格宽, 配置宽) 钳进容器可视宽（下限不低于配置宽，极窄容器宁可被裁剪也不缩成窄条）；
// 左缘夹在容器可视区内；高按候选数与行形态估算（钳最大高）；下方放得下在下方展开，放不下且上方
// 放得下才上翻，两侧都放不下则贴容器底内部滚动（见函数内三段式注释）
function computeSuggestStyle(
  wrap: HTMLElement,
  td: HTMLElement,
  cfg: EntrySuggest,
  itemCount: number,
): Record<string, string> {
  const tdR = td.getBoundingClientRect();
  const wrapR = wrap.getBoundingClientRect();
  const width = Math.min(
    Math.max(tdR.width, cfg.width ?? SUGGEST_MIN_WIDTH),
    Math.max(wrap.clientWidth - SG_PADDING_Y, SUGGEST_MIN_WIDTH),
  );
  const left = Math.max(
    wrap.scrollLeft,
    Math.min(tdR.left - wrapR.left + wrap.scrollLeft, wrap.scrollLeft + wrap.clientWidth - width - SG_PADDING_Y),
  );
  const spaceBelow = wrapR.bottom - Math.max(wrapR.top, tdR.bottom);
  const stacked = !!cfg.columns?.some((c) => c.secondary);
  const estHeight = Math.min(
    stacked ? SG_STACKED_MAX_H : SG_MAX_H,
    itemCount
      ? SG_HEADER_H + itemCount * (stacked ? SG_STACKED_ROW_H : SG_ROW_H) + SG_PADDING_Y
      : SG_HINT_H,
  );
  const spaceAbove = tdR.top - wrapR.top;
  // 上翻三段式（按绝对容量判定，不按"哪边相对宽"——两侧都不够时选上方会把层顶算成负的内容坐标，
  // 滚动容器永远滚不到那里、顶部被永久裁掉）：下方放得下 → 下方；仅上方放得下 → 上翻
  // （此时 top ≥ 0 恒成立）；都放不下 → 下方展开 + 贴底钳制（层底贴容器底、盖住激活格上方的
  // 部分行、内部出滚动条——下方是自然阅读方向，盖住的行松手即回，远好于裁顶不可见）
  const fitsBelow = spaceBelow >= estHeight + FLIP_GAP;
  const fitsAbove = spaceAbove >= estHeight + FLIP_GAP;
  const flip = !fitsBelow && fitsAbove;
  const anchorBottom = tdR.bottom - wrapR.top + wrap.scrollTop;
  const wrapBottomContent = wrap.scrollTop + wrap.clientHeight;
  const top = flip
    ? tdR.top - wrapR.top + wrap.scrollTop - estHeight - 4
    : Math.max(0, Math.min(anchorBottom, wrapBottomContent - estHeight - 4));
  return {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    width: `${width}px`,
    maxHeight: `${estHeight}px`,
  };
}
