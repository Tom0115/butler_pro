import type { ProSuggest } from './types';

// 候选下拉的几何单源：尺寸常量、高度估算与 fixed 视口坐标定位——纯计算、无 Vue/DOM 状态依赖，
// 输入只取锚格 rect 与视口尺寸。视图（ProSuggestLayer）与状态机（use-suggest）都只依赖
// 几何层，行高/上限改一处全联动

// 下拉行高估算与排版参数：单行候选 34；两行主列（列声明 secondary）52；表头 34（SG_TH_H
// 单源）；loading/空态预留 68（= 表头 34 + 行 34，spinner + 引导文案垂直居中，结果到达的
// 高度跳动从 68→结果高）；上下 padding 8。行高导出供 ProSuggestLayer 内联绑定为 CSS 变量
// --pt-sg-row-h / --pt-sg-stack-h / --pt-sg-th-h
export const SG_ROW_H = 34;
export const SG_STACKED_ROW_H = 52;
export const SG_TH_H = 34;
// 空态/加载态内容高（2026-10-05 弹层级规格化）：骨架加载态 = 表头 + 2 行（真表头 +
// 占位行，形状即语言），空态图标区同高——两态互切零跳动；比旧值 68（文字时代）更贴近
// 首屏结果高，加载→到达的跳动也更小。注意这是**内容高**：容器的纵向预算（简单列表
// padding 8 + 边框 2）在 estimateHeight 的 hint 分支同样要加——漏加曾令空态面板恒溢出
// 8px 现幽灵滚动条（2026-10-05 单价格"无价格参考"面板实测 110 > 102）。导出供
// ProSuggestLayer 绑定 --pt-sg-hint-h（.pt-suggest-hint 的 min-height）
export const SG_HINT_H = 102;
const SG_PADDING_Y = 8;
// 层自身上下边框（border-box 计入预算——漏算曾令可用内容恰小于需求 2px、简单列表恒现
// 幽灵滚动条，2026-10-05 修正）与滚动门槛安全余量（maxHeight 宁松 2px：内容放得下
// 绝不弹滚动条，真滚动只在视口钳高/截断的真溢出出现——定位仍用精确值贴锚格）
const SG_BORDER_Y = 2;
const SG_SCROLL_SLACK = 2;
// 下拉最大高度：两形态均约 6 条可见，不至于刚展开就出滚动条
const SG_MAX_H = 250;
const SG_STACKED_MAX_H = 360;
const SUGGEST_MIN_WIDTH = 360;
// 比较制上翻的偏置行数：上方比下方多看得见 2 条候选才值得翻（派生偏置 = 本常量 × 行高）
export const FLIP_BIAS_ROWS = 2;
// 层缘与锚定格/视口底的视觉间隙
const GAP = 4;

// 候选层 DOM id（ARIA combobox 联动：输入框 aria-owns / aria-activedescendant 引用它，
// 单例——同一时刻至多一层）
export const SUGGEST_LAYER_ID = 'pt-suggest-layer';

// 定位样式（fixed 视口坐标，直接喂给 :style；由 computeSuggestStyle 构造）
export type SuggestStyle = Record<string, string>;

// 候选层高度估算：表头（仅多列表格形态有——简单列表无 thead，2026-10-05 修正：恒加 34
// 会让上翻/钳高按虚高定位、层底距锚格留出假空隙）+ N 行 + 纵向预算，钳到形态上限；
// loading/空态预留提示层高度。宁高估不裁剪。纵向预算按形态：表格形态 padding 实为 0、
// SG_PADDING_Y 即历史缓冲垫（已覆盖 2px 边框，再叠会把上翻贴合推出亚像素级假空隙）；
// 简单列表 padding 4+4 恰好 = SG_PADDING_Y，边框 2px 必须显式计（漏算曾令可用内容恰小
// 于需求 2px、恒现幽灵滚动条）——两层实测渲染高 180 = 170 + 8 + 2 分毫不差
function estimateHeight(stacked: boolean, itemCount: number, hasColumns: boolean): number {
  const head = hasColumns ? SG_TH_H : 0;
  const budgetY = hasColumns ? SG_PADDING_Y : SG_PADDING_Y + SG_BORDER_Y;
  return Math.min(
    stacked ? SG_STACKED_MAX_H : SG_MAX_H,
    (itemCount ? head + itemCount * (stacked ? SG_STACKED_ROW_H : SG_ROW_H) : SG_HINT_H) + budgetY,
  );
}

// 横向放置：宽 = max(单元格宽, 配置宽) 钳进视口；左缘对齐锚格、钳进视口
function suggestHorizontal(
  tdR: DOMRect,
  cfg: ProSuggest,
  vw: number,
): { left: number; width: number } {
  const width = Math.min(
    Math.max(tdR.width, cfg.width ?? SUGGEST_MIN_WIDTH),
    Math.max(vw - 2 * SG_PADDING_Y, SUGGEST_MIN_WIDTH),
  );
  const left = Math.max(SG_PADDING_Y, Math.min(tdR.left, vw - width - SG_PADDING_Y));
  return { left, width };
}

// 纵向「锚格正下方优先 + 比较制上翻」：盖住下方/上方的行、合计、表外内容（结算卡）都是
// 接受的标准下拉语义，选完即回；**唯一不可覆盖物是锚格本身**（正在打字的格恒完整可见）。
// 五段判定：
// ① 下方放得下完整候选高 → 下方完整展开（combobox 自然方向，绝大多数场景）；
// ② 下方放不下完整、且上方显著更宽（≥ 最低可视高 且 ≥ 下方 + FLIP_BIAS_ROWS 行高）→ 上翻；
// ③ 下方 ≥ 最低可视高 → 下方钳高 + 层内滚动（两侧接近时保住自然方向）；
// ④ 下方连最低可视高都放不下、上方可以 → 上翻；
// ⑤ 两侧都极矮 → 整层放空间大的一侧，绝不骑在锚格上
function suggestVertical(
  tdR: DOMRect,
  cfg: ProSuggest,
  itemCount: number,
  vh: number,
): { top: number; maxHeight: number } {
  const stacked = !!cfg.columns?.some((c) => c.secondary);
  const hasColumns = !!cfg.columns?.length;
  const estHeight = estimateHeight(stacked, itemCount, hasColumns);
  const rowH = stacked ? SG_STACKED_ROW_H : SG_ROW_H;
  const minUsableH = (hasColumns ? SG_TH_H : 0) + 2 * rowH + SG_PADDING_Y;
  // 滚动门槛余量只给"内容放得下"（maxHeight = est 未被视口钳）的分支——防 border-box
  // 取整级的亚像素差恒弹滚动条；被视口/空间钳高的分支是真溢出真滚动，加余量会让层
  // 多渲染 2px、上翻底缘下探吃掉 4px 视觉间隙的贴合容差（440 矮视口用例实测 2.125）
  const withSlack = (mh: number) => (mh >= estHeight ? mh + SG_SCROLL_SLACK : mh);
  const availBelow = vh - GAP - tdR.bottom;
  const availAbove = tdR.top - GAP;
  if (availBelow >= estHeight) {
    return { top: tdR.bottom, maxHeight: withSlack(estHeight) };
  }
  // 比较制上翻：纯"完整放不下就翻"太激进，纯比例在小数值区误翻——量化偏置两头都稳
  if (availAbove >= minUsableH && availAbove >= availBelow + FLIP_BIAS_ROWS * rowH) {
    const h = Math.min(estHeight, availAbove);
    return { top: tdR.top - h - GAP, maxHeight: withSlack(h) };
  }
  if (availBelow >= minUsableH) {
    const h = Math.min(estHeight, availBelow);
    return { top: tdR.bottom, maxHeight: withSlack(h) };
  }
  if (availAbove >= minUsableH) {
    const h = Math.min(estHeight, availAbove);
    return { top: tdR.top - h - GAP, maxHeight: withSlack(h) };
  }
  // 两侧都摆不下最低可视（极矮视口）：整层放空间大的一侧，宁可层矮内部滚动也不骑上锚格
  if (availBelow >= availAbove) {
    const h = Math.max(0, Math.min(estHeight, availBelow));
    return { top: tdR.bottom, maxHeight: h };
  }
  const h = Math.max(0, Math.min(estHeight, availAbove));
  return { top: Math.max(0, tdR.top - h - GAP), maxHeight: h };
}

// 候选下拉的定位样式（fixed 视口坐标，纯计算）：横向对齐锚格钳进视口 + 纵向五段判定。
// top/maxHeight 取整到 px（避免亚像素累积），width 保持原值（与单元格宽对齐时本就带小数）
export function computeSuggestStyle(
  td: HTMLElement,
  cfg: ProSuggest,
  itemCount: number,
): SuggestStyle {
  const tdR = td.getBoundingClientRect();
  const h = suggestHorizontal(tdR, cfg, window.innerWidth);
  const v = suggestVertical(tdR, cfg, itemCount, window.innerHeight);
  return {
    left: `${Math.round(h.left)}px`,
    top: `${Math.round(v.top)}px`,
    width: `${h.width}px`,
    maxHeight: `${Math.round(v.maxHeight)}px`,
  };
}
