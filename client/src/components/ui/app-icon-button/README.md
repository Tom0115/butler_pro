# AppIconButton——全站唯一纯图标操作按钮（canonical）

纯图标可点击控件的唯一入口。**物种判据**：只有图标、没有文字的操作走本组件；带文字的业务命令（提交/新建/删除/行内文字操作/弹窗按钮）仍走 `n-button`；纯展示图标走 `app-icon`。页面不得再手写图标按钮的 hover/active/disabled/焦点环状态。

## API

- `name: IconName` 必填——AppIcon 注册表闭合键，写错编译期红
- `label?: string`——可选，存在时映射 `aria-label`；图标钮建议补，不强制
- `disabled?: boolean`——原生禁用（button 宿主）或 `aria-disabled` + 去焦点（span 宿主）
- `size?: 'xs' | 'md' | 'lg'`，默认 `'md'`
- `color?: string`——颜色状态类串（常态/hover/active 一组），不传＝内置 default 色系；传入即**整组替换**，组件不再掺入任何内置值（坑 271）
- `as?: 'button' | 'span'`，默认 `'button'`——span 用于嵌在可点击容器内的场景（如页签关闭），组件自带 `role="button"`、`tabindex` 与 Enter/Space 键盘触发
- 透传：`@click`、`aria-expanded`、`aria-controls`、`id`、`data-*`、`title`、布局类（`flex-none`、定位、margin）

## 尺寸档

| size | 命中盒 | 图标 | 圆角 | 消费点 |
|---|---|---|---|---|
| `xs` | 16×16 | 14 | `rounded-minor` | 页签关闭 |
| `md` | 32×32 | 16 | `rounded-chip` | 侧栏收起、页签刷新（默认） |
| `lg` | 40×40 | 18 | `rounded-control` | 面板条目行尾 + |

不开放任意 px 值。出现新的真实尺寸需求时在 `variants.ts` 登记新档位、同步本表与单测，禁止调用方传 class 覆盖尺寸/圆角/图标字号。

## 颜色（内置 default + color 接口）

内置 default 色系（不传 `color` 时的样子，值全部 naive 通道）：

| 状态 | 取值 |
|---|---|
| 静止图标 | `icon-secondary` |
| hover 背景 | `--ib-hover`（naive hoverColor 实底灰，`icon-button.css` 别名块本地登记） |
| active 背景 | `--ib-pressed`（naive pressedColor，同上） |
| 禁用 | `icon-disabled` + `pointer-events-none`（消费方 hover 类自动失效） |

- `color` 传入即整组替换：页签关闭（`icon-placeholder`→hover `icon-secondary`，图标变色无底＝naive 清除钮行为）、侧栏行尾 +（主色系 hover/active）均由消费方自持。
- 图标钮不做 focus-visible 焦点环（2026-12-19 裁决）；键盘焦点可见性交宿主控件。
- 禁用态不带 hover/active 反馈，统一 `icon-disabled` 墨；两宿主都 `pointer-events-none`；span 宿主另带 `tabindex="-1"`、`aria-disabled="true"`。
- 组件固定 `type="button"`（button 宿主），防表单误提交。

## 禁改与扩展

- 消费方不得用 class 覆盖尺寸/圆角/图标字号；只允许布局类；色调走 `color` 接口整组替换，不在调用点散改。
- 不承载 `loading`、语义色（danger/success）、`type="submit"`、文字与插槽；这些归 `n-button`。
- 图标名必须先进 `app-icon/icons.ts` 注册表。
