# AppIconButton——全站唯一纯图标操作按钮（canonical）

纯图标可点击控件的唯一入口。**物种判据**：只有图标、没有文字的操作走本组件；带文字的业务命令（提交/新建/删除/行内文字操作/弹窗按钮）仍走 `n-button`；纯展示图标走 `app-icon`。页面不得再手写图标按钮的宿主语义、禁用行为与默认皮肤。

## API

- `name: IconName` 必填——AppIcon 注册表闭合键，写错编译期红
- `label: string` 必填——映射 `aria-label`（纯图标控件必须有可访问名称；`title` 仍走属性透传）
- `disabled?: boolean`——原生禁用（button 宿主）或 `aria-disabled` + 去焦点（span 宿主）；两宿主统一加 `aria-disabled="true"`、默认皮肤去 hover/active 并置禁用墨
- `size?: 'xs' | 'md' | 'lg'`，默认 `'md'`——映射 `.ib-size-*` 默认尺寸档；消费方可用 class 覆盖
- `as?: 'button' | 'span'`，默认 `'button'`——span 用于嵌在可点击容器内的场景（如页签关闭），组件自带 `role="button"`、`tabindex` 与 Enter/Space 键盘触发
- 透传：`@click`、`class`、`style`、`aria-expanded`、`aria-controls`、`id`、`data-*`、`title`、布局类（定位、margin）

## 尺寸档

| size | 命中盒 | 图标 | 圆角 | 消费点 |
|---|---|---|---|---|
| `xs` | 16×16 | 14 | `rounded-minor`（2px） | 页签关闭 |
| `md` | 32×32 | 16 | `rounded-chip`（4px） | 页签刷新（默认） |
| `lg` | 40×40 | 18 | `rounded-control`（6px） | 侧栏面板条目行尾 + |

出现新的真实尺寸需求时在 `icon-button.css` 与 `variants.ts` 同步登记新档位、更新本表与单测，禁止调用方散写新档位常量。

## 默认皮肤与 class 覆盖

组件默认外观由 `icon-button.css` 的 `.ib-skin` / `.ib-size-*` 提供，**全部声明在 `@layer components` 内**，且文件顶部显式声明标准层序 `@layer theme, base, components, utilities;`（Vite dev 下组件 CSS 会先于入口 CSS 注入，不先声明会让 components 排到 base 前被 preflight 的 button 重置压掉，坑 272）。消费方 `class` 里的 Tailwind 工具类位于 `@layer utilities`，在层叠顺序上天然覆盖默认值，无需 `!`，也不受类名书写顺序影响。

默认皮肤（不传任何视觉 class 时的样子，值全部走语义 token / 本地别名块）：

| 状态 | 取值 |
|---|---|
| 结构 | `inline-flex shrink-0 select-none items-center justify-center cursor-pointer` |
| 静止图标 | `icon-secondary` |
| hover 背景 | `--ib-hover`（naive hoverColor 实底灰，`icon-button.css` 别名块本地登记） |
| active 背景 | `--ib-pressed`（naive pressedColor，同上） |
| 禁用 | `icon-disabled` + `pointer-events-none` + `cursor-default`（禁用时默认皮肤不带 hover/active 反馈） |
| 过渡 | `slow` + `ease-standard` |

覆盖规则：

- **只写差异项**：未写的维度继续用默认。例：页签关闭沿用默认尺寸与灰底，只改静止墨与 hover 墨——`class="text-(--bp-icon-placeholder) hover:text-(--bp-icon-secondary)"`。
- **覆盖默认交互态**：需要换 hover/active 背景色时用工具类覆盖（如 `hover:bg-primary-bg active:bg-primary-border`）；需要去掉默认实底时显式写 `hover:bg-transparent active:bg-transparent`。页签关闭对齐 naive 关闭钮：hover/active 底走 `--tb-close-hover/pressed`（naive `closeColorHover/Pressed` 的 `rgba(0,0,0,.09/.13)`，`tabbar.css` 本地登记），不沿用默认中性钮底。
- 图标尺寸随宿主 `font-size` 继承（AppIcon 恒 1em）、颜色随 `currentColor` 继承，不需要单独的 `iconClass`。
- 组件不提供 `color` / `variant` 预设 prop，视觉定制统一走 `class`；新增视觉样式不得在组件里再造第二套字符串接口。
- 组件不做 `focus-visible` 焦点环（2026-12-19 裁决）；键盘焦点可见性交宿主控件。
- 组件固定 `type="button"`（button 宿主），防表单误提交。

## 禁改与扩展

- 消费方不得改组件内部 `.ib-skin` / `.ib-size-*` 规则或新增未登记的尺寸档；`class` 只做工具类覆盖与布局。
- 不承载 `loading`、语义色预设（danger/success）、`type="submit"`、文字与插槽；这些归 `n-button`。
- 图标名必须先进 `app-icon/icons.ts` 注册表。
