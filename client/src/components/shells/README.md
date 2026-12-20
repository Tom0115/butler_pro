# ListShell——列表页单层白面骨架（canonical）

新前端列表页统一入口。页面根不再自己写背景与内容内边距；`AppLayout` 内容区只负责外灰缝（`p-3`）与 `bg-plane-canvas`。

## 槽位

- `toolbar`：左侧筛选/检索控件区（`flex-1 min-w-0`，横排 `gap-2`）
- `toolbar-right`：右侧主操作区（新建/批量/刷新等）
- default：内容区，通常放 `<data-table>`（默认 `height="fill"`，撑满 `flex-1 min-h-0` 内容区并内部滚动，通栏贴白面；表单/小型只读表用 `height="auto"`）
- `footer`：底栏（左侧统计、右侧分页）

## 视觉契约

- 皮肤词汇表在 `shells.css` 的 `--sh-*` 别名块：`--sh-face`（白面 plane-card）/ `--sh-edge`（区块线 line-divider）；根与槽位经任意值类消费（`bg-(--sh-face)`、`border-(--sh-edge)`），改配方只动别名块。
- 根：`h-full min-h-0 flex flex-col overflow-hidden rounded-container border border-(--sh-edge) bg-(--sh-face)`，无阴影。
- 顶栏 / 底栏：`px-4 py-3`，分别以 `border-b` / `border-t`（同 `--sh-edge` 档）与内容分隔。
- 表格不再套第二层边框/圆角；表头 `bg-plane-header` 通栏，空数据区也落在白面上。
- 宽度类必须写在包装 div：naive 组件自身宽度样式会盖掉工具类，`n-input` / `n-select` 外层包 `w-*` 容器。
- 内容区靠 `min-h-0 flex-1` 收缩，表格内部滚动；壳本身不滚动。

# FormShell——表单页单层白面骨架（canonical）

表单页统一入口，与 ListShell 共用同一白面配方（同一 `shells.css` 别名块）。

## 槽位与 props

- default：表单内容，壳内居中限宽（`size` 默认 `narrow` = `max-w-form-narrow`，`wide` = `max-w-form`），内边距 `px-8 py-6`，内容区内部滚动。
- `footer`：固定底栏（返回/保存等），`border-t` 分割线，右对齐。
- `size?: 'narrow' | 'wide'`：内容限宽档。

## 视觉契约

- 根：同 ListShell——`rounded-container border border-(--sh-edge) bg-(--sh-face)`，无阴影。
- 滚动边界在壳内，KeepAlive 换页签回来保留滚动位置。
