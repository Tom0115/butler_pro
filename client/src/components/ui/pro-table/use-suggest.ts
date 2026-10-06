import { computed, nextTick, onBeforeUnmount, ref, shallowRef, toRaw, watch, type Ref } from 'vue';
import { MAX_MONEY_2 } from '@butler/money-core';
import { normalizeMoneyBlurValue } from '@/utils/money-input';
import type { ActiveCell } from './use-active-cell';
import { computeSuggestStyle, type SuggestStyle } from './suggest-geometry';
import type { ProColumn, ProRow, ProSuggest } from './types';

// 渲染上限保险丝：候选场景本质是搜索过滤，截断 + 提示继续打字优于渲染千行——虚拟化对
// "fixed 浮层 + sticky 表头 + 34/52 混排行高"的复杂度不成比例，行业候选下拉（GitHub/Google）
// 同样截断不虚拟化
const SG_MAX_ITEMS = 100;
// 列定义 suggest 的缺省行为（ProSuggest.debounce / minLength 未声明时）
const DEFAULT_DEBOUNCE_MS = 200;
const DEFAULT_MIN_LENGTH = 1;

// 一次待发/在途的搜索请求（非响应式过程态）：候选配置 + 关键词 + 发起格身份（竞态比对的基准）
interface SuggestRequest<Row extends ProRow> {
  cfg: ProSuggest;
  keyword: string;
  row: Row;
  rowIndex: number;
  key: string;
}

// 候选下拉状态机（entry 形态，业务无关：表格管下拉/键盘/防抖/竞态，消费方管搜什么/怎么画/填什么）：
// - 输入防抖搜索：关键词直接读 input 值；输入法组合中不搜，Vue 在 compositionend 后会补发一次 input 事件
// - 竞态：回车时防抖未到 → 立即搜并"到达即选首条"；请求在途 → 到达即选首条（无匹配则转按方向
//   的普通跳格，不卡流程）；旧请求按序号丢弃；焦点已离开发起格的响应丢弃
// - 选中候选：消费方写行（onPick）→ 焦点落 pickJumpTo 指定格（未配置/配错 key 回落下一可编辑格）
// - 出现时机：打字触发（防抖）为主；鼠标点击非空 suggest 格 = 立即搜索重开（见 onCellClick），
//   键盘落格（跳格/↑↓）不弹——移动手势 ≠ 查看意图
// - 定位：body 下的 fixed 层（ProSuggestLayer Teleport 出表格），坐标即视口坐标——不受 wrap 的
//   overflow 裁剪与高度钳制；纵向锚格正下方优先、锚格永不被盖（几何见 suggest-geometry.ts），
//   视口滚动即关闭候选（见 onViewportScroll）
export function useSuggest<Row extends ProRow>(options: {
  columns: () => ProColumn[];
  activeCell: Ref<ActiveCell<Row> | null>;
  // 激活格输入框：fixed 定位以它所在 td 为锚（视口坐标的唯一来源）
  activeInputEl: Ref<HTMLInputElement | null>;
  navColumnsOf: (row: Row) => ProColumn[];
  setActive: (row: number, key: string) => void;
  moveNext: (rowIndex: number, key: string) => void;
  // Shift+Tab 反向选中后的落点（与 moveNext 同款签名：行首格 → 上一行链尾）
  movePrev: (rowIndex: number, key: string) => void;
}) {
  // ---------------- UI 态（驱动下拉渲染）与过程态（不进响应式） ----------------

  const sgOpen = ref(false);
  const sgLoading = ref(false);
  const sgItems = shallowRef<unknown[]>([]);
  const sgHighlight = ref(0);
  // 当前展示候选对应的关键词（结果到达时随 items 一起更新，命中高亮据此分词；在途请求不提前
  // 改，避免旧列表闪新高亮）
  const sgKeyword = ref('');
  const sgStyle = ref<SuggestStyle>({});
  // 结果是否超过渲染上限被截断（ProSuggestLayer 尾部提示行的显示依据）
  const sgTruncated = ref(false);

  // 防抖定时器、待发请求、请求序号（旧响应丢弃）；"回车时结果未到 → 到达即选首条"的
  // 方向标记（'back' = Shift+Tab 反向选中、'forward' = Enter/Tab）
  let sgTimer = 0;
  let sgReq: SuggestRequest<Row> | null = null;
  let sgSeq = 0;
  let sgPickOnArrive: 'forward' | 'back' | null = null;

  // 当前激活列的候选配置
  const activeSuggest = computed<ProSuggest | null>(() => {
    const a = options.activeCell.value;
    if (!a) return null;
    return options.columns().find((c) => c.key === a.key)?.suggest ?? null;
  });

  // ---------------- 锚点与几何 ----------------

  // 当前锚定格（激活输入框所在 td）：定位与滚动结算共用的锚点来源
  function anchorTd(): HTMLTableCellElement | null {
    return options.activeInputEl.value?.closest('td') ?? null;
  }

  // 层是 body 下的 fixed 元素：锚 td 的 rect 即视口坐标，直接可用。槽位与宽高的几何计算见
  // suggest-geometry.ts（纯函数）
  function updateSuggestPos() {
    const td = anchorTd();
    const cfg = activeSuggest.value;
    if (!td || !cfg) return;
    sgStyle.value = computeSuggestStyle(td, cfg, sgItems.value.length);
  }

  // 逐帧跟随锚格（2026-10-05 开单页税率弹窗偏移的统一解）：fixed 层不在任何滚动/布局流里，
  // 锚格的位移来源很多且互不相同——激活结算帧内的 focus 揭示滚动、布局位移（插行/缩放）、
  // n-scrollbar 一族 transform 滚动（不派发 scroll 事件，关层监听天然收不到）。逐触发点补
  // 定位永远追不全，统一解 = 层开着就每帧比对锚格 rect，变了就重定位（值相同不写，静止零
  // 开销）；原生滚动事件仍然关层（用户注意力信号，见 onViewportScroll），跟随只兜无事件的位移
  let followRaf = 0;
  function startFollow() {
    cancelAnimationFrame(followRaf);
    const tick = () => {
      followRaf = 0;
      if (!sgOpen.value) return;
      const td = anchorTd();
      const cfg = activeSuggest.value;
      if (td && cfg) {
        const next = computeSuggestStyle(td, cfg, sgItems.value.length);
        const cur = sgStyle.value;
        if (Object.keys(next).some((k) => next[k] !== cur[k])) sgStyle.value = next;
      }
      followRaf = requestAnimationFrame(tick);
    };
    followRaf = requestAnimationFrame(tick);
  }
  function stopFollow() {
    cancelAnimationFrame(followRaf);
    followRaf = 0;
  }

  // ---------------- 搜索流 ----------------

  // 输入即防抖搜索。关键词直接读 input 值（不依赖写值监听顺序）；输入法组合中不搜，Vue 在
  // compositionend 后会补发一次 input 事件，此时再搜
  function onCellInput(e: Event, row: Row, rowIndex: number, col: ProColumn) {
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

  // 非打字入口（落格即弹 openOnActivate / 点击即候选）共用的"有值"判定：值非空且非
  // 基线——emptyDefault 基线视同空，与显示门控（空行基线留白）、Ctrl+D 空行判定
  //（值=基线视同空）同一原则的第三处对齐（2026-10-05 单价格实测链路：blur 落基线 0
  // 骗过有值判定弹出"无价格参考"空面板）。基线比较必须对齐归一形态——commitActive
  // 落基线走金额归一管线（'0' 落库为 '0.00'），裸比声明原值会被归一形态骗过。基线态
  // 也该弹的列（税率：法定档速选在基线态同样有用）显式声明 activateOnBaseline，例外
  // 语义归列配置单一来源；打字入口不走本判定（输入的是真实文本）
  function hasActivatableValue(col: ProColumn, cfg: ProSuggest, row: Row): string | null {
    const keyword = String(row[col.key] ?? '').trim();
    if (keyword.length < (cfg.minLength ?? DEFAULT_MIN_LENGTH)) return null;
    if (!cfg.activateOnBaseline && col.emptyDefault != null) {
      const raw = String(col.emptyDefault).trim();
      const norm = normalizeMoneyBlurValue(raw, {
        precision: 2,
        min: col.min != null ? String(col.min) : `-${MAX_MONEY_2}`,
        max: col.max != null ? String(col.max) : MAX_MONEY_2,
        minimalDecimal: col.minimalDecimal === true,
      });
      if (keyword === raw || (norm != null && keyword === norm)) return null;
    }
    return keyword;
  }

  // 点击即候选：鼠标点击 suggest 格（新激活或已激活但列表已关——滚动/Esc 关闭后回来、换商品
  // 重搜入口点入）且格内文本 ≥ minLength 时立即搜索展开，不走防抖（明确的点击手势等同回车的
  // "立即搜"）。修的缺口：列表关闭后想再看必须重打一个字。
  // 边界：列表开着时点击格内是编辑手势（定位光标），不重搜不切换——关闭走 Esc/失焦；
  // 空格不弹（打字触发为主）；键盘落格不调本入口（跳格/↑↓ 是移动，跨行浏览不该每格弹一次）
  function onCellClick(row: Row, ri: number, col: ProColumn) {
    const cfg = col.suggest;
    if (!cfg) return;
    // 换格点击时 activate 触发的 activeCell watch（关旧层）要到微任务才执行，等一拍再判定：
    // 否则旧层尚开（sgOpen=true）会误判"列表开着"跳过，或旧层的 closeSuggest 用 sgSeq++
    // 误杀本次在途搜索（竞态序号在 close 时自增）
    void nextTick(() => {
      if (sgOpen.value) return;
      const keyword = hasActivatableValue(col, cfg, row);
      if (keyword == null) return;
      clearSuggestTimer();
      sgReq = { cfg, keyword, row, rowIndex: ri, key: col.key };
      void runSearch();
    });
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
    // noInitialHighlight（参考面板）：无预选——层开时 Enter 是跳过、↓ 才开始导航；
    // 搜索格默认高亮首项（回车选首条是核心流）
    sgHighlight.value = req.cfg.noInitialHighlight ? -1 : 0;
    sgKeyword.value = req.keyword;
    // 高度按候选数估算、并据此决定是否上翻：结果到达后必须重算一次（打开时还是"搜索中"的一行高）
    updateSuggestPos();
    if (sgPickOnArrive) {
      const reverse = sgPickOnArrive === 'back';
      sgPickOnArrive = null;
      if (items.length && !req.cfg.noInitialHighlight) {
        pickSuggest(0, reverse);
      } else {
        // 到达即无匹配或无预选：按键意图转成按原方向的普通跳格——"无匹配不卡流程"在时序上
        // 也成立，否则这一键被在途分支消费后落空（用户视角：按了回车没反应，得再按一次）
        closeSuggest();
        if (reverse) options.movePrev(a.row, a.key);
        else options.moveNext(a.row, a.key);
      }
    }
  }

  // ---------------- 键盘接管 ----------------

  // 候选流是否占用键盘（事件期同步读取，勿做成 computed——sgTimer 是闭包内普通定时器 id、
  // 非响应式依赖）：列表开着、或有搜索在途（防抖未发/请求未回）——期间方向键不参与跨格/跨行
  // 导航，用户此刻在编辑搜索词（打完字 200ms 内按 ← 挪光标不应被解释成跳格）
  function isSuggestBusy(): boolean {
    return sgOpen.value || sgLoading.value || sgTimer > 0;
  }

  // ←→ 是否让给原生光标（用户在编辑搜索词）：搜索流的占用才让。openOnActivate 的层
  // 是常驻信息面板（非搜索会话），←→ 维持跳格语义——后续的全选/边界判定自然接管
  //（刚落格全选 → 跳格；打字后光标居中 → 原生），否则落格即弹的列层常开、←→ 永远
  // 编辑光标，跳格失效。↑↓ 不在此列：层开着永远换高亮——那是选用路径
  function isSuggestEditing(): boolean {
    return isSuggestBusy() && activeSuggest.value?.openOnActivate !== true;
  }

  // 候选列表的键盘接管：返回 true 表示事件已处理（跳格逻辑不再执行）
  function onSuggestKeydown(e: KeyboardEvent): boolean {
    if (isSuggestBusy() && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const n = sgItems.value.length;
      if (n) {
        // 无预选（-1）时 ↓ 从首项起、↑ 从末项起（循环导航的自然延伸）；有高亮则循环移动
        const cur = sgHighlight.value;
        sgHighlight.value =
          cur < 0
            ? e.key === 'ArrowDown'
              ? 0
              : n - 1
            : (cur + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      }
      return true;
    }
    if (e.key !== 'Enter' && e.key !== 'Tab') return false;
    // Shift+Tab：修饰键只反转方向、不改变接受语义——同为"选中高亮项"，选中后反向跳
    //（拒绝走 Esc，不让修饰键兼职）。Enter 无反向形态，Shift+Enter 仍前进
    const reverse = e.shiftKey && e.key === 'Tab';
    // 结果未就绪（防抖未到 / 请求在途）→ 到达即选首条：快速输入后立刻回车不丢选择。
    // 防抖未到时顺带立即发起搜索；在途的旧请求由 runSearch 的序号比对自然丢弃；方向随键
    // 记下，到达无匹配或无预选则转按方向的普通跳格（见 runSearch），不卡流程
    if (sgTimer || sgLoading.value) {
      e.preventDefault();
      sgPickOnArrive = reverse ? 'back' : 'forward';
      if (sgTimer) {
        clearSuggestTimer();
        void runSearch();
      }
      return true;
    }
    // 有高亮项才选中；无预选（-1）时 Enter/Tab = 跳过——关层交回普通跳格，不采用任何候选
    if (sgOpen.value && sgItems.value.length && sgHighlight.value >= 0) {
      e.preventDefault();
      pickSuggest(sgHighlight.value, reverse);
      return true;
    }
    // 无匹配：关列表，交回普通跳格
    if (sgOpen.value) closeSuggest();
    return false;
  }

  // ---------------- 选中候选 ----------------

  // 选中候选：消费方写行 → 焦点落 pickJumpTo 指定格（setActive 自带聚焦+全选，打字即录）；
  // 未配置、配错 key、或指向静态列时回落"下一可编辑格"，误配置优雅降级不卡焦点。
  // reverse = Shift+Tab 反向选中：跳上一可编辑格（行首 → 上一行链尾，movePrev 语义）
  function pickSuggest(i: number, reverse = false) {
    const a = options.activeCell.value;
    const cfg = activeSuggest.value;
    const item = sgItems.value[i];
    if (!a || !cfg || item === undefined) return;
    // 选中即接受：旧激活格（搜索入口）不再回填快照，onPick 的新值生效
    a.restoreValue = undefined;
    closeSuggest();
    if (reverse) {
      // Shift+Tab 选中：反向落点必须在 onPick 之前算——onPick 绑定行后搜索入口格会被链排除，
      // movePrev 的 idx=-1「回落行尾」容错会把反向跳误落成跳到本行表尾；pickJumpTo 是"选完
      // 继续往前录"的前进流提示，用户显式反向时方向意图优先于配置落点（rowObj 已捕获，
      // onPick 后写不受 setActive 影响）
      options.movePrev(a.row, a.key);
      cfg.onPick(item, a.rowObj, a.row);
      return;
    }
    cfg.onPick(item, a.rowObj, a.row);
    const jump = cfg.pickJumpTo;
    if (jump && jump !== a.key && options.navColumnsOf(a.rowObj).some((c) => c.key === jump)) {
      options.setActive(a.row, jump);
      return;
    }
    options.moveNext(a.row, a.key);
  }

  // ---------------- 开关与滚动关闭 ----------------

  function openSuggest() {
    if (sgOpen.value) return;
    sgOpen.value = true;
    updateSuggestPos();
    startFollow();
    window.addEventListener('resize', updateSuggestPos);
    // capture：scroll 不冒泡，捕获阶段才能在 window 上收齐 wrap 滚/页面级宿主滚/任何容器滚
    window.addEventListener('scroll', onViewportScroll, { capture: true, passive: true });
  }

  function closeSuggest() {
    clearSuggestTimer();
    sgReq = null;
    sgPickOnArrive = null;
    sgSeq++;
    sgLoading.value = false;
    stopFollow();
    if (!sgOpen.value) return;
    sgOpen.value = false;
    sgItems.value = [];
    sgHighlight.value = -1;
    sgTruncated.value = false;
    window.removeEventListener('resize', updateSuggestPos);
    window.removeEventListener('scroll', onViewportScroll, true);
  }

  // 视口滚动即关闭：fixed 层不在任何滚动内容里，滚动时锚点动、层不动——不处理就是浮在错位
  // 内容上追赶（合成线程先滚、JS 事件后追滞后一两帧，实测否决过 body+fixed 就是这个原因）；
  // 而「隐藏后定时复现」会在用户停手后把他刚要去看的内容重新盖住。滚动是"注意力离开搜索
  // 任务"的强信号：关闭即清全部状态（在途响应按竞态序号丢弃），恢复成本低——候选是输入
  // 文本的纯函数，打任意字符防抖后即重开。层内滚动（↑↓ 高亮的 scrollIntoView 滚的是层自己
  // 的 overflow 容器）必须排除，否则每次方向键层都关掉。closeSuggest 会移除本监听——事件
  // 分发前监听列表已快照，分发中自移除是安全的（只影响后续事件）
  function onViewportScroll(e: Event) {
    const t = e.target;
    if (t instanceof Element && t.closest('.pt-suggest')) return;
    closeSuggest();
  }

  // ---------------- 生命周期 ----------------

  // 激活格切换：关掉上一格的候选列表（聚焦由 useActiveCell 自行 watch activeCell）。
  // openOnActivate 的列（决策格，如开单单价格）在新格有值时落格即弹——落到它就是要用，
  // 参考价不请自来；搜索格不开此项，跳格路过不弹幕（移动 ≠ 查看）。有值判定走
  // hasActivatableValue（基线视同空）。同步 runSearch 会先 openSuggest，点击路径
  // onCellClick 的 nextTick 判定"已开即跳过"——鼠标点击的单次展开由本分支兜住，
  // 双信号不双发；空值/未配置仍维持"移动不弹"
  watch(options.activeCell, (a) => {
    closeSuggest();
    if (!a) return;
    const col = options.columns().find((c) => c.key === a.key);
    const cfg = col?.suggest;
    if (!cfg?.openOnActivate) return;
    const keyword = hasActivatableValue(col!, cfg, a.rowObj);
    if (keyword == null) return;
    sgReq = { cfg, keyword, row: a.rowObj, rowIndex: a.row, key: col!.key };
    void runSearch();
  });

  onBeforeUnmount(() => {
    stopFollow();
    closeSuggest();
  });

  return {
    sgOpen,
    sgLoading,
    sgItems,
    sgHighlight,
    sgKeyword,
    sgTruncated,
    sgStyle,
    activeSuggest,
    onCellInput,
    onCellClick,
    onSuggestKeydown,
    isSuggestBusy,
    isSuggestEditing,
    pickSuggest,
    closeSuggest,
  };
}
