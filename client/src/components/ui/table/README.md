# 表格家族（DataTable + EntryTable）

> 新前端唯一表格物种：`data-table/DataTable.vue`（数据展示，自研极简内核）与 `entry-table/EntryTable.vue`（开单，沿用 `core/`+`shared/` 旧内核）。两表共用 `shared/TableScrollbars.vue` 与 `core/scrollbar.ts` 外置滚动条几何。演示页 `/dev/table`（route-defs.non-nav 注册，dev 走查载体）。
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
             use-columns.ts      列宽/显隐状态、面板派生、v2 持久化
             use-column-resize.ts pointer 捕获 + rAF 预览 + 松手提交 + 双击复位
             ColumnSettings.vue  列显隐气泡面板
             DataTable.vue       模板渲染、行事件、选择受控、边缘阴影 class
             data-table.css      自有皮肤（消费 --pt-* / --bp-* token）
entry-table/ 开单表沿用 core/ + shared/ 旧内核（状态/列几何/列工程/面板/候选/键盘流），行为见第 6 节。
shared/TableScrollbars.vue + core/scrollbar.ts：两表共用的外置滚动条（8px 槽位、thumb 拖拽、点轨跳转）。
```

## 3. 心智模型（DataTable 五条）

1. **行数据只读、当前页渲染**：`data` 就是当前页切片，不切片、不排序、不自动剪枝选择集；分页条放 ListShell `footer`（Naive 分页器 + `utils/pagination.ts` 常量），序号连续由 `start-index` 传入。
2. **列宽全部确定性像素**：`width` 缺省 120、`minWidth` 缺省 60、上限 2000；`resolveTableLayout` 是唯一几何事实源——`colgroup` 宽度、sticky 偏移、`min-width`、filler 位置与总宽同源派生；**不做 DOM 量宽、字体基线、canvas 自动量宽**。
3. **选择受控**：`selectedKeys` 进、`update:selectedKeys` 出；不传即未选中；表头复选框只切换**当前页行 key**（含半选态）；跨页保留与清理归页面。
4. **列宽/显隐归表格并持久化 v2**：`butler.table.v2:<persistenceKey>` 只存 `{v:2,widths,visibility}`；拖宽松手、显隐切换、重置同步落盘；固定态来自列声明，不持久化。
5. **滚动单容器 + 外置滚动条**：`.pt-wrap` 原生滚动（wheel/键盘/触摸/焦点）并隐藏原生滚动条视觉；`.pt-scrollbars` 在 8px 常驻槽位画纵横轨道与 thumb；边缘阴影只看滚动容器 class（`is-scrolled-x` / `is-scroll-end-x`）；拖宽改状态，不直接写 DOM，sticky 偏移自动跟随。
6. **slot 与行事件**：`#<key>` 作用域 `{ row, index }`，默认吃格内衬；`bleed` 已取消，贴边内容由页面自担并补内衬；插槽按钮点击自行 `@click.stop`（文档明确约定，勾选列已内置阻止冒泡）；`rowKey` 必填且统一拼成 string。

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

**DataTable props**：`data: readonly Row[]` / `columns: DataTableColumn<Row>[]` / `rowKey`（必填：字段名字符串或函数，结果统一 string） / `caption` / `loading` / `empty` / `height: 'fill' | 'auto'`（默认 `fill`，填满父容器并内部纵横滚动；`auto` 按内容高度、无纵向滚动、仅横向滚动） / `selectable` / `selectedKeys`（受控，可 `v-model:selected-keys`） / `activeRowKey`（主从联动高亮） / `rowClass` / `showIndex` / `startIndex`（默认 1） / `columnSettings`（默认 true，入口住序号列；`columns` 为空时不显示序号列） / `persistenceKey`。

**DataTable emits**：`update:selectedKeys(keys)` / `rowClick(row, index)` / `rowDblclick(row, index, columnKey)`（列 key 从 `data-col` 读取，非数据格为 `undefined`）。

**DataTable slots**：`#<key>`（`{ row, index }`）。

**DataTable expose**：`DataTableInstance` = `getVisibleColumns(): { key; title }[]`（按渲染顺序，给导出可见列） / `scrollToTop()`。

**DataTable 列模型** `DataTableColumn<Row>`：`key` / `title` / `width`（px，缺省 120） / `minWidth`（拖宽下限，缺省 60） / `align` / `fixed: 'left' | 'right'` / `slot` / `format(row)` / `resizable`（数据列默认 true） / `hideable`（默认 true；`false` 恒显且不进可关闭项） / `defaultHidden`。没有排序、分页、汇总、`lockWidth`、`weakWhen` 等字段。

**DataTable 已移除能力**：排序、表内分页/远程分页、汇总条、首启自动量宽基线、`lockWidth`、列拖拽排序与面板改固定、列头扩展槽、`weakWhen`、`bleed`。列表汇总用页面级 `TableSummaryBar`（数据来自服务端），分页用 ListShell footer，导出用 `getVisibleColumns()`。

**EntryTable props**：`data` / `columns: EntryColumn<Line>[]` / `caption` / `persistenceKey` / `columnSettings` / `fixedRows`（隐藏 ⊕⊖、禁 Ctrl+D、末格不续行）/ `cellErrors`（每次传**新数组**；输入即撤、行增删全清）/ `summary` 族 / `height` / `maxHeight`。emits：`activeCellChange` / `cellChange` / `insertRow` / `deleteRow` / `copyRowAbove` / 列工程三件。expose：`EntryTableInstance` = `focusCell(row, key)`。

**EntryTable 插槽**：`#<key>`（作用域 `{ row, index }`）与 `#header-<key>`（列头扩展槽，渲染内容自担 `flex-none`、自行 stopPropagation）。

**列模型族**：DataTable 用 `data-table/types.ts` 的 `DataTableColumn`；EntryTable 仍用 `core/column.ts` 的 `BaseColumn`/`EntryColumn`（`editable/lockedWhen/placeholder/inputMode/minimalDecimal/emptyDefault/min/max/baselineBlankWhen/warnZero/warnBelow/suggest/onChange`）与 `defineSuggest`。

**use-entry-lines**（`entry-table/use-entry-lines`）：`createLine` + `initialBlankCount` + `isFilled` 声明行模型，得 `lines / reset / insertAt / removeAt / copyAboveInto(index, assign?)`（保身份 splice）/ `ensureTailBlank`（末行录满自动追加）/ `filledIndexes / dataIndexOfFilled / cellMarks`（服务端 items.N.filledIndex → row:key 映射）。

## 6. 行为契约要点

- **DataTable 布局**：列按 `fixed:'left'` → 中间列 → `fixed:'right'` 分区渲染（各自保留声明顺序）；勾选列（40px）与序号列（60px）恒左粘；filler 列在右固定区之前（无右固定则末尾）吸收容器剩余宽度；表格 `width:100%; min-width:总列宽` 纯 CSS，不量 DOM。
- **DataTable 粘性**：`thead th` sticky top；左/右固定列 sticky 偏移由累计宽度纯函数算出，拖宽实时跟随；固定列边缘阴影由 `is-scrolled-x` / `is-scroll-end-x` 驱动；hover/选中/激活行底色由 `tr` 上的 `--pt-row-bg` 下发给普通/固定/filler 格。
- **DataTable 拖宽**：pointer 捕获 + rAF 预览，松手提交写 v2 存储；`pointercancel`/卸载回滚预览不提交；右固定列手柄在左缘且方向取反；双击手柄清除持久化宽度回到声明值；无自动量宽、无邻列联动。
- **DataTable 显隐面板**：复选框列表 + 重置；`hideable:false` 锁死；至少保留一列可见；`defaultHidden` 默认隐藏；隐藏列不参与渲染/偏移/总宽；重置清空 v2 存储并回声明态。
- **DataTable 持久化清洗**：读取 zod 校验失败回退默认；未知 key 丢弃、宽度取整钳制、非 `hideable` 列忽略偏好；全隐藏时回退到首列规则（`hideable:false` 恒显优先）。
- **DataTable 高度契约**：`height="fill"`（默认）根 `height:100%`，父容器必须给出确定高度（ListShell 内容区 `flex-1 min-h-0` 链）；`height="auto"` 按内容撑开，无纵向滚动、纵向轨道隐藏、横向仍走外置滚动条；空态/loading 在 fill 下覆盖表体区，在 auto 下以静态区块位于表头下方。
- **DataTable 状态**：loading 保留旧行并覆盖遮罩；空数据且非 loading 显示空态；行 key 缺失或为空在 dev 报 `console.error` 并退回下标（生产兜底）；列 key 重复在 dev 报错一次。无自定义 ARIA/role，仅保留 `caption`（sr-only）与 `<th>` 语义。
- **EntryTable 既有契约**（未改动）：派生列 `emptyDefault` / `baselineBlankWhen` 基线视同空四面同源；`lockWidth` 定宽硬锁；排序/面板/固定列/滚动/持久化 v1 等沿用 `core/`+`shared/` 旧实现；高度默认 `auto`，`maxHeight`/`height` 控上限；entry 键盘流 Enter/Tab 跳格、Shift 反向、↑↓ 跨行同列、←→ 边界、Ctrl+D 抄空行、Esc 两段；候选层浮层定位/逐帧跟随/滚动即关；slot 格默认吃格内衬，`bleed:true` 贴边自理。

## 7. 虚拟滚动扩展点（未实现）

现状全部列表 remote 分页每页上限取契约常量 `PAGE_SIZE_MAX`，导出全量走分页拉取不渲染；开单几十行；无大数据量场景，不引入虚拟滚动。后续如需窗口化，应在 DataTable 视图层加 tbody 切片 + spacer 行，纯函数几何/选择层无需改动。

## 8. 验证

- 纯函数单测：`data-table/*.test.ts`（列几何/持久化/选择/拖宽钳制）+ 既有 `core/*.test.ts`、`shared/col-settings-*.test.ts`、`use-entry-lines` 等 EntryTable 测试（`pnpm --filter @butler/client test`）。
- GUI 走查：`/dev/table`（DataTable 填充/自动高度、固定左右列、拖宽与持久化、显隐面板与重置、选择全选/半选、行点击/双击/激活、插槽点击不冒泡、loading/空态、横向滚动条；EntryTable 键盘流/标错/合计）+ 品牌页（真实列表消费方，固定操作列/远程数据/双击编辑）；跨引擎核对原生滚动条隐藏与轨道占位（Windows Chromium / Firefox）。
