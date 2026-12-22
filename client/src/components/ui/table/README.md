# 表格家族（DataTable + EntryTable）

> 新前端唯一表格物种：`data-table/DataTable.vue`（数据展示，自研极简内核）与 `entry-table/EntryTable.vue`（开单，单向数据流 + 单输入框编辑会话 + 稳定 rowKey）。两表共用 `shared/TableScrollbars.vue` 与 `shared/scrollbar.ts` 滚动条组件/几何、`data-table` 的列几何/拖宽/主题变量；DataTable 默认悬浮覆盖式滚动条，可选 `scrollbarMode="strip"` 让纵横两轴同时切为与 EntryTable 同款的 10px 独立外槽（单开关不混用两轴模式）；EntryTable 纵横都用 `mode="strip"` 独立滚动条（10px 拇指）。演示页 `/dev/table`（route-manifest 以 `kind: 'hidden'` 注册，dev 走查载体）。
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
             metrics.ts    行高/表头高/单元格左右内边距归一与钳制（纯函数可测）
             use-columns.ts      列宽/显隐状态、面板派生、v2 持久化
             use-column-resize.ts pointer 捕获 + rAF 预览 + 松手提交 + 双击复位
             ColumnSettings.vue  列显隐气泡面板
             DataTable.vue       模板渲染、行事件（含 rowHover）、选择受控、Naive 空态/加载（`#empty` 可替换）
             data-table.css      视觉规则（只消费 Naive 主题变量，零颜色字面量）
entry-table/ 开单表（单向数据流，表不修改 rows）：
             types.ts           EntryColumn / EntrySuggestConfig / EntryCellError / EntryActiveCell
             cell-value.ts      读值/显示文本/空行判定/金额清洗与提交归一化/警示与锁定（纯函数）
             editor-state.ts    编辑会话 reducer：打开/输入/输入法组合/提交/取消（纯函数）
             navigation.ts      键盘动作解析与跨格导航（含左右边界跨格、跳过只读/锁定列；纯函数）
             errors.ts          rowKey+key 错误映射与编辑即撤（纯函数）
             width-storage.ts   列宽持久化 `butler.entry-table.v1:<key>`（zod 校验）
             use-suggest.ts     候选请求状态机（达到最小长度立即开层并清空旧结果、防抖只延迟发包、同步结果单轮落袋、序号防串、到达即选、滚动关闭、滚动请求与 hover 高亮解耦、多选集合/确认）
             EntryTable.vue     布局/活动格/单输入框编辑/行操作/列宽拖拽/候选/滚动条编排
             SuggestLayer.vue   候选浮层定位与渲染（表格态复用 DataTable，小列表分支保留；suggest-layer.css / highlight.ts）
             suggest-config.ts  候选表格/列表唯一尺寸与滚动关系配置 + 归一校验（纯函数可测）
             suggest-columns.ts 候选列映射与持久化键生成（纯函数可测）
             suggest-scroll.ts  候选表格键盘滚动整数行步进（纯函数可测）
             use-entry-lines.ts 稳定 key 的行操作 API
shared/TableScrollbars.vue + shared/scrollbar.ts：两表共用的滚动条组件（thumb 拖拽、点轨跳转；`mode="overlay"|"strip"`、`axis="both"|"vertical"|"horizontal"`；布局/颜色由根节点 CSS 变量驱动）。
shared/TableSummaryBar.vue + summary-types.ts：表外合计条（纯展示）。
shared/ColumnSettings.vue + column-settings-types.ts：两表共用的「展示列」面板（纯展示组件：`columns`/`canReset` 入、`toggle`/`reset` 出、禁用规则与至少一列可见保护；可选 `#trigger` 槽位替换默认齿轮/图标，页面自持显隐状态）。
data-table/ 同时提供 EntryTable 复用的 `columns.ts` 确定性列几何、`theme.ts` Naive 变量、`resize.ts` 拖宽钳制、`use-column-resize.ts` 拖拽引擎。
```

## 3. 心智模型（DataTable 八条）

1. **行数据只读、当前页渲染**：`data` 就是当前页切片，不切片、不排序、不自动剪枝选择集；分页条放 ListShell `footer`（Naive 分页器 + `utils/pagination.ts` 常量），序号连续由 `start-index` 传入。已应用查询参数（页码/每页条数/筛选）变化时页面调 `scrollToTop()` 回顶部；同页原地刷新、编辑/启停、切页签恢复不回顶；新建成功回第 1 页时需显式回顶。
2. **列宽全部确定性像素**：`width` 缺省 120、`minWidth` 缺省 60、上限 2000；`resolveTableLayout` 是唯一几何事实源——`colgroup` 宽度、sticky 偏移、`min-width`、filler 位置与总宽同源派生；**不做 DOM 量宽、字体基线、canvas 自动量宽**。
3. **选择受控**：`selectedKeys` 进、`update:selectedKeys` 出；不传即未选中；表头复选框只切换**当前页行 key**（含半选态）；跨页保留与清理归页面。
4. **列宽/显隐归表格并持久化 v2**：`butler.table.v2:<persistenceKey>` 存 `{v:2,widths,visibility,flexOverrides}`（旧数据无 `flexOverrides` 按空兼容）；普通列拖宽/显隐/重置写 `widths`/`visibility`，flex 列拖宽写 `flexOverrides`、双击删 override 回 flex、重置清三组；固定态来自列声明，不持久化。
5. **表格几何声明式（Naive 变量 + 固定行高）**：`theme.ts` 运行时从公共 `lightTheme.DataTable`/`Scrollbar` + 项目 `naiveThemeOverrides.common` 解析颜色/圆角/字号 CSS 变量，样式表只消费变量；边框/背景/hover/圆角/固定列阴影/拖宽手柄/空态/加载/滚动条与 Naive 同源。配置按列表用法固定：无外框（贴 ListShell 白面）、默认 single-line 无竖线（`grid-lines` 可开启 1px 全网格竖线，默认关）、保留末行底线；**纵向几何由表格族统一固定**：默认表头与数据行同高 **44px**（`--pt-row-h` 行高、`--pt-head-h` 表头高，`headerHeight` 缺省跟随 `rowHeight`；`box-sizing: border-box` 含 1px 底线）、单元格水平内边距默认 12px（`--pt-cell-pad-x`，可由 `cellPaddingX` 覆盖）、内文 14px / **21px 整数行高**（`--pt-table-line-height`），内容通过 `height:100% + flex 居中` 对齐；普通文本格单行省略不换行，空文本/空行/slot-only 行与普通行高度完全一致；slot 内容必须在行高内垂直居中、超出裁切，不允许撑高行（`td` 不设 `overflow:hidden`，裁剪统一由 `box-sizing:border-box` 的 `.pt-cell-inner` 负责，避免裁掉伸出边界的固定列边缘阴影伪元素）；表头高度与行高同源纯 CSS 声明，无 DOM 量高、无表头 ResizeObserver 回写；`rowHeight`/`headerHeight`（24~160）与 `cellPaddingX`（0~48）经 `metrics.ts` 归一、取整、非法值回默认后以内联 CSS 变量下发。
6. **滚动单容器 + 悬浮滚动条**：`.pt-wrap` 全宽原生滚动（wheel/键盘/触摸/焦点）并隐藏原生滚动条视觉；不再预留槽位，表头/行/hover/选中背景通栏到边；`.pt-scrollbars` 按 Naive Scrollbar 变量画 5px 透明轨 + 4px 圆角 thumb，`trigger="hover"`（鼠标进入 `.pt-body` 显示、离开 0.2s 淡出、拖拽/点轨期间保持显示，隐藏时轨道 `pointer-events:none`），纵向从表头下沿起；保留 thumb 拖拽与点轨跳转；边缘阴影只看滚动容器 class（`is-scrolled-x` / `is-scroll-end-x`），与滚动条显隐共用 1px 有效溢出阈值（`resolveScrollEdges` / `SCROLL_OVERFLOW_EPSILON` 单源），并在布局总宽变化时同步刷新；拖宽改状态，不直接写 DOM，sticky 偏移自动跟随。EntryTable 纵横均走 `mode="strip"` 独立滚动条（见 EntryTable 契约）。纵向/横向滚动位置由组件内存快照跨 KeepAlive 激活恢复（不在失活后读已移出文档的 DOM）：激活后立即同步写回，布局未就绪时才用 `nextTick` + 一帧 rAF 做有限重试，并同步刷新常驻滚动条；`scrollToTop()` 清纵向、保留横向并取消待恢复任务；页签刷新/关闭重挂新实例从左上角开始。滚动容器视口高度变化（如 strip 模式横向槽出现/消失）时，仅当变更前处于纵向底部才重贴底部，否则保持原 scrollTop；内容高度变化不触发贴底。
7. **slot 与行事件**：`#<key>` 作用域 `{ row, index }`，格内衬来自 Naive `tdPadding`；`#empty` 为保留槽位（无作用域，替换默认空态 `n-empty`），列的 `slot` 不可取 `empty`；`bleed` 已取消，贴边内容由页面自担；插槽按钮点击自行 `@click.stop`（勾选列已内置阻止冒泡）；`rowKey` 必填且统一拼成 string；行 hover 由 `rowHover(row, index)` 外抛。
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
  :rows="lines" :columns="lineColumns"
  :cell-errors="cellErrors" :summary="totals"
  @cell-change="onCellChange"
  @insert-row="({ afterRowKey }) => lineOps.insertBelow(afterRowKey)"
  @delete-row="({ rowKey }) => lineOps.remove(rowKey)"
  @copy-row-above="({ rowKey }) => lineOps.copyAboveInto(rowKey)"
/>
```

## 5. API 速览

**DataTable props**：`data: readonly Row[]` / `columns: DataTableColumn<Row>[]` / `rowKey`（必填：字段名字符串或函数，结果统一 string） / `caption` / `loading` / `empty` / `height: 'fill' | 'auto'`（默认 `fill`，填满父容器并内部纵横滚动；`auto` 按内容高度、无纵向滚动、仅横向滚动） / `rowHeight`（默认 44，经 `metrics.ts` 钳制 24~160 取整） / `headerHeight`（缺省跟随 `rowHeight`） / `cellPaddingX`（默认 12，经 `metrics.ts` 钳制 0~48 取整）/ `scrollbarMode`（`overlay` 默认悬浮覆盖；`strip` 纵横双轴独立外槽）/ `scrollbarSize`（外槽滚动条厚度，缺省继承主题）/ `scrollbarGutter`（外槽边距，缺省 7）/ `scrollbarRadius`（滑块圆角）/ `selectable` / `selectedKeys`（受控，可 `v-model:selected-keys`） / `activeRowKey`（主从联动高亮） / `rowClass` / `showIndex` / `startIndex`（默认 1） / `cellHighlight`（默认 false，点击数据格描框；不影响 `cellClick`） / `gridLines`（默认 false，1px 全网格竖线；不画填充列与外框） / `bordered`（默认 false，表格最外圈 1px 边框 + Naive 圆角；默认无外框贴 ListShell 白面） / `columnSettings`（默认 true，入口住序号列；`columns` 为空时不显示序号列） / `persistenceKey`。

**DataTable emits**：`update:selectedKeys(keys)` / `rowClick(row, index)` / `rowHover(row, index)` / `rowDblclick(row, index, columnKey)`（列 key 从 `data-col` 读取，非数据格为 `undefined`） / `cellClick(row, index, columnKey)`（仅数据格、非交互控件点击，先更新高亮再外抛） / `horizontalOverflowChange(overflow)`（`scrollbarMode="strip"` 下横向溢出状态，供外部槽高预算）。

**DataTable slots**：`#<key>`（`{ row, index }`） / `#empty`（无作用域，替换默认空态内容）。

**DataTable expose**：`DataTableInstance` = `getVisibleColumns(): { key; title }[]`（按渲染顺序，给导出可见列） / `scrollToTop()` / `clearActiveCell()` / `resetWidths()`（清空 widths + flexOverrides、保留显隐，供页面独立「重置列宽」入口）。

**DataTable 列模型** `DataTableColumn<Row>`：`key` / `title` / `width`（px，缺省 120） / `minWidth`（拖宽下限，缺省 60） / `flex`（正整数权重；只允许非固定且未声明 `width` 的数据列，声明冲突时开发环境报错并让 `width`/`fixed` 优先；`minWidth` 为下限，无 2000 上限） / `align` / `fixed: 'left' | 'right'` / `slot` / `format(row)` / `resizable`（数据列默认 true；flex 列同样可拖拽） / `hideable`（默认 true；`false` 恒显且不进可关闭项） / `defaultHidden`。没有排序、分页、汇总、`lockWidth`、`weakWhen` 等字段。

**DataTable 已移除能力**：排序、表内分页/远程分页、汇总条、首启自动量宽基线、`lockWidth`、列拖拽排序与面板改固定、列头扩展槽、`weakWhen`、`bleed`。列表汇总用页面级 `TableSummaryBar`（数据来自服务端），分页用 ListShell footer，导出用 `getVisibleColumns()`。

**EntryTable props**：`rows`（父级数据，组件只读）/ `rowKey`（缺省 `'key'`，字段名或函数，统一 string）/ `columns: EntryColumn<Line>[]` / `caption` / `persistenceKey`（仅持久化列宽）/ `cellErrors: EntryCellError[]`（`{ rowKey, key, message? }`，每次传**新数组**重置撤销态）/ `summary` 族 / `height: 'auto' | 'fill'`（默认 auto）/ `maxHeight`（auto 时限制表体高度）/ `readOnly`。
**EntryTable emits**：`cellChange({ rowKey, key, value, source: 'input' | 'commit' | 'cancel' })` / `activeCellChange(cell | null)` / `insertRow({ afterRowKey })` / `deleteRow({ rowKey })` / `copyRowAbove({ rowKey })`。
**EntryTable expose**：`EntryTableInstance` = `focusCell(rowKey, key)` / `clearActive()` / `resetWidths()`（清空 widths + flexOverrides 并删除 Entry 宽度存储 key，保留页面显隐状态）。
**EntryTable 插槽**：`#<key>`（作用域 `{ row, index, rowKey }`，slot 列只读不参与导航）与 `#header-<key>`（列头扩展槽，如批量涂刷器，自担 `flex-none` 与 stopPropagation）；`#lead`（序号列表头居中插槽，页面可放共享 `ColumnSettings` 或自定义触发按钮；不传保持空白；显隐状态与面板触发图标由页面决定，EntryTable 不持显隐状态）。

**EntryColumn<Line>**（`entry-table/types.ts`，继承 DataTable 列字段）：`key` / `title` / `width` / `minWidth` / `align` / `fixed`（声明式） / `slot` / `resizable`（默认 true） / `editable`（默认 true；slot 恒只读）/ `inputMode: 'text' | 'decimal'` / `placeholder` / `minimalDecimal` / `emptyDefault` / `min` / `max` / `blankWhen(row)` / `warnZero` / `warnBelow(row)` / `lockedWhen(row)` / `lockedHint` / `suggest`（`defineSuggest`）。无 `lockWidth`、`bleed`、`weakWhen`、`baselineBlankWhen`、`onChange`（重算统一走 `cellChange`）；`lockedWhen` 且带 `suggest` 为重选模式（可激活、输入只写草稿、选中才回填）。

**use-entry-lines**（`entry-table/use-entry-lines`）：`createLine` + `initialBlankCount` + `isFilled` + 可选 `isBlank` / `rowKeyField` 声明行模型，得 `lines / reset / insertBelow(rowKey)`（返回新 key）/ `insertAtEnd / insertAt / remove(rowKey) / removeAt / copyAboveInto(rowKey, assign?)`（保目标 key）/ `setCell(rowKey, key, value)`（写入并自动 `ensureTailBlank`）/ `ensureTailBlank` / `filledIndexes / filledRowKeys / dataIndexOfFilled / cellMarks`（filledIndex → `{ rowKey, key, message }`）。

## 6. 行为契约要点

- **DataTable 布局**：列按 `fixed:'left'` → 中间列 → `fixed:'right'` 分区渲染（各自保留声明顺序）；勾选列（40px）与序号列（60px）恒左粘；无 flex 列时 filler 列在右固定区之前（无右固定则末尾）吸收容器剩余宽度，表格 `width:100%; min-width:总列宽` 纯 CSS，不量内容。有合法 flex 列时：`availableWidth` 取 `wrapEl.clientWidth`（ResizeObserver 监听，只量容器），扣除 lead 与固定列后用纯整数水位法分配剩余宽度（`minWidth` 触底列循环钳制后重分，整数余数按小数余数从大到小逐列 +1，并列按声明顺序），总宽精确等于容器或 `fixed + ΣminWidth`（溢出横向滚动）；filler 仍保留吸收 CSS 亚像素；无可用宽度（未挂载/0）时 flex 列回退各自 `minWidth`；无 flex 列时 `availableWidth` 对结果零影响。flex 列声明与 `width`/`fixed` 冲突或非法值时开发环境只报错一次并确定性回退（`width`/`fixed` 优先，非法按普通列）。
- **DataTable Naive 视觉**：外框不加 border/radius（通栏贴 ListShell 白面，`Brand` 外层不再加 `p-3`）；表头 `thColor/thTextColor/500 字重`、行 `tdColor/tdTextColor`、hover `tdColorHover`、1px `borderColor` 行线，全部来自 `theme.ts` 变量；`data-table.css` 不写颜色字面量，`theme.test.ts` 守卫变量与 Naive 解析同值且 CSS 零颜色字面量。选中/激活行底色沿用项目 `--bp-primary-bg`（用户裁决保留当前色）。拖宽手柄、固定列边缘阴影（`boxShadowBefore/After`）按 Naive 原值；空态用 `n-empty`、加载用 `n-spin` + `opacityLoading`。
- **DataTable 粘性**：`thead th` sticky top；左/右固定列 sticky 偏移由累计宽度纯函数算出，拖宽实时跟随；固定列边缘阴影由 `is-scrolled-x` / `is-scroll-end-x` 驱动；hover/选中/激活行底色由 `tr` 上的 `--pt-row-bg` 下发给普通/固定/filler 格。表头高度消费 `--pt-head-h`、数据行消费 `--pt-row-h`（默认两者同为 44px；纵向轨道起点/空态/加载上沿/滚动留白都消费 `--pt-head-h`）。
- **DataTable 滚动条**：默认无槽位覆盖式——`.pt-wrap` 全宽滚动，`TableScrollbars` 使用 Naive Scrollbar 变量（宽/高 5px、圆角 4px、色 `rgba(0,0,0,.25)/.4`、透明轨、纵向 inset `2/4/2`、横向 `2/2/4`），`trigger="hover"`：鼠标进入 `.pt-body` 显示、离开 0.2s 淡出、拖拽/点轨期间保持显示，隐藏时轨道 `pointer-events:none`；纵向轨迹从表头下沿起、不盖表头；无布局占位故无槽位色差，也无滚动条显隐抖动；`.pt-scrollbars` 固定 `--pt-z-scroll: 4`（高于固定列/表头 1/2/3、低于 loading 遮罩 5），否则悬浮 thumb 会被 sticky 固定列/表头盖住。`auto` 高度模式隐藏纵向轨道，横向仍悬浮在底部内边距区。EntryTable 纵向同为 hover 悬浮，横向改用 `mode="strip"` 独立底条（见 EntryTable 契约）。
- **DataTable 双轴外槽模式（`scrollbarMode="strip"`）**：`scrollbarSize`/`scrollbarGutter`/`scrollbarRadius` 经 CSS 变量注入；`.pt-body` → `.pt-main`（`.pt-viewport` + 固定右竖槽 `.pt-vstrip-lane`）→ 底部横槽，纵/横均复用 `TableScrollbars mode="strip"`（10px 拇指、槽宽/高 = `scrollbarSize + scrollbarGutter`，Suggest 默认 17px），`trigger` 常显、拖拽/点轨同 EntryTable；**竖向槽宽度固定预留**（即使无纵向溢出也保留 17px 空白槽，避免固定列因滚动条出现/消失导致 wrap 宽度变化、诱发横向溢出反馈环）；**底部横槽仅在 `totalWidth > availableWidth` 时出现**（只改高度不改宽度，无循环），并 emit `horizontalOverflowChange` 供 Suggest 调整高度预算；`TableScrollbars` 竖向槽表头占位/轨道起点改用 `--pt-head-h` 优先（回落 `--pt-row-h`），适配表头 40/行高 44 不同高；竖向 lane 顶部分区沿用 `--n-th-color`/`--n-td-color`/`--n-border-color` 主题变量；overlay 分支 DOM/CSS 保持原样。
- **DataTable 拖宽**：pointer 捕获 + rAF 预览，松手提交；普通固定列提交写 v2 `widths`；flex 列可拖拽，拖动期间按预览宽度退出 flex 池（其余 flex 列实时重分），松手且位移 ≥1px 写 v2 `flexOverrides`（该列转固定宽，其余 flex 列重分）；`pointercancel`/卸载回滚预览不提交；右固定列手柄在左缘且方向取反；双击手柄时 flex 列删除自身 `flexOverrides` 回到 flex，普通列删除 `widths[key]` 回到声明宽度/default 120；列设置「重置」只重置显隐；需要全局恢复宽度时页面显式调 `resetWidths()`（只清 `widths` + `flexOverrides`，不动显隐）；无自动量宽、无邻列联动。flex 列禁止与 `fixed` 同声明，故 sticky 偏移只由固定列自身宽度决定。手柄贴列边界缝（普通列 `right:0`、右固定列 `left:0`，热区 8px 不越界、与标题内容框留 4px 间隔），不占用/绘制在表头 `padding` 内部；指示线贴在边界上；指示线宽度按 `devicePixelRatio` 对齐整数设备像素（`--pt-resize-line-width = round(2*dpr)/dpr`，`resize` 同步 zoom），避免非整数 DPR 下有的柄粗有的柄细。
- **展示列面板（shared/ColumnSettings）与重置语义**：共享面板只负责 UI（「展示列」标题、复选框、`hideable:false` 禁用与业务控制提示、最后一列可见保护、`#trigger` 可替换默认齿轮图标）；DataTable 内置入口住序号列表头，EntryTable 页面经 `#lead` 插槽自行挂载并自持显隐状态。**锁定规则**：`hideable:false` 恒显；至少保留一列可见；`defaultHidden` 默认隐藏；隐藏列不参与渲染/偏移/总宽。**重置语义**：面板「重置」只恢复列显隐到声明默认（DataTable 清 `visibility` 保留 `widths`/`flexOverrides`；EntryTable 页面重置自己的可见列状态），`canReset` 只看显隐是否偏离默认；widths/flexOverrides 的复位只走双击手柄或显式 `resetWidths()`。
- **DataTable 持久化清洗**：`butler.table.v2:<key>` 存 `{v:2,widths,visibility,flexOverrides?}`，旧数据无 `flexOverrides` 按空加载；读取/保存时 zod 校验失败回退默认；未知 key 丢弃、宽度取整钳制、非 `hideable` 列忽略偏好；普通列只保留 `widths`、flex 列只保留 `flexOverrides`（flex 列残留 `widths` 与非 flex 列残留 override 均清洗，避免改声明后旧值复活）；显隐只存相对声明默认的差异（隐藏默认显示列记 `false`、显示 `defaultHidden` 列记 `true`；隐藏后再显示回默认即清空该 override，防止旧值在默认变更后复活），读取与保存前归一化；全隐藏时回退到首列规则（`hideable:false` 恒显优先）；`columns` 声明变化时监听并即时清理错位宽度；保存时若三组状态都为空则删除存储 key。
- **DataTable 高度契约**：`height="fill"`（默认）根 `height:100%`，父容器必须给出确定高度（ListShell 内容区 `flex-1 min-h-0` 链）；`height="auto"` 按内容撑开，无纵向滚动、纵向轨道隐藏、横向仍走悬浮滚动条；空态/loading 在 fill 下覆盖表体区，在 auto 下以静态区块位于表头下方。
- **DataTable 状态**：loading 保留旧行并将表格内容降为 `opacityLoading`（pointer-events none）；空数据且非 loading 显示 `n-empty`；行 key 缺失或为空在 dev 报 `console.error` 并退回下标（生产兜底）；列 key 重复在 dev 报错一次。无自定义 ARIA/role，仅保留 `caption`（sr-only）与 `<th>` 语义。普通文本格默认单行（`white-space: nowrap` + `overflow: hidden` + `text-overflow: ellipsis`），超出列宽出省略号；`title` 挂在按内容宽度收缩的 `.pt-text` 上，只有指针落在文字本体才出原生提示，单元格空白/内边距区不触发；对齐仍由单元格 `justify-content` 控制。表头标题同样单行省略并挂 `title`，水平对齐继续跟随列 `align`（不强制居中），左右 `padding` 对称且不被拖宽手柄占用。
- **DataTable 单元格描框**：`cell-highlight` 默认 false；开启后 `.pt-cell.is-cell-active` 用 `box-shadow: inset 0 0 0 var(--pt-cell-active-ring-width) var(--n-th-icon-color-active)`（品牌主色即 `--bp-primary` 同源；1px 视觉、宽度 `snappedLineWidth(dpr, 1)` 对齐整数设备像素），不加底色、不改列宽行高、即时出现；`button/a/input/textarea/select/label/[role=button]/[contenteditable]` 点击不激活且不触发 `cellClick`；高亮格内交互控件点击保持高亮；全局监听只在“开关开启且有高亮”时挂载并在关闭/清除/卸载时移除。
- **DataTable 网格线**：`grid-lines` 默认 false；开启时根节点 `is-grid-lines`，按 `resolveGridBorders` 给真实列边界画 `--pt-grid-line-width`（DPR 对齐 1px）`--n-border-color` 竖线：非右固定列右缘（最后一列非右固定列除外）、右固定列左缘、filler 不画；外框仍由 ListShell 负责；不改列几何与 sticky 偏移。
- **DataTable 外框**：`bordered` 默认 false；开启时根节点 `is-bordered`，`.pt-body` 加 `--pt-border-line-width`（DPR 对齐 1px）`--n-border-color` 边框 + `--n-border-radius` 圆角，`overflow: hidden` 裁切表头/四角；与 `grid-lines` 独立可叠加；默认关闭（贴 ListShell 白面）。
- **EntryTable 数据流与身份**：`rows` 只读，表不修改行对象；输入/提交/取消只发 `cellChange`，由页面写入并重算（`useEntryLines.setCell` 为标准入口）。活动格、编辑会话、候选请求、错误、待处理焦点全部按稳定 `rowKey` 寻址；行/列消失或不再可编辑时确定性地清空活动格（`activeCellChange(null)`），不做隐式跳格。
- **EntryTable 编辑会话**：全表唯一 `<input>` 挂在当前活动格内；打开时记录原始快照并全选；输入阶段只清洗字符（decimal 用金额清洗、非负下限禁负号），提交时按 `emptyDefault/min/max/precision/minimalDecimal` 归一化；输入法组合期间不提交/不触发候选；切换/提交/取消走同一幂等收口并以 session token 忽略旧输入框迟到的 blur/input；`Esc` 先关候选再取消并还原原始值；`lockedWhen + suggest` 重选模式不写行、取消/失焦显示原值，只有 `onPick` 才回填；点击外部/滚动条/候选外区域提交并清活动格。
- **EntryTable 键盘流**：Enter 提交并进下一可编辑格（行尾跨下一行，整表末格发 `insertRow` 并在新行到达后聚焦首可编辑列）；Tab/Shift+Tab 前后移动（末格不追加）；↑↓ 同列跨行跳过不可编辑/锁定行；←→ 在光标边界或存在选区时跨格（Shift 不跨格）；Ctrl/Cmd+D 仅当前行为空行时发 `copyRowAbove` 并重开当前格；输入法组合中与 Alt 组合忽略；候选打开时 ↑↓ 选候选、Enter/Tab 选中（加载中按 Enter 等结果到达选首条、空结果按方向前进）。
- **EntryTable 列宽/flex/持久化**：列宽声明式像素 + `useColumnResize` 拖拽（pointer 捕获 + rAF 预览 + 松手提交 + 双击复位），运行时宽度状态驱动 `resolveTableLayout` 几何/sticky 偏移与 DPR 对齐；flex 语义与 DataTable 完全同源——`availableWidth` 取 `wrapEl.clientWidth`（EntryTable 竖向独立滚动条显隐会改变 `wrap` 宽，经 ResizeObserver 单向重排；固定 36px 行高不换行，不形成抖动环），有 flex 列时按权重水位分配剩余宽度并保留 filler 吸收亚像素，无 flex 列时行为与旧版一致；flex 列可拖拽，松手写 `flexOverrides` 转固定宽，其余 flex 列重分；双击 flex 列删 override 回 flex，双击普通列删 `widths[key]` 回声明/default 120。持久化在 `butler.entry-table.v1:<persistenceKey>` 存 `{ v: 1, widths, flexOverrides? }`，旧数据缺省为空；读取/保存按当前 `columns` 分流清洗（已知普通列留 `widths`、已知 flex 列留 `flexOverrides`，未知动态列两表都保留，避免开票列开关暂隐后丢状态），非法值丢弃并按 `minWidth` 钳制；列声明在 flex/固定间切换时监听清理旧状态。列显隐与顺序由页面直接增删 `columns`（无内置列设置状态/面板；要展示列面板时在 `#lead` 槽位挂共享 `ColumnSettings` 并自持显隐状态，不触碰列宽/flex override；`resetWidths()` 只清宽度状态并删除存储 key）。
- **EntryTable 滚动条**：视觉与 DataTable 同源（同一组件/Naive 变量/thumb 行为），行为区分——横向与纵向都用 `TableScrollbars mode="strip"` 独立滚动条：横向占表体底部条（`axis="horizontal"`，溢出才显示、不覆盖单元格/行），纵向占右侧独立条（`axis="vertical"`，溢出才显示、表头下方起轨、不覆盖单元格/滚动时不抢焦点）；拇指与轨道厚 10px、条宽/高 `bar+7px`（含 1px 分隔线），比 Naive 5px 悬浮条更易拖拽。`.pt-wrap` 隐藏原生滚动条视觉；导航聚焦活动格后 `scrollIntoView({ block:'nearest', inline:'nearest' })`，依赖 `.pt-wrap` 的 `scroll-padding` 避开表头/固定列；行数/列宽/高度变化后表格主动两级 nextTick 刷新两条滚动条几何（`scrollThumbGeometry` 对 ≤1px 舍入溢出视为无溢出，避免假滚动条）。
- **Suggest 配置入口**：`entry-table/suggest-config.ts` 的 `SUGGEST_CONFIG_INPUT` 是唯一直观可调常量块：`panel`（border/margin）、`table`（minWidth/maxWidth/headerHeight/rowHeight/stackedRowHeight/maxVisibleRows/minVisibleRows/emptyHeight/skeletonRows/footerHeight/cellPaddingX/columnDefaultWidth/columnMinWidth/viewportFitRows/scrollbarMode/scrollbarSize/scrollbarGutter/scrollbarRadius）、`list`（旧尺寸冻结）。`normalizeSuggestConfig` 统一归一校验（整数取整、宽度范围、行数约束、高度按 4px 网格吸附、滚动条参数范围与非法值回退、列最小宽不低于 DataTable 下限）；`resolveSuggestStripLane` 派生槽宽 = `scrollbarMode==='strip' ? scrollbarSize + scrollbarGutter : 0`；`suggest-layout` / `suggest-columns` 只消费该配置；单测用配置值推导断言，临时改常量即可验证 GUI 全链路同步。
- **Suggest 单选/多选**：`EntrySuggestConfig.selectionMode` 默认 `single`（单选专用，判别联合要求 `onPick`，`pickJumpTo`/Enter/Tab/点击立即 pick 原逻辑不变）；`multiple` 为多选专用（要求 `itemKey` + `onPickMany`，禁止 `onPick`/`pickJumpTo`）；`both` 为面板内可切换（要求 `itemKey` + `onPick` + `onPickMany`，允许 `pickJumpTo`，`defaultMode` 默认 `single`），`defineSuggest` dev 校验各能力必填项。`useSuggest` 新增会话级 `sgMode`：面板每次打开按 `resolveSuggestModeConfig` 初始化默认模式、关闭/切格清空，输入/结果更新保持当前模式；`setMode` 只切模式并清空 `sgSelectedKeys` 与在途到达直选标记，不关闭面板不提交。支持 both 时 SuggestLayer footer 在 loading/empty/items 全态恒显 36px：左侧 `NCheckbox`「多选」（默认未勾即单选）+ 状态提示，右侧仅多选显示「确认 (N)」（loading 或 0 选 disabled）；表头全选/行点击/checkbox 共用受控 `selected-keys`（仅当前结果有效 key、去重、按候选结果顺序提交；新查询/结果到达/关闭/切格清空），行点击/复选框/表头全选切换勾选（普通空格与 Ctrl/Cmd+Space 均不拦截，Ctrl+Space 快捷键已移除），多选下 Enter/Tab 有选中则确认、0 选 no-op 不关闭；单选行点击/Enter 立即 pick 并关闭。确认先 `closeSuggest`，再经 EntryTable 注入的 `applyPickMany` 收口：活动格匹配当前列时先 `discard` 结束编辑会话并清活动格（避免旧草稿继续显示或提交回写覆盖回填值），随后调用 `onPickMany` 一次；若返回 `{ rowKey, columnKey }` 目标格，EntryTable 在一次 `nextTick` 后按一次性令牌校验（期间无用户激活、非只读、目标行/列存在且可编辑）重新走正常激活入口打开新会话并从新行值建草稿（`suppressSuggest` 避免自动弹候选），不返回目标则清空活动格不自动移动焦点（页面只决定落点，EntryTable 负责时序与防抢焦点），Esc/外点/滚动丢弃草稿。布局保证切换不跳：`resolveSuggestLayout` 接收 `modeSwitchable`，both 配置无论当前单选/多选都预留 `SELECTION_COLUMN_WIDTH=40`（单选由 filler 吸收，多选由 DataTable 选择列占据，面板宽度恒 859）且 footer 全态计入高度（loading/empty 也保留 36px footer），模式切换不改变面板宽高与定位侧；表头全选当前结果（≤100 条）、行点击多选 emit `toggleRow` 不关闭、checkbox 走 `update:selectedKeys`；列表态同样支持多选（行内 NCheckbox + footer 确认），单选/多选共用一套选中集合与底部栏。
- **EntryTable 候选**：`useSuggest` 每次请求带自增序号并校验活动 `rowKey+key`，过期响应丢弃；防抖/最小长度/加载态；关闭条件统一（切格、取消、外部失焦、Esc、滚动、行删除、卸载），监听在关闭时移除；达到最小长度即打开面板并进入加载态（防抖只延迟查询，不清旧结果不等待），`search` 同步返回不走异步等待；SuggestLayer 首次使用后常驻（`open=false` 用 `visibility:hidden + pointer-events:none` 隐藏，`display:none` 会破坏列宽/ResizeObserver），首次定位完成前保持隐藏防闪位，关闭清空结果、不跨格/跨词复用旧结果；浮层复用 Teleport + floating-ui 定位（`suggest-placement.resolveSuggestPlacement` 纯函数无状态选边：仅按锚点上下可用空间与配置派生的固定偏好高度（表头/边框 + `preferredRows`×行高 + 多选 footer + 横槽预留；列表边框/padding + `preferredRows`×行高）决定 bottom/top，下方达偏好高度优先下方、否则上方、都不足取空间更大者；结果条数/骨架/空态/历史开合均不影响选边，先定侧再按该侧空间交给 `resolveSuggestHeight` 量化高度，`computePosition` 只用 offset 6 + shift padding 8，不再使用 flip/size 回写高度；布局签名未变不重定位、序号防过期覆盖）、`mousedown.prevent` 不抢焦点、关键词高亮、上限 100 条。**表格态直接复用 DataTable**：`EntrySuggestColumn` 支持 `width`（默认声明像素宽，缺省 120）、`flex`（可选显式正值权重；仅声明时转 flex 列）、`minWidth`（列最小宽，缺省回退 DataTable `MIN_COLUMN_WIDTH=60`，由 `suggest-layout.ts` 归一）与 `resizable`（默认 true，显式 false 禁拖）；`suggest-columns.ts` 纯函数统一生成列计划（无合法 `flex` 时映射为 DataTable 固定 `width=preferredColumnWidth(column.width)`；显式合法 `flex` 时只传 `flex` 不传 `width`；`minWidth=resolveColumnMinWidth(column.minWidth)`、`resizable: column.resizable !== false`、`hideable:false`、每列独立 `slot` 包 `SuggestItemView`，列宽拖拽与固定/flex 分配由 DataTable 引擎负责）；`EntrySuggestConfig.persistenceKey` 可选，传 DataTable `persistenceKey` = `suggest.<persistenceKey>` 或自动 `suggest.auto.<hash>`（签名含列顺序/key/声明宽/minWidth/是否 flex 及权重/resizable），存储走 `butler.table.v2:<key>`（固定列拖宽写 `widths`，flex 列写 `flexOverrides`，复用 v2 清洗），双击手柄复位单列；关闭选择/序号/列设置/描框/网格/外框，`height="fill"` 外包精确高度 `.pt-suggest-body`（= `min(scrollContentHeight, contentMaxHeight)`）；`rowHeight`/`headerHeight`/`cellPaddingX` 由 DataTable props 下发（默认值：单行 44/40/14、双行堆叠 60/40/14，全部来自 `suggest-config.ts`）；状态联动：`highlight` 索引映射 `activeRowKey` 驱动 `.is-row-active`，行 hover 走 `rowHover` 回写 highlight（只改高亮不发滚动请求），行点击走 `rowClick` 触发 pick；滚动定位由 `useSuggest.sgScrollRequest` 显式驱动（仅键盘 ↑↓ 与搜索结果到达递增）：表格态由 `suggest-scroll.ts` 的 `resolveSuggestTableScrollTop` 按整数行步进计算 `scrollTop`（active 在可视区不动、上方回到行顶、下方按 `rowsPerPage` 对齐到 `rowHeight` 整数倍，-1 回顶，不用 `scrollIntoView`，避免非整数 DPR 下亚像素交替抖动；行高 44px 保持 4px 网格，DPR 1.25/1.5/1.75 物理像素均为整数）；表格态滚动区高度由 `resolveSuggestHeight.bodyHeight` 量化到 `表头 + 整数行 × 行高`（可用高度不足时向下取整行数，底部不足一行的余量不渲染、面板整体缩短，高亮行到底正好贴住滚动区下沿且无半露行；极端高度不足一行时安全回退 clamp；loading 骨架同样量化，empty 与列表态保持原 clamp 语义），列表态仍走 `scrollIntoView` / 滚顶；hover 不再触发滚动；程序化滚动时清空指针移动标记并监听窗口 `pointermove` 恢复，避免静止鼠标下滚动换行触发的 hover 抢占键盘高亮或反向驱动滚动；加载态用 4 条 `skeleton` 伪行（`rowClass` 打 `is-skel`，`pointer-events:none`）保持表头与骨架几何；空态走 DataTable `#empty` 槽渲染 `NEmpty`（`size="small"` + `#extra` 提示“回车跳下一格”，外层 `.pt-suggest-empty` 占满 160px 区）。**唯一可调常量入口为 `suggest-config.ts`（`SUGGEST_CONFIG_INPUT`）**：表格/列表面板宽、表头/行/堆叠/空态/骨架/footer、内边距、列默认宽/最小宽、`viewportFitRows`、`minVisibleRows` 与 `preferredRows` 均集中一处，`normalizeSuggestConfig` 负责正整数、4px 网格吸附、宽高上下限、行数约束、列最小宽不低于 DataTable `MIN_COLUMN_WIDTH` 与非法值回退；**表格态滚动条为双轴外槽**：DataTable 传 `scrollbarMode='strip'`、`scrollbarSize=10`、`scrollbarGutter=7`、`scrollbarRadius=5`；面板宽度 = `clamp(config.width ?? (Σ列声明宽 + (多选 ? SELECTION_COLUMN_WIDTH 40 : 0) + panel.border + stripLane), minWidth, min(maxWidth, 视口宽−2×panel.margin))`，默认 6 列单选 800 + 边框 2 + 竖槽 17 = 819、多选再 +40 = 859（≤ maxWidth 880；固定列视口宽仍为 800/840，不因竖槽诱发横向滚动）；多选 items 的 footer 恒显并计入自然高度与整行量化；DataTable 上报 `horizontalOverflowChange`，横向溢出时 SuggestLayer 把槽高 17px 作为底部预留传给 `resolveSuggestHeight`（自然高度 +17；裁切时先在预算中扣槽高再整行量化，外槽完整占位且居 footer 之上，不盖行/不半行）；全固定列拖宽只改当前列，超出横向滚动、不足 filler 吸收；显式 flex 列才参与剩余宽度水位分配，不再受锚定格宽度影响；表头 40px、单行 44px、双行堆叠 60px、最多完整 10 行后纵向滚动、空态 160px、加载骨架 4 行、截断提示条固定 36px 在滚动区外、单元格左右内边距 14px；简单列表型维持旧契约（宽度对齐锚点、基准 360、钳制 280~480；行高 36px、最多 8 行、空态 120px、骨架 3 行、footer 32px、左右内边距 12px、上下 padding 8px）。表头 sticky、无竖线无斑马纹、高亮行 `primary-bg` + 关键字 `primary-text`；`suggest-layer.css` 不再持有 `.pt-suggest-table` 表格样式，只用 `:deep()` 覆盖 DataTable 的漫游样式，`--pt-sg-pad-x` 由 layout 下发。`/dev/table` 默认演示多选候选（工具条「候选模式：多选」可切回单选），名字格触发；多选确认按选中项依次填入当前行并向下插行；候选池含边界夹具与批量数据（长名称/长规格/空规格/特殊字符/大价格/大小写、>100 条截断的“开关”、20 条“电缆”、异步 600ms 的“慢”、空结果“zzzz”）并按名称 180/规格 180/单位 72/进货价 96/销售价 96/备注 176（最小宽 96/96/60/80/80/88）展示 6 列。
- **EntryTable 错误/警示**：错误键为 `rowKey+key`；`cellErrors` 新数组清空本地撤销集合；编辑某格只撤销该格错误；展示优先级错误 > `warnBelow` > `warnZero`；`warnZero/warnBelow` 只做样式与 title 提示不拦截；锁定提示与软警示共用 `.pt-text` title，活动格 input 使用 `aria-invalid`。
- **EntryTable 行操作**：序号列 hover/focus-within 显示 ⊕ 插入下方 / ⊖ 删除本行（`readOnly` 隐藏）；插入后通过“锚定行 + 旧 key 集合”识别新行并聚焦其首可编辑列（同步插入立即生效，异步插入可页面显式 `focusCell`）；删除活动行先 discard 会话再外抛；`layout` 复用 `resolveTableLayout`（序号列 56px 恒左粘、声明式 fixed 列、filler、min-width 与 sticky 偏移同源）。
- **EntryTable 高度/视觉**：默认 `height="auto"` 按内容撑开，`maxHeight` 加在 `.pt-wrap` 上超出后内部纵向滚动；`height="fill"` 填满父容器；表头与数据行统一 **36px**（`--pt-row-h: 36px`，4px 网格；内文 14px / 21px 行高 `--pt-table-line-height`；表头与行同高，避免 DPR 1.25/1.5/1.75 下半像素行高与粘性偏移漂移；`--pt-row-h` 为纯 CSS 声明，无表头 DOM 量高），输入态与展示态同高；表外汇总条固定 `box-sizing: border-box` 高 36px（含上下边框）、不透明 `plane-sunken` 底、四边统一 `--bp-line-table-frame` 边框与底角 `corner.container` 圆角，文字主标签 14/22 600 `ink-strong`、分段标签 13/20 `ink-body`、数值 16/24 600 `ink-strong`、备注 13/20 `ink-body`（不用低对比的 `ink-secondary/aux` 承载关键信息）；有汇总条时表体去掉底边框、末行底边线透明，避免双线；网格线与外框固定默认开启（无开关，根节点恒带 `is-grid-lines is-bordered`，`resolveGridBorders` 按真实列边界画 DPR 对齐 1px 竖线）：内部网格/行线用不透明中性灰 token `--bp-line-table-grid`（#dfe3e8），外框/表头下边界用深一档 `--bp-line-table-frame`（#d2d8e0），避免半透明线色压在白底/hover/选中底上深浅不一；单元格背景只绘到 padding 区、线画在 border 区不被选中底色覆盖；复用 `data-table.css` 变量与结构并叠加 `entry-table.css`（活动格/错误格描边按 DPR 对齐、行警示/锁定/空占位、行操作按钮、独立滚动条条体），样式不写颜色字面量。

## 7. 虚拟滚动扩展点（未实现）

现状全部列表 remote 分页每页上限取契约常量 `PAGE_SIZE_MAX`，导出全量走分页拉取不渲染；开单几十行；无大数据量场景，不引入虚拟滚动。后续如需窗口化，应在 DataTable 视图层加 tbody 切片 + spacer 行，纯函数几何/选择层无需改动。

## 8. 验证

- 纯函数单测：`data-table/*.test.ts`（列几何/持久化/选择/拖宽钳制/行高表头高与单元格内边距归一/Naive 主题变量守卫/CSS 零颜色字面量与裁剪契约 + flex 水位分配、`minWidth` 触底重分、整数取整、override/preview 退出池、非法组合兜底、无 flex 兼容、双状态持久化清洗、显隐 override 归一化/切换/最后一列保护）+ `entry-table/*.test.ts`（cell-value 清洗归一化与空行/editor-state 会话与输入法/navigation 键盘矩阵与跨格/errors 错误撤销/width-storage 双状态列宽持久化、清除与动态未知列保留/suggest-config 配置归一（含滚动条参数/槽宽派生）与自定义配置贯穿、suggest-layout 表格与列表双套宽度、modeSwitchable 选择列/ footer 预留稳定、minWidth 归一、suggest-columns 固定宽/显式 flex 映射与持久化 key/列宽拖拽持久化、use-suggest 滚动请求与 hover 解耦、both 模式默认单选/切多选/切回清空/重开恢复默认、多选集合勾选/确认顺序/清空与单回归、suggest-placement 无状态上下落点/临界值/两侧都放不下/相等回退/幂等、suggest-scroll 整数行步进与高亮可见区计算、空态/加载/堆叠/截断高度与视口裁切/use-entry-lines 稳定 key 行操作）+ `shared/scrollbar.test.ts`（含 ≤1px 舍入溢出隐藏）+ EntryTable 网格线/外框默认开启、纵横独立滚动条验证（`pnpm --filter @butler/client test`）。
- GUI 走查：`/dev/table`（DataTable 填充/自动高度、固定左右列、拖宽与持久化、显隐面板与重置、只拖列宽时重置显隐禁用、重置显隐保留列宽/override、重置列宽保留显隐、选择全选/半选、行点击/双击/激活、插槽点击不冒泡、loading/空态、悬浮滚动条、flex 列宽屏吃满/窄屏回退 minWidth 并横向滚动/flex 拖拽写 override 刷新恢复/双击回 flex/拖固定列 flex 实时联动；EntryTable 单击/选区跨格 ←→、↑↓、Enter/Tab 跳格与末行追加、金额清洗与提交归一化、候选输入/回车/点击/重选模式/Esc 两段、候选面板 819 宽 6 列固定宽 180/180/72/96/96/176（右竖槽 17px 固定预留、默认无横槽、wrap 宽 800）；多选模式 859 宽（左侧 40px checkbox 列 + 6 列 / wrap 840）、行点击/checkbox 切换不关闭、表头全选 100 条、footer 计数与确认按钮、行点击/复选框勾选、Enter/Tab 有选确认调用 onPickMany 一次、返回目标格时下一空行品名格自动打开新会话且不弹候选、Esc 取消清空、无序号列/表头 40 行高 44 最多 10 行/空态 160/“慢”4 行骨架/长文本省略与 title/20 条“电缆”滚动/键盘 ↑↓ 仅越界按整数行滚动无亚像素抖动/>100 条“开关”截断提示固定底条/“zzzz”空态/列宽拖拽只改自身且超宽出现 17px 底部横槽并整行量化高度、双击复位清除横槽/关闭重开与刷新持久化/横竖槽 10px 拇指可拖可点轨/窄视口钳制/flip 与贴边/Ctrl+D 复制空行、⊕⊖ 增删行与焦点、错误标错与编辑撤销、列宽拖拽/双击复位/刷新持久化、flex 列同上联动、`#lead` 自定义图标挂共享展示列面板/自由列隐藏后导航与活动格清理/重置只恢复默认自由列/重置列宽保留显隐、横向独立底条与固定序号列、网格线/外框/汇总条）+ 品牌页（真实列表消费方，无 flex 回归）；跨引擎核对原生滚动条隐藏与滚动条位置（Windows Chromium / Firefox）。
