// ============================================================================
// L1 种子：设计意图的起点（改这里 = 改品牌/改密度）。语义层（semantic.ts）的
// 可派生项只经 derive.ts 公式从这里派生，禁止手选色阶绕过种子；其余刻度
// （圆角/阴影/字号）是封闭清单，直接定义在 semantic.ts。
// 密度是本系统（进销存 ERP）的一等公民：控件三档与表格行高都在种子层，
// naive 的 heightMedium/Small 与 --tbl-row-h 全部从这里取值——任何"紧凑档"
// 新值必须先入本文件，禁止散落到组件。
// ============================================================================

import { palette } from './palette.ts';

export const seed = {
  // 品牌主色链（blue-600 系 accent，2026-10-04 用户评审定稿）：accent 只负责
  // "可点/选中"辨识，中性骨架扛观感主力
  primary: palette.blue[600],
  primaryHover: palette.blue[500],
  primaryPressed: palette.blue[700],
  // 错误/危险链（red-600 系），删行等危险操作取此色
  error: palette.red[600],
  errorHover: palette.red[500],
  errorPressed: palette.red[700],
  // 状态色沿用 naive 默认（NTag type 同源），在此单源化后不再拷贝散写
  success: palette.green[500],
  warning: palette.amber[500],

  // ---- 密度组 ----
  // 控件高度三档：默认档 36 = 表单主力触控刻度，整站语言锚点；small 档 28 =
  // naive 原生 small（2026-10-05 用户走查"组件都变大了"定稿——与默认档保持
  // 8px 差才有密度层次，工具栏/筛选区靠它还密度）；large 40
  controlHeightMedium: '36px',
  controlHeightSmall: '28px',
  controlHeightLarge: '40px',
  // 表格密度：行高 34 / 横向格距 8（2026-10-05 刻度走廊定稿）
  tableRowHeight: '34px',
  tableCellPadX: '8px',
} as const;
