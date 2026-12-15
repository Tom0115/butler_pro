# AppIconButton——骨架静默图标按钮（canonical）

应用骨架的静默控件物种，与 n-button（命令物种）并列。**物种判据**：业务命令（提交/新建/删除/表格行内操作/弹窗按钮）一律 `n-button`——主题统一、语义色、loading/禁用/focus 全托管；应用骨架静默控件（侧栏收放、页签关闭钮、面板箭头）用本组件——形态自由、不占命令的视觉权重（naive 自家的 sider 触发条同理，非 n-button）。

## 形态（组件独占，消费方禁改）

32×32 图标块（h-8 w-8）、rounded-chip、text-16 图标（AppIcon 1em 跟随字号）、text-secondary 墨、cursor-pointer；hover `bg-surface-veil-hover + text-icon-strong`、按住（active）`bg-surface-veil-pressed`——态层墨纱（ink-900@8%/12%，M3 state layer）叠宿主面自动同族加深，白面渲染≈灰 100/灰 200 与 naive 按钮同款逻辑；不做焦点环（骨架控件不特殊指示焦点，命令按钮的 naive 环不适用于本物种）。

## API

- `name: IconName` 必填——AppIcon 注册表闭合键，写错编译期红
- `label: string` 必填——`aria-label`（图标钮可访问名，缺失编译期拦截）
- `disabled?: boolean`——原生 disabled + text-disabled 墨
- `type="button"` 恒定——防表单误提交；要提交/loading/语义色归 n-button，本组件不做
- 透传（attr fallthrough）：`@click`、`aria-expanded`、`aria-controls`、`id`、定位类 class

## 禁改与扩展

- 消费方不得用 class 覆盖色板/尺寸；定位类（margin 等）可用
- size 变体（如页签关闭钮的小态）、text 态：触发条件 = 第二个消费点真实落地，不预支
