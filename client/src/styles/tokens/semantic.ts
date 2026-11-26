// ============================================================================
// L2 语义层（--bp-* / --tbl-* 的值源）：面/线/字/交互/状态 + 圆角/阴影/字号 +
// 表格刻度 + tagDisabled 组件常量。可派生项一律经 derive.ts 公式产生；
// 消费端两个——naive-theme.ts（themeOverrides，naive 对颜色做 JS 运算需具体
// hex）与 scripts 生成器（构建期产出 styles/theme-vars.css）。
// 值域定稿史（走查结论）见各字段注释与 git log；档位是封闭清单，改档位 =
// 改本文件 + 全站走查，不再引用任何外部体系的公式。
// ============================================================================

import { withAlpha, withWhite } from './derive.ts';
import { palette } from './palette.ts';
import { seed } from './seed.ts';

export const semantic = {
  // 交互主色链：-bg 为浅阶底，选中/激活行等大面积填充用，亮度单调
  // （白 < 悬停 zinc-50 < 激活带色相）且色相分离；浅底 = 主色 10% 混白，
  // 与导航系 bg-primary/10 同源——全站"主色浅底"归一（表格激活/选中行/
  // 高亮经 --bp-primary-bg 全联动）
  primary: seed.primary,
  primaryHover: seed.primaryHover,
  primaryPressed: seed.primaryPressed,
  primarySuppl: seed.primaryHover,
  primaryBg: withWhite(seed.primary, 10),
  error: seed.error,
  errorHover: seed.errorHover,
  errorPressed: seed.errorPressed,
  // 文本红比描边红深一档：红字会落在激活行主色浅底上（#dc2626 约 4.4:1 差一丝到文本
  // AA 4.5），描边走图形通道 3:1 可用原值；同色相仅加深，仍读作同一"红=异常"
  errorText: palette.red[700],
  success: seed.success,
  warning: seed.warning,
  // 状态浅底族（2026-10-07 语义收口补全）：与 primaryBg 同公式（状态色 10% 混白），
  // 状态签浅底/状态面板底归一，不再各自手选色阶
  successBg: withWhite(seed.success, 10),
  warningBg: withWhite(seed.warning, 10),
  // 中性面：bgCanvas = 应用画布（AppLayout 工作区底），surface = 卡片/面板/表格面，
  // surfaceMuted = 表头底/行悬停/侧栏底，surfaceShade = 比 muted 深一档的悬停底
  // （可排序表头悬停），surfaceShadeStrong = 图标钮/小件悬停的强档罩灰（zinc-200 @70%），
  // surfaceDark = 暗面（登录品牌区；未来暗色模式的锚点之一）。
  // bgCanvas 与 surfaceShade 当前同值不同义——语义分位允许将来分道
  bgCanvas: palette.zinc[100],
  surface: '#ffffff',
  surfaceMuted: palette.zinc[50],
  surfaceShade: palette.zinc[100],
  surfaceShadeStrong: withAlpha(palette.zinc[200], 70),
  surfaceDark: palette.zinc[950],
  // 分隔线两档：line = 结构分隔（表格外框/卡片边/卡片下缘），lineWeak = 内部细线
  // （数据行格线/分区间 hairline，2026-10-04 灰阶归一收编 #f0f0f0/#e8e8e8/#ededf0 全族）
  line: palette.zinc[200],
  lineWeak: palette.zinc[100],
  // 文字六档（zinc 阶）：strong 标题 → body 正文 → sub 次级交互文字（菜单项/图标
  // 悬停加深目标）→ muted 次级说明（表单标签/前导列）→ weak 弱文本/meta → faint
  // 占位/禁用/帮助。表格正文取 body，前导列/标签取 muted，"—"空值取 weak
  textStrong: palette.zinc[950],
  textBody: palette.zinc[900],
  textSub: palette.zinc[700],
  textMuted: palette.zinc[600],
  textWeak: palette.zinc[500],
  textFaint: palette.zinc[400],
  // 反白文字：深色/彩色底上的文字（行操作圆钮图标等）
  textInvert: '#ffffff',
} as const;

// 停用态标签配色（NTag props 用，需具体色值）：弱化表达"不可用"，文字深于占位灰以免像空值。
// 消费：Customer / Stock / product-columns / Brand / Unit（口径统一于此，不再各写一套）
export const tagDisabled = {
  color: palette.zinc[100],
  textColor: palette.zinc[500],
  borderColor: 'transparent',
} as const;

// 圆角刻度：四档 + 派生（2026-10-07 品类定标）。桌面数据系统控件圆角带 2-6
// （antd 6 / Element 4 / TDesign 3 / Arco 2 / naive 原生 3）；本系统方角品味
// （Tag/Checkbox 走查定稿 4）→ 小方件 4 与控件 6 成阶，容器反向放柔制造层次：
// 弹层 10、岛 14——"控件方正、容器柔和"（antd 控件 6/卡片 8+ 同款配方）。
// xs 是固定值档（不随全局缩放）：checkbox/Tag 独立小方件、页签关闭钮、树节点、
// 小片 chip。
// innerXl = xl − 1px 边框的内径：白底页根/底栏/岛头嵌进 14px 圆角卡的直角盖角
// 问题——派生关系，禁止在别处手写别的值
export const radius = {
  xs: '4px',
  md: '6px',
  lg: '10px',
  xl: '14px',
  innerXl: '13px',
} as const;

// 阴影刻度：xs/sm/md 与 naive boxShadow1/2/3 同源（naive 弹层默认吃这三档），
// overlay = 侧栏二级菜单悬浮卡专用深投影
export const shadow = {
  xs: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
  sm: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  md: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
  overlay: '0 4px 16px rgba(0, 0, 0, 0.08)',
} as const;

// 字号刻度（px，禁 rem 刻度——CJK 密度体系显式 px）：12 辅注/徽标 → 13 密集次级
// （表格元信息/页签）→ 14 正文（数据网格共识：中文 13px 笔画发糊，靠字重分层
// 不靠缩字号）→ 16 节标题 → 20 页内标题 → 22 页标题（ListShell）→ 28 大数字
// （POS 合计）。换算成 --text-* 时 sm=13 / base=14 / lg=16 / xl=20 / 2xl=22 / 3xl=28
export const fontSize = {
  xs: '12px',
  sm: '13px',
  base: '14px',
  lg: '16px',
  xl: '20px',
  xxl: '22px',
  xxxl: '28px',
} as const;

// 表格族刻度（--tbl-* 的值源）：ProTable（--pt-* 别名）唯一消费（2026-10-07 doc-table
// 退役，唯一表格物种）；
// 密度种子在此归口（seed 控制密度全档）。颜色类 token 不在此重复，直接引 semantic
export const table = {
  rowHeight: seed.tableRowHeight,
  cellPadX: seed.tableCellPadX,
} as const;

// 正文字体栈：Inter Variable（拉丁/数字，@fontsource-variable 打包注入）+ 中文回退系统栈；
// preflight 的 --font-sans 与 naive common.fontFamily 都取此值
export const fontFamily =
  "'Inter Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif";
