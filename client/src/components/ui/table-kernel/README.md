# table-kernel 表格内核

> 与"编辑性"无关的表格工程原语（2026-09-29 从 EntryTable 抽出），供 EntryTable / DisplayTable 共享。
> 编辑态原语（激活格/键盘流/候选/校验标记）不在此层，归 EntryTable。

## 文件

| 文件 | 内容 |
|---|---|
| `types.ts` | `KernelColumn` 最小列形状（结构类型——皮肤列定义满足即用，无需显式 extends） |
| `cell.ts` | `alignClass` / `cssWidth` 展示工具 |
| `use-column-width.ts` | 列宽拖拽（Pointer Events + rAF 直写 `<col>`）+ 覆盖值持久化 + 表格总宽/最小宽同步 |
| `use-column-settings.ts` | 列显隐 + 顺序（含位置墙净化）+ 持久化 |
| `ColumnSettingsPanel.vue` | 「配置展示列」面板视图（入口闪电按钮 + 勾选 + 拖拽调序），token 自持 `--tk-*` |

## 皮肤接入契约

```ts
useColumnWidth({
  columns,                     // () => Col[]（Col extends KernelColumn；EntryTable 传"可见列"）
  persistenceKey,              // () => string | undefined（不传 = 仅内存）
  storageNamespace: () => 'butler-entry-table',   // 皮肤自报命名空间
  leadColumnWidth: () => 56,   // 前导固定列宽（序号列）；无则省略默认 0
  tableEl,                     // 表格 <table> 句柄（总宽同步直写）
  emit: (change) => {},
});
useColumnSettings({ columns, persistenceKey, storageNamespace, emitVisibility, emitOrder });
```

- **持久化 key**：`${storageNamespace}-widths:${persistenceKey}` / `${storageNamespace}-cols:${persistenceKey}`。
  EntryTable 传 `'butler-entry-table'`（历史值），老用户已存的列宽/列配置一字不改。
- **DOM 结构约定**（皮肤模板须遵守，总宽同步与拖拽直写依赖它）：`<table>` + `<colgroup>`（每可见列
  一个 `<col>`，`:ref="setColEl(col.key)"` + `:style="{ width: effectiveWidth(col) }"`）+ `table-layout: fixed`。
- **弹性列纪律**：务必留至少一列不设 width（拖拽增量与宽屏余量由它吸收）；全定宽时表格总宽钉住
  列宽之和（横向滚动消化）。min-width 只引用声明值，禁止引用渲染宽（正反馈固化，坑㊚）。
- 面板 token 自持：trigger 按钮（宿主表格子树内）与弹层内容（teleport 到 body）两处各自声明
  `--tk-*`（坑㉛ 断链防护）——皮肤换 token 不影响面板。

## 设计边界备忘

- 排序/过滤/分页计算**不在内核**（铁律 9 计算收口服务层/页面）；皮肤只做 UI 态与事件外抛。
- 行渲染虚拟化：消费皮肤把行渲染收敛为"对一个切片 v-for"，将来插 `use-row-window` 零改结构
  （固定行高前提下自实现即可，不引库）。
