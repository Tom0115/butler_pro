// ============================================================================
// 设计 token 唯一物理源（2026-10-04 样式架构统一）
// 消费端：naive-theme.ts（themeOverrides——naive 对颜色做 JS 运算，需具体 hex）
// 与 css-vars.ts（:root --bp-*/--tbl-* 注入，Tailwind 经 index.css @theme inline 引用）。
// 改任何颜色/刻度只改本文件，三端联动；旧"App.vue ↔ index.css 两处同步"契约退役。
// 暗色模式预留：届时增加暗色值集 + naive darkTheme 即可，本架构无需再动。
// ============================================================================

// 原始色板：值 = Tailwind CSS v4 默认色板（zinc 中性骨架 + blue/red accent）。
// 语义层只从这里取值；换色板 = 整阶替换此处，禁止散写 hex 到语义层以外
export const palette = {
  zinc: {
    50: '#fafafa',
    100: '#f4f4f5',
    200: '#e4e4e7',
    300: '#d4d4d8',
    400: '#a1a1aa',
    500: '#71717a',
    600: '#52525b',
    700: '#3f3f46',
    800: '#27272a',
    900: '#18181b',
    950: '#09090b',
  },
  blue: {
    50: '#eff6ff',
    500: '#3b82f6',
    600: '#2563eb',
    700: '#1d4ed8',
  },
  red: {
    500: '#ef4444',
    600: '#dc2626',
    700: '#b91c1c',
  },
  // 状态色沿用 naive 默认（NTag type 同源），在此单源化后不再拷贝散写
  green: { 500: '#18a058' },
  amber: { 500: '#f0a020' },
} as const;

// 语义层：--bp-* 的值源（CSS 消费）兼 naive themeOverrides 的取值处
export const semantic = {
  // 交互主色链（blue-600 系 accent，2026-10-04 用户评审定稿）：accent 负责"可点/选中"
  // 辨识，中性骨架扛观感主力；-bg 为其浅阶底，选中/激活行等大面积填充用，
  // 亮度单调（白 < 悬停 zinc-50 < 激活带色相）且色相分离。取值从色阶浅档改为
  // 主色 10% 混白（2026-10-05 用户指认 blue-50 色相偏青）：Tailwind 色阶跨档有色相
  // 漂移（50 档 214° ≠ 600 档 221°），派生混色色相严格随主色，与导航系 bg-primary/10
  // 同源——全站"主色浅底"归一（表格激活/选中行/高亮经 --bp-primary-bg 全联动）
  primary: palette.blue[600],
  primaryHover: palette.blue[500],
  primaryPressed: palette.blue[700],
  primarySuppl: palette.blue[500],
  primaryBg: `color-mix(in srgb, ${palette.blue[600]} 10%, #fff)`,
  // 错误/危险链（red-600 系），删行等危险操作取此色
  error: palette.red[600],
  errorHover: palette.red[500],
  errorPressed: palette.red[700],
  // 文本红比描边红深一档：红字会落在激活行主色浅底上（#dc2626 约 4.4:1 差一丝到文本
  // AA 4.5），描边走图形通道 3:1 可用原值；同色相仅加深，仍读作同一"红=异常"
  errorText: palette.red[700],
  success: palette.green[500],
  warning: palette.amber[500],
  // 中性面：bg = 应用画布（AppLayout 工作区底），surface = 卡片/面板/表格面，
  // surfaceMuted = 表头底/行悬停/侧栏底，surfaceShade = 比 muted 深一档的悬停底（可排序表头悬停）
  bg: palette.zinc[100],
  surface: '#ffffff',
  surfaceMuted: palette.zinc[50],
  surfaceShade: palette.zinc[100],
  // 分隔线两档：line = 结构分隔（表格外框/卡片边/卡片下缘），lineWeak = 内部细线
  // （数据行格线/分区间 hairline，2026-10-04 灰阶归一收编 #f0f0f0/#e8e8e8/#ededf0 全族）
  line: palette.zinc[200],
  lineWeak: palette.zinc[100],
  // 文字五档（zinc 阶）：strong 标题 → body 正文 → muted 次级说明 → weak 弱文本/meta
  // → faint 占位/禁用/帮助。表格正文取 body，前导列/标签取 muted，"—"空值取 weak
  textStrong: palette.zinc[950],
  textBody: palette.zinc[900],
  textMuted: palette.zinc[600],
  textWeak: palette.zinc[500],
  textFaint: palette.zinc[400],
  // 反白文字：深色/彩色底上的文字（行操作圆钮图标等）
  textInvert: '#ffffff',
} as const;

// 停用态标签配色（NTag props 用，需具体色值）：弱化表达"不可用"，文字深于占位灰以免像空值。
// 三处消费：CatalogPage / Customer / product-columns（口径统一于此，不再各写一套）
export const tagDisabled = {
  color: palette.zinc[100],
  textColor: palette.zinc[500],
  borderColor: 'transparent',
} as const;

// 圆角刻度（公式来源 = shadcn v4 globals.css 实抓：--radius 基准 10px，
// 派生 sm = ×0.6 = 6、md = ×0.8 = 8、lg = ×1.0 = 10、xl = ×1.4 = 14）：
// sm 小件（页签关闭钮/树节点）→ md 控件默认（按钮/输入框/页签/菜单项，= naive borderRadius）
// → lg 卡片弹层（Dialog/Modal/Popover/悬浮卡）→ xl 大卡（Card/工作区主岛）。
// xs 是**固定值档**（不随公式缩放）：checkbox 等独立小控件——shadcn Checkbox 源码
// 即 rounded-[4px] 固定值（14-16px 小方框配 6px 会过圆，2026-10-05 用户走查）。
// innerXl = xl − 1px 边框的内径：白底页根/底栏/岛头嵌进 14px 圆角卡的直角盖角问题——
// 派生关系，禁止在别处手写别的值
export const radius = {
  xs: '4px',
  sm: '6px',
  md: '8px',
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

// 字号刻度（px，禁 rem 刻度）：12 辅注/徽标 → 13 密集次级（表格元信息/页签）→ 14 正文
// （数据网格共识：中文 13px 笔画发糊，靠字重分层不靠缩字号）→ 16 节标题 → 20 页内
// 标题 → 22 页标题（ListShell）→ 28 大数字（POS 合计）。换算成 --text-* 时
// sm=13 / base=14 / lg=16 / xl=20 / 2xl=22 / 3xl=28
export const fontSize = {
  xs: '12px',
  sm: '13px',
  base: '14px',
  lg: '16px',
  xl: '20px',
  xxl: '22px',
  xxxl: '28px',
} as const;

// 表格族刻度（--tbl-* 的值源）：ProTable（--pt-* 别名）/ EntryTable（--et-* 别名）/
// .doc-table 三物种共饮；颜色类 token（线/表头底/悬停）不在重复此处，直接引 semantic
export const table = {
  rowHeight: '34px',
  cellPadX: '8px',
} as const;

// 正文字体栈：Inter Variable（拉丁/数字，@fontsource-variable 打包注入）+ 中文回退系统栈；
// preflight 的 --font-sans 与 naive common.fontFamily 都取此值
export const fontFamily =
  "'Inter Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif";
