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
  primaryHover: palette.blue[700],
  primaryPressed: palette.blue[800],
  // 错误/危险链（red-600 系），删行等危险操作取此色
  error: palette.red[600],
  errorHover: palette.red[700],
  errorPressed: palette.red[800],
  // 状态色与 naive NTag 同源（naive-theme.ts 显式覆盖），在此单源化后不再拷贝散写
  success: palette.green[600],
  warning: palette.amber[500],

  // ---- 密度组 ----
  // 控件高度三档：28 / 32 / 36（2026-12-11 刻度重立）。桌面数据系统默认控件高带
  // 32-34；small 28 保密度层级，medium 32 对齐行业默认，large 36 仅强调型独立场景。
  controlHeightMedium: '32px',
  controlHeightSmall: '28px',
  controlHeightLarge: '36px',
  // 表格密度：标准 44 / 紧凑 36 / 宽松 52；格距 12 / 8 / 16；表头 36；表行行高 20
  tableRowHeight: '44px',
  tableRowHeightCompact: '36px',
  tableRowHeightRelaxed: '52px',
  tableCellPadX: '12px',
  tableCellPadXCompact: '8px',
  tableCellPadXRelaxed: '16px',
  tableHeaderHeight: '36px',
  tableLineHeight: '20px',
} as const;
