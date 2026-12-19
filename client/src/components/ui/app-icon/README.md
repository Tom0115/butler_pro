# AppIcon 图标基元（canonical）

全站图标唯一入口。页面禁止裸引 `@lucide/vue`，要用新图标先在 `icons.ts` 注册表入册（`name → 组件` 映射，`IconName` 类型从 key 推导，写错编译期即报错）。

- **用法**：`<app-icon name="xxx" />`，全站免导入（unplugin 本地组件扫描）。
- **尺寸**：继承宿主字号（svg 恒 1em，与 n-icon 同律）；显式尺寸写字号刻度类（`text-12`…`text-30`），禁 px 字面量。
- **颜色**：恒 `currentColor` 继承宿主墨度，无 color prop。**图标档**（判定与档位 canonical 见 `docs/conventions/frontend.md` §A「图标」；值＝naive 图标通道镜像，坑 268）：伴随图标不写色类随宿主；图标钮常态 `text-(--bp-icon-secondary)`、hover 不变色（反馈交宿主底纱，naive 关闭钮原生行为）；退占/清除 `text-(--bp-icon-placeholder)`→hover `text-(--bp-icon-secondary)`；语义图标走五 hue `*-text` 不入中性阶。
- **恒装饰件**：默认输出 `aria-hidden="true"`；纯图标控件的语义写在宿主控件的 aria-label 上，AppIcon 永不自带 label（防读屏重复）。
- **spin**：Loader 等旋转场景传 `spin`；`prefers-reduced-motion` 下自动关停。
- **name 缺失降级**（数据驱动字符串谎报 `as IconName` 时）：dev `console.error` 列合法名单；prod 渲染空、同名只 warn 一次，不白屏。
- **扩展**：注册表条目是任意渲染为 svg 的组件——品牌 logo、手绘 SVG 包组件注册即可，API 不变。
