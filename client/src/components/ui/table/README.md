# 表格家族（DataTable + EntryTable）

> 新前端唯一表格物种：`data-table/DataTable.vue`（数据展示）与 `entry-table/EntryTable.vue`（开单）两个组件共享 `core/`+`shared/` 内核。自研轻量状态内核（无 TanStack）+ 自有皮肤。演示页 `/dev/table`（route-defs.non-nav 注册，dev 走查载体）。
> 历史：legacy 双形态单组件（`legacy-client/src/components/ui/pro-table/`）已退役，冻结只读。

## 1. 什么时候用

| 场景 | 用什么 |
|---|---|
| 列表/查询展示（排序/选择/分页/固定列） | **DataTable** |
| 只读文书 / mini 表（单据详情、抽屉速览） | **DataTable 最小配置**：`:pagination="false"`（序号按需 `show-index`；配置面板入口住在序号列，`column-settings=false` 关闭后无序号列即纯表） |
| 开单明细、单据行内录入（键盘流/候选/校验标记） | **EntryTable** |
| 打印视图 | 原生 `<table>`（豁免） |

## 2. 架构分层（UI 与逻辑三层）

```
core/        L0 纯逻辑（无 Vue 无 DOM，node:test 可测）：状态内核（排序三态/选择集/
             分页切片/列序显隐宽固定）、列派生管道、持久化（zod 版本化）、selection 纯函数
shared/      L1 交互层（Vue + DOM 手势）：拖宽 rAF 内核、列工程（手柄/填充列/首启基线）、
             sticky 阴影、列配置面板（三分区 + 裸 sortablejs）、TableSummaryBar、table.css
data-table/  L2 壳：DataTable.vue + use-display-controls + DataTableInstance<Row>
entry-table/ L2 壳：EntryTable.vue + 激活格状态机 + 编辑域 + 候选层 + use-entry-lines
```

成熟库分工：floating-ui（候选层几何与逐帧跟随 `flip/shift/size + autoUpdate`）、vueuse（ResizeObserver/防抖/事件/rAF）、zod（持久化 schema）、sortablejs（面板三分区）。自研保留：状态内核、列工程、开单编辑域、键盘矩阵、基线视同空、行身份铁律。

## 3. 心智模型（五条）

1. **数据归消费方**。DataTable 整组替换；EntryTable **原位写行对象**（行对象身份是激活格归属依据，map/spread 重建即打断编辑），增删抄行经 `insert-row`/`delete-row`/`copy-row-above` emit、消费方 splice（或直接用 `use-entry-lines` 工厂）。
2. **受控可选**。sorter/selectedKeys/page/pageSize 走 v-model（prop 进 + `update:*` 出），不绑即内部自持；列宽/显隐/顺序/固定归表格自持（持久化 + `column-*-change` 外抛）。
3. **remote 开关对齐服务端流**。`remote` 时排序/分页只外抛不本地处理；`pagination={mode:'remote',total}` 只渲染分页条。total 收缩组件**自动钳页码**（页面乐观删除场景仍可接 `usePagination().clampTo`）。
4. **手势期直写 DOM、松手提交状态**（单点协议在 shared 列工程）：拖宽 rAF 跟手零跳变，静止态响应式状态是唯一事实源；拖拽帧 sticky 直写由 `onDragFrame` 钩子同层补齐。
5. **选择键恒 string 归一**（id 是不透明字符串）；**selectedKeys 随 data 自动剪枝**（remote 跳过——跨页选择靠消费方在筛选变化时清空，或批量层预检）。

## 4. 最小示例

DataTable（商品列表范式）：

```vue
<DataTable
  v-model:selected-keys="selectedKeys"
  v-model:sorter="sorter" v-model:page="page" v-model:page-size="pageSize"
  row-key="id" caption="商品列表" persistence-key="product.list"
  selectable remote :auto-baseline="false"
  :data="rows" :columns="columns"
  :pagination="{ mode: 'remote', total }"
  @row-dblclick="onRowDblclick"
/>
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

**DataTable** props：`data` / `columns: DisplayColumn<Row>[]` / `rowKey`（string 字段或 fn，缺省行下标）/ `caption` / `loading` / `empty` / `persistenceKey` / `columnSettings`（默认 true，入口住序号列）/ `autoBaseline`（默认 true）/ `sorter` / `remote` / `selectable` + `selectedKeys` / `activeRowKey`（主从联动高亮）/ `rowClass` / `pagination`（`{mode:'local'|'remote', total?, pageSize?} | false`）/ `page` / `pageSize` / `showIndex` / `summary` + `summaryLabel` + `summaryNote`。emits：`update:sorter|selectedKeys|page|pageSize`、`selectionChange`、`rowClick`、`rowDblclick`（带落点列 key，`data-col` 直读）、`columnWidthChange` / `columnVisibilityChange` / `columnOrderChange`。expose：`DataTableInstance<Row>` = `getVisibleColumns()` / `getSelectedRows()` / `clearSorter()`（ref 类型从 `data-table/instance` 导入）。

**EntryTable** props：`data` / `columns: EntryColumn<Line>[]` / `caption` / `persistenceKey` / `columnSettings` / `fixedRows`（隐藏 ⊕⊖、禁 Ctrl+D、末格不续行）/ `cellErrors`（每次传**新数组**；输入即撤、行增删全清）/ `summary` 族。emits：`activeCellChange` / `cellChange` / `insertRow` / `deleteRow` / `copyRowAbove` / 列工程三件。expose：`EntryTableInstance` = `focusCell(row, key)`。

**插槽**（两组件一致，类型化）：`#<key>`（作用域 `{ row, index }`）、`#header-<key>`（列头扩展槽，如批量涂刷入口；渲染内容自担 `flex-none`、自行 stopPropagation）。

**列模型族**（`core/column`）：`BaseColumn<Row>`（key/title/width/lockWidth/align/minWidth/fixed/slot/bleed/format/weakWhen + 面板四件 resizable/hideable/defaultHidden/movable）→ `DisplayColumn`（+sorter/sortValue/sortFn）与 `EntryColumn`（+editable/lockedWhen/placeholder/inputMode/minimalDecimal/emptyDefault/min/max/baselineBlankWhen/warnZero/warnBelow/suggest/onChange）。`key: Extract<keyof Row, string> | (string & {})`（actions 等虚拟列）；页面回调收 `Row` 全型，零断言。

**use-entry-lines**（`entry-table/use-entry-lines`）：`createLine` + `initialBlankCount` + `isFilled` 声明行模型，得 `lines / reset / insertAt / removeAt / copyAboveInto(index, assign?)`（保身份 splice）/ `ensureTailBlank`（末行录满自动追加）/ `filledIndexes / dataIndexOfFilled / cellMarks`（服务端 items.N.filledIndex → row:key 映射）。开单页只需列工厂 + suggest + 业务 computed。

## 6. 行为契约要点

- **派生列（`editable:false` + `format`）要参与基线视同空与 Ctrl+D 空行判定必须声明 `emptyDefault`**（如金额列 `emptyDefault:'0'`——isBaselineValue 数值比较 0.00===0），派生列再配 `baselineBlankWhen` 行谓词（如无效行）控制浏览留白。
- `lockWidth`：定宽硬锁——退出首启量宽链，渲染恒声明宽（用户拖宽仍优先）。有限枚举列与浮层内表格必锁（滑入动画中量宽会落盘偏窄值）。
- 排序三态 asc→desc→无；数值列（canonical 字符串）不必给 sortValue——basic 比较器对纯数字字符串按数值比；纯文本列给 `sortFn:'text'`。remote 只外抛。
- 固定列 `fixed:'left'|'right'` 必须定宽；右固定列手柄挂左缘方向取反；面板三分区拖列跨区即固定（宽度 cap 拖入即拒）；`hideable:false` 列恒显且面板偏好永不压住业务显隐（load/save 双向过滤愈合）。
- 持久化：`butler.table.v1:<persistenceKey>`，schema `{v:1, widths, order, visibility}` + zod 兜脏；固定态不持久化；列集变更换 persistence-key 版本号。
- entry 键盘流：Enter/Tab 跳格、Shift 反向、↑↓ 跨行同列、←→ 边界、Ctrl+D 抄空行、Esc 两段（先关候选再退编辑）；候选层"表格管机制消费方管内容"（`defineSuggest<Item, Row>()`），几何定位 floating-ui（上翻/钳高/逐帧跟随），滚动即关。
- 基线视同空四面同源（`isBaselineValue` 数值比较 + `baselineBlankWhen` 谓词）：浏览留白、警示豁免、编辑初值从空、候选有值判定与 Ctrl+D 空行判定。
- slot 格默认吃格内衬（与文本格同 token），贴边自理声明 `bleed: true`；display 的 slot 格内容横向裁剪（防幽灵滚动区）。

## 7. 虚拟滚动扩展点（未实现）

内核只产出行序与切片，渲染窗口化是视图层可插拔件：将来 `shared/use-virtual-rows.ts`（@tanstack/vue-virtual）+ tbody 窗口 + spacer 行即可，内核零改动。现状全部表格 remote 分页 ≤100 行/页、开单几十行、文本格纯 span——无大数据量场景不引入。

## 8. 验证

- 纯函数单测：`core/*` + 面板 `col-settings-*` + `use-entry-lines`（`pnpm --filter @butler/client test`）。
- GUI 走查：`/dev/table`（两形态 mock：排序/选择/分页/面板/拖宽；候选键盘流/Ctrl+D/标错聚焦/合计）+ 品牌页（真实消费方）。
