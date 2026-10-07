# Tailwind CSS v4 与设计 token 约定

> 2026-10-04 样式架构统一定稿：TS 单源 token 三端消费。物理源只有一个文件——
> `client/src/styles/tokens.ts`，改任何颜色/刻度只改它。

## 架构：tokens.ts → 三消费端

```
styles/tokens.ts（唯一物理源：色板 palette + 语义层 semantic + 圆角/阴影/字号/表格刻度 + tagDisabled 常量）
  ├─→ styles/naive-theme.ts  → buildNaiveThemeOverrides()（具体 hex——naive 对颜色做 JS 运算，
  │                            不能传 var()；App.vue 与 api/toast.ts discrete API 共用）
  ├─→ styles/css-vars.ts     → installThemeVars()：main.ts 在 mount 前同步注入 :root
  │                            （--bp-* 语义层 + --tbl-* 表格族 + --font-sans + html body 字体规则）
  └─→ styles/index.css       → @theme inline 桥：工具类编译为 var(--bp-*) 引用而非内联值
```

- **改色/改刻度流程**：只改 `tokens.ts` → Vite 全页 reload 自动三端联动。禁止再改 naive-theme/index.css 里的值（那里没有值，只有引用）。
- 注入为**未分层**样式：压过 `@layer theme` 默认值；声明在 `:root` 沿 DOM 树继承——**teleport 到 body 的浮层同饮一源**（坑㉛ 的根治位，浮层组件不再需要自持镜像声明）。
- 暗色模式预留位：换肤 = 加一套暗色 token 值 + naive darkTheme，架构无需再动（2026-10-04 明确不做）。

## Token 速查（值见 tokens.ts，此处只列语义）

> 圆角公式（2026-10-05 对齐 shadcn v4 globals.css 源码，实抓）：基准 `--radius: 10px`，
> 派生 **sm = ×0.6 = 6 / md = ×0.8 = 8 / lg = ×1.0 = 10 / xl = ×1.4 = 14**（inner-xl = xl−1 边框内径）。
> 其他 shadcn 源码映射：控件高度 36/28/40（默认 36 = shadcn h-9；small 28 = naive 原生回退，2026-10-05 用户走查"组件变大"定稿——shadcn 32 令 small 失密度语义且与默认档层级只差 4px；large 40 同两家）→ naive heightMedium/Small；
> 控件圆角 8（rounded-md）→ naive borderRadius；Dialog 内距 24（p-6）+ 圆角 10（rounded-lg）；divider = zinc-200（Separator bg-border）；
> Table display 格距 12（2026-10-05 刻度走廊所需从 px-2 8px 上调，AG Grid 同值 16px 参照）/ 表头 500（font-medium）。有意差异保留：正文 14px（CJK 决策）、主色蓝、页签贴片式、**输入焦点环 naive 默认 2px@30%**（shadcn 3px@50% 观感偏重）、**Tag 圆角 xs 固定档 4px**（shadcn Badge rounded-full 药丸在全站状态签上过圆、6px 仍不协调，2026-10-05 用户两连走查定稿不跟随）。

| 族 | CSS 变量 | 工具类 |
|---|---|---|
| 交互主色链 | --bp-primary / -hover / -pressed / -bg | bg-primary、text-primary、bg-primary-bg、bg-primary/15（color-mix） |
| 错误/状态 | --bp-error(-hover/-pressed/-text)、--bp-success、--bp-warning | text-error、text-error-text、text-success、text-warning |
| 中性面 | --bp-bg、--bp-surface、--bp-surface-muted、--bp-surface-shade | bg-zinc 阶（模板直写 zinc 阶类） |
| 分隔线 | --bp-line（结构线）、--bp-line-weak（内部细线） | border-zinc-200 / border-zinc-100 |
| 文字六档 | --bp-text-strong/body/muted/weak/faint/invert | text-zinc-950/900/600/500/400 阶类 |
| 圆角 | --bp-radius-sm/md/lg/xl = 4/6/10/12 + inner-xl 11 | rounded-sm/md/lg/xl、rounded-inner-xl（工作区主卡内径专用） |
| 阴影 | --bp-shadow-xs/sm/md/overlay | shadow-xs（Tailwind 默认档） |
| 字号七档 | --bp-text-xs…3xl = 12/13/14/16/20/22/28 | text-xs/sm/base/lg/xl/2xl/3xl |
| 容器宽度 | --container-form-narrow/form/doc = 720/1040/1160 | max-w-form-narrow / max-w-form / max-w-doc |
| 表格族 | --tbl-*（border/border-weak/header-bg/row-h/cell-pad-x/row-hover/font-size） | 仅供 CSS 消费（ProTable --pt-* / EntryTable --et-* / .doc-table 共饮） |

## 使用规则

- **间距一律显式 px 任意值**：`p-[16px]`/`gap-[8px]`，禁 `p-4` 等 rem 刻度类（0 值定位类如 `top-0` 除外）；节奏限 4/8/12/16/20/24/32，结构值例外（侧栏 100、头 64、页签 40/30 等）。
- **颜色禁散写**：模板中性色用 zinc 阶类；语义色用 primary/error/success/warning 类或 `var(--bp-*)`；hex 字面量唯一合法位置是 `styles/tokens.ts`。`pnpm lint` 里的 `scripts/check-design-tokens.mjs` 守护此规则（白名单：styles/ 目录 + 打印体系）。
- **black 透明度阶（text-black/45 等）禁用**——统一 zinc 阶；反白文字用 `--bp-text-invert`。
- **字号只用七档命名类**，不写 `text-[15px]` 之类任意值（40px 登录 hero 例外）；节标题 text-lg、页标题 text-2xl、大数字 text-3xl。
- **canvas 渲染（echarts 等）不吃 CSS var**：运行时 `getComputedStyle(document.documentElement).getPropertyValue('--bp-…')` 读取（样例 Dashboard.vue），兜底 import tokens 同值。
- **类名静态可扫描**：禁运行时拼接（`mt-${n}` 扫不到），动态值用任意值语法。
- **父级悬停显隐**用 group/group-hover。
- **层叠**：utilities 层 < 未分层样式（naive 运行时注入、打印 CSS）——被压时用 `!` 后缀（如 `px-[16px]!`）。
- **CSS 注释内禁写「星号紧跟斜杠」的连写**（如 token 名并列的紧凑写法）——`*/` 会提前闭合注释、毒化后续整条规则（坑 53）；多个 token 并列用「与」或空格分隔。
- 编辑器装 Tailwind CSS IntelliSense 扩展。

## 壳分型与页面骨架

- 页根 = `flex h-full flex-col`；列表页走 ListShell（内容内边距 16px 档）、表单页走 FormShell（表单留白 60/30）、单据页走 DocShell（20px 档）——三壳分型是刻度定稿，不在页面里另写内容内边距。
- 表单内容限宽 `max-w-form`（1040）/ `max-w-form-narrow`（720）；单据卡 `max-w-doc`（1160）。
- naive 组件 DOM 不吃 scoped 样式（坑㉞）：只能声明式 props、attrs 内联样式、或其自有 `--n-*` 变量。

## 打印体系豁免

`print-paper-css.ts`、`utils/print/delivery-note.ts`、`Print*.vue`、`StocktakePrint.vue` 保留物理墨/宋体/mm 规则与原生色值，**不进** token 体系（守护脚本已白名单）。
