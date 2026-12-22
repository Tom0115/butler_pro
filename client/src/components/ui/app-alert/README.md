# AppAlert——全站提示条（canonical）

提示类信息的统一展示组件，替代 naive `n-alert`，解决其内置图标绝对定位导致的自定义操作区不居中问题。

## API

- `type: 'info' | 'success' | 'warning' | 'error'` 必填——决定背景、边框、图标及图标色（映射表在 `variants.ts`，全部静态类名）
- `showIcon?: boolean`，默认 `true`
- 默认插槽：提示正文，允许常规换行
- `actions` 插槽：可选右侧操作区，按钮由调用方提供，容器负责 `shrink-0` 与垂直居中

## 布局契约

- 根节点：横向 flex + `items-center`，图标为正常文档流子项，不做绝对定位；图标、正文、操作区在单行/多行/不同按钮高度下都保持垂直居中
- 正文：`min-w-0 flex-1`，窄屏自然换行
- 操作区：`shrink-0`，不挤压正文；不换行
- 不提供关闭按钮、标题与展开动画，保持最小职责
- 不设置 `role` / ARIA 属性（内部系统无无障碍需求）

## 视觉契约

- 配色复刻 naive Alert 的语义色配方：背景 = 类型 base 色 8% 与 `plane-card` 混合，边框 = 类型 base 色 25% 与 `plane-card` 混合，图标 = 类型 base 色，正文 = body 墨色
- 根：`rounded-container border border-(--aa-border) bg-(--aa-bg) px-5 py-4 text-14 text-(--bp-ink-body)` + 类型对应的 `aa-skin--<type>`
- 模块别名块在 `app-alert.css`（`--aa-bg` / `--aa-border`），类型配色只在别名块内声明
- 图标：`text-20` + 类型对应的 `text-<type>`，走 `AppIcon` 注册表
- 不散写 hex / 任意值；类型映射禁止运行时拼接类名

## 操作区按钮规范

- 提示条内恢复操作统一使用 `n-button`：`text` + `type="primary"` + `size="small"`
- 不得同时使用 `secondary` / `tertiary` / `quaternary`（naive 明确禁止与 `text` 混用）
- 提示条内不放实心主按钮，避免与页面/弹窗主操作竞争
