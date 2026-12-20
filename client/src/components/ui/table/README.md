# 表格家族（DataTable + EntryTable）

> 新前端唯一表格物种：`data-table/DataTable.vue`（数据展示，自研极简内核）与 `entry-table/EntryTable.vue`（开单，沿用 `core/`+`shared/` 旧内核）。两表共用 `shared/TableScrollbars.vue` 与 `core/scrollbar.ts` 滚动条组件/几何；DataTable 走 Naive 悬浮覆盖式视觉，EntryTable 保留旧 8px 槽位默认。演示页 `/dev/table`（route-defs.non-nav 注册，dev 走查载体）。
> 历史：legacy 双形态单组件（`legacy-client/src/components/ui/pro-table/`）已退役，冻结只读。

## 1. 什么时候用

| 场景 | 用什么 |
|---|---|
| 列表/查询展示（勾选/列宽拖拽/列显隐/固定列/横向滚动） | **DataTable** |
| 只读文书 / mini 表（单据详情、抽屉速览） | **DataTable 最小配置**：`height="auto"`（序号按需 `show-index`；配置面板入口住在序号列，`column-settings=false` 关闭后无序号列即纯表） |
| 开单明细、单据行内录入（键盘流/候选/校验标记） | **EntryTable** |
| 打印视图 | 原生 `<table>`（豁免） |

DataTable 只负责渲染传入的当前页行：**不做排序、不做分页切片、不做汇总计算、不做行内编辑**（这些归页面或 EntryTable）。

## 2. 架构分层

```
data-table/  DataTable 独立极简内核（不依赖 core/ 与 shared/ 业务模块）：
             columns.ts    列宽解析/可见回退/固定列分区与 sticky 偏移/filler/总宽（纯函数）
             storage.ts    v2 localStorage 适配 + zod 校验清洗（纯函数可测）
             selection.ts  当前页全选三态与勾选切换（纯函数）
             resize.ts     拖宽钳制（纯函数）
             theme.ts      从 Naive 公共主题解析 DataTable/Scrollbar CSS 变量（与项目 naiveThemeOverrides 合成）
             use-columns.ts      列宽/显隐状态、面板派生、v2 持久化
             use-column-resize.ts pointer 捕获 + rAF 预览 + 松手提交 + 双击复位
             ColumnSettings.vue  列显隐气泡面板
             DataTable.vue       模板渲染、行事件、选择受控、表头量高、Naive 空态/加载
             data-table.css      视觉规则（只消费 Naive 主题变量，零颜色字面量）
entry-table/ 开单表沿用 core/ + shared/ 旧内核（状态/列几何/列工程/面板/候选/键盘流），行为见第 6 节。
shared/TableScrollbars.vue + core/scrollbar.ts：两表共用的滚动条组件（thumb 拖拽、点轨跳转；布局/颜色由根节点 CSS 变量驱动）。
```

## 3. 心智模型（DataTable 八条）

1. **行数据只读、当前页渲染**：`data` 就是当前页切片，不切片、不排序、不自动剪枝选择集；分页条放 ListShell `footer`（Naive 分页器 + `utils/pagination.ts` 常量），序号连续由 `start-index` 传入。
2. **列宽全部确定性像素**：`width` 缺省 120、`minWidth` 缺省 60、上限 2000；`resolveTableLayout` 是唯一几何事实源——`colgroup` 宽度、sticky 偏移、`min-width`、filler 位置与总宽同源派生；**不做 DOM 量宽、字体基线、canvas 自动量宽**。
3. **选择受控**：`selectedKeys` 进、`update:selectedKeys` 出；不传即未选中；表头复选框只切换**当前页行 key**（含半选态）；跨页保留与清理归页面。
4. **列宽/显隐归表格并持久化 v2**：`butler.table.v2:<persistenceKey>` 只存 `{v:2,widths,visibility}`；拖宽松手、显隐切换、重置同步落盘；固定态来自列声明，不持久化。
5. **视觉全量对齐 Naive DataTable**：`theme.ts` 运行时从公共 `lightTheme.DataTable`/`Scrollbar` + 项目 `naiveThemeOverrides.common` 解析 CSS 变量，样式表只消费变量；边框/背景/hover/圆角/字号行高/padding/固定列阴影/拖宽手柄/空态/加载/滚动条与 App 内真实 NDataTable 同值。配置按列表用法固定：无外框（贴 ListShell 白面）、默认 single-line 无竖线（`grid-lines` 可开启 1px 全网格竖线，默认关）、保留末行底线、medium（12px padding、14px/1.6 行高；文本格默认单行省略，不换行不压缩行高）。行高自适应，表头高度由 `ResizeObserver` 写入 `--pt-row-h`。
6. **滚动单容器 + 悬浮滚动条**：`.pt-wrap` 全宽原生滚动（wheel/键盘/触摸/焦点）并隐藏原生滚动条视觉；不再预留槽位，表头/行/hover/选中背景通栏到边；`.pt-scrollbars` 按 Naive Scrollbar 变量画 5px 透明轨 + 4px 圆角 thumb，`trigger="hover"`（鼠标进入 `.pt-body` 显示、离开 0.2s 淡出、拖拽/点轨期间保持显示，隐藏时轨道 `pointer-events:none`），纵向从表头下沿起；保留 thumb 拖拽与点轨跳转；边缘阴影只看滚动容器 class（`is-scrolled-x` / `is-scroll-end-x`）；拖宽改状态，不直接写 DOM，sticky 偏移自动跟随。EntryTable 未传 `trigger` 保持常显（旧 8px 槽位默认）。
7. **slot 与行事件**：`#<key>` 作用域 `{ row, index }`，格内衬来自 Naive `tdPadding`；`bleed` 已取消，贴边内容由页面自担；插槽按钮点击自行 `@click.stop`（勾选列已内置阻止冒泡）；`rowKey` 必填且统一拼成 string。
8. **单元格高亮（单点高亮、点外即消；默认关闭）**：`cell-highlight` 默认 false，开启后组件内部自持 `activeCell = { rowKey, columnKey }`（不持久化、不做受控 prop）；数据 `td` 在 `pointerdown` 即切换高亮（与外部监听同一事件内原子更新，切换无空窗不闪烁；忽略交互控件），`click` 只外抛 `cellClick`（不受开关影响）；`document` 捕获阶段 `pointerdown` 监听当前有高亮时临时挂载，点高亮格外/表头/空白/滚动条/页面其他处即清除，Esc 也清除；数据刷新同行同列仍在则保留，行或列消失自动清理；关闭开关或卸载会清空高亮并解绑监听；expose `clearActiveCell()`。描边用 `td` inset `box-shadow` + 设备像素对齐宽度，不动布局/z-index。

## 4. 最小示例

DataTable（列表范式）：

```vue
<DataTable
  v-model:selected-keys="selectedKeys"
  row-key="id" caption="商品列表" persistence-key="product.list"
  selectable show-index :start-index="(page - 1) * pageSize + 1"
  :data="rows" :columns="columns" :loading="isFetching"
  :active-row-key="activeId"
  @row-dblclick="onRowDblclick"
/>
<n-pagination v-model:page="page" v-model:page-size="pageSize" :item-count="total" />
```

EntryTable（开单范式）：

```vue
<EntryTable
  caption="销售明细" persistence-key="sale-pos"
  :data="lines" :columns="lineColumns"
  :cell-errors="cellErrors" :summary="totals"
  @insert-row="lineOps.insertAt" @delete-row="lineOps.removeAt"
  @copy-row-above="(i) => lineOps.copyAboveInto(i, keepLineKey)"
/>
```

## 5. API 速览

**DataTable props**：`data: readonly Row[]` / `columns: DataTableColumn<Row>[]` / `rowKey`（必填：字段名字符串或函数，结果统一 string） / `caption` / `loading` / `empty` / `height: 'fill' | 'auto'`（默认 `fill`，填满父容器并内部纵横滚动；`auto` 按内容高度、无纵向滚动、仅横向滚动） / `selectable` / `selectedKeys`（受控，可 `v-model:selected-keys`） / `activeRowKey`（主从联动高亮） / `rowClass` / `showIndex` / `startIndex`（默认 1） / `cellHighlight`（默认 false，点击数据格描框；不影响 `cellClick`） / `gridLines`（默认 false，1px 全网格竖线；不画填充列与外框） / `bordered`（默认 false，表格最外圈 1px 边框 + Naive 圆角；默认无外框贴 ListShell 白面） / `columnSettings`（默认 true，入口住序号列；`columns` 为空时不显示序号列） / `persistenceKey`。

**DataTable emits**：`update:selectedKeys(keys)` / `rowClick(row, index)` / `rowDblclick(row, index, columnKey)`（列 key 从 `data-col` 读取，非数据格为 `undefined`） / `cellClick(row, index, columnKey)`（仅数据格、非交互控件点击，先更新高亮再外抛）。

**DataTable slots**：`#<key>`（`{ row, index }`）。

**DataTable expose**：`DataTableInstance` = `getVisibleColumns(): { key; title }[]`（按渲染顺序，给导出可见列） / `scrollToTop()` / `clearActiveCell()`。

**DataTable 列模型** `DataTableColumn<Row>`：`key` / `title` / `width`（px，缺省 120） / `minWidth`（拖宽下限，缺省 60） / `align` / `fixed: 'left' | 'right'` / `slot` / `format(row)` / `resizable`（数据列默认 true） / `hideable`（默认 true；`false` 恒显且不进可关闭项） / `defaultHidden`。没有排序、分页、汇总、`lockWidth`、`weakWhen` 等字段。

**DataTable 已移除能力**：排序、表内分页/远程分页、汇总条、首启自动量宽基线、`lockWidth`、列拖拽排序与面板改固定、列头扩展槽、`weakWhen`、`bleed`。列表汇总用页面级 `TableSummaryBar`（数据来自服务端），分页用 ListShell footer，导出用 `getVisibleColumns()`。

**EntryTable props**：`data` / `columns: EntryColumn<Line>[]` / `caption` / `persistenceKey` / `columnSettings` / `fixedRows`（隐藏 ⊕⊖、禁 Ctrl+D、末格不续行）/ `cellErrors`（每次传**新数组**；输入即撤、行增删全清）/ `summary` 族 / `height` / `maxHeight`。emits：`activeCellChange` / `cellChange` / `insertRow` / `deleteRow` / `copyRowAbove` / 列工程三件。expose：`EntryTableInstance` = `focusCell(row, key)`。

**EntryTable 插槽**：`#<key>`（作用域 `{ row, index }`）与 `#header-<key>`（列头扩展槽，渲染内容自担 `flex-none`、自行 stopPropagation）。

**列模型族**：DataTable 用 `data-table/types.ts` 的 `DataTableColumn`；EntryTable 仍用 `core/column.ts` 的 `BaseColumn`/`EntryColumn`（`editable/lockedWhen/placeholder/inputMode/minimalDecimal/emptyDefault/min/max/baselineBlankWhen/warnZero/warnBelow/suggest/onChange`）与 `defineSuggest`。

**use-entry-lines**（`entry-table/use-entry-lines`）：`createLine` + `initialBlankCount` + `isFilled` 声明行模型，得 `lines / reset / insertAt / removeAt / copyAboveInto(index, assign?)`（保身份 splice）/ `ensureTailBlank`（末行录满自动追加）/ `filledIndexes / dataIndexOfFilled / cellMarks`（服务端 items.N.filledIndex → row:key 映射）。

## 6. 行为契约要点

- **DataTable 布局**：列按 `fixed:'left'` → 中间列 → `fixed:'right'` 分区渲染（各自保留声明顺序）；勾选列（40px）与序号列（60px）恒左粘；filler 列恒在末尾（右固定列之后）吸收容器剩余宽度：宽屏无溢出时右固定列紧贴数据列、空白落到最右侧，横向溢出时 filler 归零、右固定列继续 sticky 贴右缘；表格 `width:100%; min-width:总列宽` 纯 CSS，不量 DOM。
- **DataTable Naive 视觉**：外框不加 border/radius（通栏贴 ListShell 白面，`Brand` 外层不再加 `p-3`）；表头 `thColor/thTextColor/500 字重`、行 `tdColor/tdTextColor`、hover `tdColorHover`、1px `borderColor` 行线，全部来自 `theme.ts` 变量；`data-table.css` 不写颜色字面量，`theme.test.ts` 守卫变量与 Naive 解析同值且 CSS 零颜色字面量。选中/激活行底色沿用项目 `--bp-primary-bg`（用户裁决保留当前色）。拖宽手柄、固定列边缘阴影（`boxShadowBefore/After`）按 Naive 原值；空态用 `n-empty`、加载用 `n-spin` + `opacityLoading`。
- **DataTable 粘性**：`thead th` sticky top；左/右固定列 sticky 偏移由累计宽度纯函数算出，拖宽实时跟随；固定列边缘阴影由 `is-scrolled-x` / `is-scroll-end-x` 驱动；hover/选中/激活行底色由 `tr` 上的 `--pt-row-bg` 下发给普通/固定/filler 格。表头高度实测写入 `--pt-row-h`，纵向轨道起点/空态上沿/滚动留白都消费该变量。
- **DataTable 滚动条**：无槽位覆盖式——`.pt-wrap` 全宽滚动，`TableScrollbars` 使用 Naive Scrollbar 变量（宽/高 5px、圆角 4px、色 `rgba(0,0,0,.25)/.4`、透明轨、纵向 inset `2/4/2`、横向 `2/2/4`），`trigger="hover"`：鼠标进入 `.pt-body` 显示、离开 0.2s 淡出、拖拽/点轨期间保持显示，隐藏时轨道 `pointer-events:none`；纵向轨迹从表头下沿起、不盖表头；无布局占位故无槽位色差，也无滚动条显隐抖动；`.pt-scrollbars` 固定 `--pt-z-scroll: 4`（高于固定列/表头 1/2/3、低于 loading 遮罩 5），否则悬浮 thumb 会被 sticky 固定列/表头盖住。`auto` 高度模式隐藏纵向轨道，横向仍悬浮在底部内边距区。
- **DataTable 拖宽**：pointer 捕获 + rAF 预览，松手提交写 v2 存储；`pointercancel`/卸载回滚预览不提交；右固定列手柄在左缘且方向取反；双击手柄清除持久化宽度回到声明值；无自动量宽、无邻列联动。手柄贴列边界缝（普通列 `right:0`、右固定列 `left:0`，热区 8px 不越界、与标题内容框留 4px 间隔），不占用/绘制在表头 `padding` 内部；指示线贴在边界上；指示线宽度按 `devicePixelRatio` 对齐整数设备像素（`--pt-resize-line-width = round(2*dpr)/dpr`，`resize` 同步 zoom），避免非整数 DPR 下有的柄粗有的柄细。
- **DataTable 显隐面板**：复选框列表 + 重置；`hideable:false` 锁死；至少保留一列可见；`defaultHidden` 默认隐藏；隐藏列不参与渲染/偏移/总宽；重置清空 v2 存储并回声明态。
- **DataTable 持久化清洗**：读取 zod 校验失败回退默认；未知 key 丢弃、宽度取整钳制、非 `hideable` 列忽略偏好；全隐藏时回退到首列规则（`hideable:false` 恒显优先）。
- **DataTable 高度契约**：`height="fill"`（默认）根 `height:100%`，父容器必须给出确定高度（ListShell 内容区 `flex-1 min-h-0` 链）；`height="auto"` 按内容撑开，无纵向滚动、纵向轨道隐藏、横向仍走悬浮滚动条；空态/loading 在 fill 下覆盖表体区，在 auto 下以静态区块位于表头下方。
- **DataTable 状态**：loading 保留旧行并将表格内容降为 `opacityLoading`（pointer-events none）；空数据且非 loading 显示 `n-empty`；行 key 缺失或为空在 dev 报 `console.error` 并退回下标（生产兜底）；列 key 重复在 dev 报错一次。无自定义 ARIA/role，仅保留 `caption`（sr-only）与 `<th>` 语义。普通文本格默认单行（`white-space: nowrap` + `overflow: hidden` + `text-overflow: ellipsis`），超出列宽出省略号；`title` 挂在按内容宽度收缩的 `.pt-text` 上，只有指针落在文字本体才出原生提示，单元格空白/内边距区不触发；对齐仍由单元格 `justify-content` 控制。表头标题同样单行省略并挂 `title`，水平对齐继续跟随列 `align`（不强制居中），左右 `padding` 对称且不被拖宽手柄占用。
- **DataTable 单元格描框**：`cell-highlight` 默认 false；开启后 `.pt-cell.is-cell-active` 用 `box-shadow: inset 0 0 0 var(--pt-cell-active-ring-width) var(--n-th-icon-color-active)`（品牌主色即 `--bp-primary` 同源；1px 视觉、宽度 `snappedLineWidth(dpr, 1)` 对齐整数设备像素），不加底色、不改列宽行高、即时出现；`button/a/input/textarea/select/label/[role=button]/[contenteditable]` 点击不激活且不触发 `cellClick`；高亮格内交互控件点击保持高亮；全局监听只在“开关开启且有高亮”时挂载并在关闭/清除/卸载时移除。
- **DataTable 网格线**：`grid-lines` 默认 false；开启时根节点 `is-grid-lines`，按 `resolveGridBorders` 给真实列边界画 `--pt-grid-line-width`（DPR 对齐 1px）`--n-border-color` 竖线：非右固定列右缘（最后一列非右固定列除外）、右固定列左缘、filler 不画；外框仍由 ListShell 负责；不改列几何与 sticky 偏移。
- **DataTable 外框**：`bordered` 默认 false；开启时根节点 `is-bordered`，`.pt-body` 加 `--pt-border-line-width`（DPR 对齐 1px）`--n-border-color` 边框 + `--n-border-radius` 圆角，`overflow: hidden` 裁切表头/四角；与 `grid-lines` 独立可叠加；默认关闭（贴 ListShell 白面）。
- **EntryTable 既有契约**（未改动）：派生列 `emptyDefault` / `baselineBlankWhen` 基线视同空四面同源；`lockWidth` 定宽硬锁；排序/面板/固定列/滚动/持久化 v1 等沿用 `core/`+`shared/` 旧实现；高度默认 `auto`，`maxHeight`/`height` 控上限；entry 键盘流 Enter/Tab 跳格、Shift 反向、↑↓ 跨行同列、←→ 边界、Ctrl+D 抄空行、Esc 两段；候选层浮层定位/逐帧跟随/滚动即关；slot 格默认吃格内衬，`bleed:true` 贴边自理。

## 7. 虚拟滚动扩展点（未实现）

现状全部列表 remote 分页每页上限取契约常量 `PAGE_SIZE_MAX`，导出全量走分页拉取不渲染；开单几十行；无大数据量场景，不引入虚拟滚动。后续如需窗口化，应在 DataTable 视图层加 tbody 切片 + spacer 行，纯函数几何/选择层无需改动。

## 8. 验证

- 纯函数单测：`data-table/*.test.ts`（列几何/持久化/选择/拖宽钳制/Naive 主题变量守卫/CSS 零颜色字面量）+ 既有 `core/*.test.ts`、`shared/col-settings-*.test.ts`、`use-entry-lines` 等 EntryTable 测试（`pnpm --filter @butler/client test`）。
- GUI 走查：`/dev/table`（DataTable 填充/自动高度、固定左右列、拖宽与持久化、显隐面板与重置、选择全选/半选、行点击/双击/激活、插槽点击不冒泡、loading/空态、悬浮滚动条；EntryTable 键盘流/标错/合计 + 旧 8px 槽位滚动条不回归）+ 品牌页（真实列表消费方，通栏贴白面/固定操作列/远程数据/双击编辑）；跨引擎核对原生滚动条隐藏与悬浮轨道位置（Windows Chromium / Firefox）。
