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
const SG_HINT_H = 68;
const SG_PADDING_Y = 8;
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
// 会让上翻/钳高按虚高定位、层底距锚格留出假空隙）+ N 行 + 余量，钳到形态上限；
// loading/空态预留提示层高度。宁高估不裁剪
function estimateHeight(stacked: boolean, itemCount: number, hasColumns: boolean): number {
  const head = hasColumns ? SG_TH_H : 0;
  return Math.min(
    stacked ? SG_STACKED_MAX_H : SG_MAX_H,
    itemCount
      ? head + itemCount * (stacked ? SG_STACKED_ROW_H : SG_ROW_H) + SG_PADDING_Y
      : SG_HINT_H,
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
  const availBelow = vh - GAP - tdR.bottom;
  const availAbove = tdR.top - GAP;
  if (availBelow >= estHeight) {
    return { top: tdR.bottom, maxHeight: estHeight };
  }
  // 比较制上翻：纯"完整放不下就翻"太激进，纯比例在小数值区误翻——量化偏置两头都稳
  if (availAbove >= minUsableH && availAbove >= availBelow + FLIP_BIAS_ROWS * rowH) {
    const maxHeight = Math.min(estHeight, availAbove);
    return { top: tdR.top - maxHeight - GAP, maxHeight };
  }
  if (availBelow >= minUsableH) {
    return { top: tdR.bottom, maxHeight: Math.min(estHeight, availBelow) };
  }
  if (availAbove >= minUsableH) {
    const maxHeight = Math.min(estHeight, availAbove);
    return { top: tdR.top - maxHeight - GAP, maxHeight };
  }
  // 两侧都摆不下最低可视（极矮视口）：整层放空间大的一侧，宁可层矮内部滚动也不骑上锚格
  if (availBelow >= availAbove) {
    return { top: tdR.bottom, maxHeight: Math.max(0, Math.min(estHeight, availBelow)) };
  }
  const maxHeight = Math.max(0, Math.min(estHeight, availAbove));
  return { top: Math.max(0, tdR.top - maxHeight - GAP), maxHeight };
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
