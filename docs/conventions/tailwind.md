# Tailwind CSS v4 与设计 token 约定

> 2026-10-07 样式架构重立（用户定稿：退役 shadcn 参照系，以本系统密度诉求与
> naive-ui 组件引擎为锚）：token 三层分层 + 构建期生成静态 CSS + 语义词汇收口
> （色板禁入模板）。值域沿用 2026-10-04/05 走查定稿，零变化。

## 架构：tokens/ 三层 + 登记表 → 双消费端 + 两生成物

```
styles/tokens/
  palette.ts   L0 原始色阶（zinc/blue/red/green/amber 梯）——内部件，模板/组件禁止直接消费
  seed.ts      L1 种子：品牌色链 + 密度组（控件三档 36/28/40、表格行高 34、格距 8——密度是一等公民，新密度值必须先入种子）
  derive.ts    派生公式：withWhite（全站浅底唯一公式，10% 混白）、withAlpha（半透明罩灰）
  semantic.ts  L2 语义层：面/线/字/状态 + 圆角/阴影/字号 + 表格刻度 + tagDisabled 常量
  registry.ts  唯一登记表（2026-10-17）：--bp-*/--tbl-* 的 var 名 + 取值 + 值来源 key +
               是否薄出工具类（util）——一处登记、两处生成；漏登记由守护规则十拦
  index.ts     汇出口（'@/styles/tokens' 解析目标）
    ├─→ client/scripts/theme-vars-lib.ts 渲染两生成物（committed，头部 GENERATED）：
    │     styles/theme-vars.css    :root 值集——未分层声明压过 @layer theme；:root 继承
    │                              使 teleport 浮层同饮一源；每 var 单行（git diff 可读）
    │     styles/theme-bridge.css  @theme inline 桥——工具类编译为 var(--bp-*) 引用而非
    │                              内联值（透明度修饰走 color-mix）
    │     生成 = pnpm tokens:build（node 24 原生跑 .ts）；dev 下 vite 插件 butlerThemeVars
    │     在 tokens 变更时自动重生成——改 tokens 即全页联动，与旧运行时注入体验等价
    ├─→ styles/naive-theme.ts → buildNaiveThemeOverrides（具体 hex：naive 对颜色做
    │     JS 运算，不能传 var()；App.vue 与 api/toast.ts discrete API 共用）
    └─→ styles/index.css 只留手写部分：间距基准 --spacing、内容限宽 --container-*、动画
```

- 改色/改刻度：只改 `styles/tokens/`。新增一个 token = 在 `semantic.ts` 加值 **且** 在 `registry.ts` 登记（`util` 决定是否薄出工具类）——只做前者会被 `pnpm lint` 守护规则十拦下。
- 忘跑 tokens:build 会被新鲜度守护拦下（规则四，两个生成物都查）；两个生成物勿手改（头部 GENERATED 标记）。
- **坑 57（必记）**：`@theme` 键名去掉 `--color-` 前缀后即工具类后缀——文字色键名必须裸名（`--color-strong`→`text-strong`；写 `--color-text-strong` 会生成 `text-text-strong`，模板里的类静默不存在）。守护规则十拦截该前缀。
- 暗色模式预留：届时生成器补发 `.dark {}` 值集 + naive darkTheme，架构不动。
- 已知代价：桥放在被 `@import` 的文件里时，Tailwind 仍会把 42 条映射变量发射进 theme 层（放在入口文件时纯 `inline` 不发射）——约 +1.5KB minified、define-only 无消费方，A/B 已验证零功能差异；若要抠掉得把桥退回入口文件内联生成，不值。

## Token 速查（值见 tokens/，此处只列语义与工具类）

| 族 | token（--bp-*） | 工具类 |
|---|---|---|
| 面 | bg-canvas、surface、surface-muted、surface-shade、surface-shade-strong、surface-dark | bg-canvas、bg-surface、bg-surface-muted、hover:bg-surface-shade（-strong）、bg-surface-dark |
| 线 | line、line-weak | border-line、border-line-weak |
| 字 | text-strong/body/sub/muted/weak/faint/invert | text-strong、text-body、text-sub、text-muted、text-weak、text-faint、text-invert |
| 交互 | primary(-hover/-pressed/-bg) | bg-primary、bg-primary-bg、bg-primary/15（color-mix 修饰） |
| 状态 | error(-hover/-pressed/-text)、success(-bg)、warning(-bg) | text-error、text-error-text、bg-success-bg、bg-warning-bg |
| 圆角 | radius-xs/md/lg/xl/inner-xl = 4/6/10/14/13 | rounded-xs…（四档：4 小方件 / 6 控件 / 10 弹层 / 14 岛 + 岛内径派生档；xs 为固定值档不随全局缩放） |
| 阴影 | shadow-xs/sm/md/overlay | shadow-xs…、shadow-overlay（xs/sm/md 与 naive boxShadow1/2/3 同源；overlay 弹层深投影——悬浮卡/拖拽克隆同饮此档） |
| 字号 | text-xs…3xl = 12/13/14/16/20/22/28 | text-xs…text-3xl（节标题 lg、2xl 登录等大标题——ListShell 页头 2026-10-07 退役、大数字 3xl） |
| 表格 | --tbl-*（border/border-weak/header-bg/row-h/cell-pad-x/row-hover/font-size） | 仅 CSS 消费（ProTable --pt-* 别名；2026-10-07 doc-table 退役，ProTable 唯一表格物种） |

## 使用规则

- **颜色禁散写**：模板只写语义类或 `var(--bp-*)`。色板类（zinc-* 等 tailwind 全色系族）与 bg-white/text-white **禁用**（守护规则六）——色板是 tokens/ 内部件，直写即绕过语义层，暗色/换肤会全站漏改。hex 唯一合法位置 `styles/tokens/`。
- **间距一律刻度类**：`--spacing: 4px` 基准下刻度类即精确 px（p-4=16、gap-2=8、py-0.5=2；2026-10-07 P3 对齐）——节奏值（2/4/6/8/10/12/16/20/24/32）禁任意值写法（守护规则七）；结构常量（侧栏 100、头 64、页签 40/30 等）用任意值 `w-[100px]` 并注释用途。
- **字号只用七档命名类**，不写 `text-[15px]` 任意值（40px 登录 hero 例外）；black 透明度阶（text-black/45）禁用。
- **阴影禁字面量**（守护规则九）：影四档封闭（xs/sm/md 微影三级 + overlay 弹层深投影），模板写 `shadow-xs…shadow-overlay` 语义类、CSS 写 `var(--bp-shadow-*)`；`shadow-[0 4px…]` 字面量与 `box-shadow: 0…` 字面量禁用，任意值括号只许 var 消费（`shadow-(--bp-*)`）；inset 结构性绘制（选中环/固定列渐隐缘）豁免——几何私有不属影档语义。工具类同名同源靠 @theme inline 映射（2026-10-12 补齐：此前漏映射使 shadow-xs/sm 静默回落 Tailwind 默认值）。
- **canvas 渲染（echarts 等）不吃 CSS var**：运行时 `getComputedStyle` 读取（样例 Dashboard.vue），兜底 import tokens 同值。
- 类名静态可扫描（禁运行时拼接）；父级悬停显显隐用 group/group-hover；被未分层样式（naive 运行时注入/打印 CSS）压制时用 `!` 后缀。
- **反向：源码里别写「类名形态的字面量」**（坑 67）——扫描器按全文抽候选，不分注释/字符串，注释里写 `shadow-xs/sm` 会凭空编译出真规则；并列说明用「与」分隔。
- **CSS 注释内禁「星号紧跟斜杠」连写**（坑 53）；编辑器装 Tailwind CSS IntelliSense。
- 新增语义词汇的验证法：探测供应 CSS（dev 下 `/src/styles/index.css`）里 `.类名 ` 规则真存在——子串探测要带点号，裸名会被 `--bp-*` 变量声明干扰。守护规则十已自动断言登记完备性，手工探测只作复核。

## 壳分型与页面骨架

- 页根 = `flex h-full flex-col`；列表页走 ListShell（内容内边距 16px 档）、表单页走 FormShell（表单留白 60/30）、单据页走 DocShell（20px 档）——三壳分型是刻度定稿，不在页面里另写内容内边距。
- 表单内容限宽 `max-w-form`（1040）/ `max-w-form-narrow`（720）；单据卡 `max-w-doc`（1160）。
- naive 组件 DOM 不吃 scoped 样式（坑 ㉞）：只能声明式 props、attrs 内联样式、或其自有 `--n-*` 变量。

## 打印体系豁免

`print-paper-css.ts`、`utils/print/delivery-note.ts`、`Print*.vue`、`StocktakePrint.vue` 保留物理墨/宋体/mm 规则与原生色值，**不进** token 体系（守护脚本已白名单）。

## 视觉回归护栏

`e2e/visual`（`pnpm e2e:visual`）：10 关键路由像素基线，等价重构验收 = 不更新基线全绿；有意变更才 `--update-snapshots`。详见 testing.md。
