# 前端重构台账

> 本文是**结果台账**，不是规范：记录分块结论、最终快照、剩余待办与协作协议。
> 规范本身在各 `docs/conventions/*.md`；踩坑仍写 `docs/pitfalls.md`。
> **快照基线**：`main@9379bae`（2026-10-19），扫描范围 `client/src`（188 文件 / 25,463 行）。

## 1. 分块结论（B1–B7 全部完成）

| 块 | 内容 | 结果 | 提交 |
|---|---|---|---|
| B1-pre | 视觉族固件化 | 固件数据集 + 冻结浏览器时钟，视觉族脱离「库里恰好有数据」 | 700bd2c |
| B1 | 护栏扩面 | 主干盲区补 10 条基线（21 → 23 条） | 700bd2c |
| B2 | 违规清理 | 金额内核直引 ×2 收口到 `@/utils/money`、`MAX_MONEY_2` 改取契约包、裸 NInput 搜索 ×2 → `search-input` | 28eb9f7 |
| B3 | 抽象补齐 | `ModalForm` / `DateRangeFilter` / `RowActions` + 各一页样板 | cc4a4e0 |
| B4 | sale 目录收拢 | `pages/sale/` 23 文件 → 8 路由页 + `line/` `pos/` `return/` `panes/` | 1a69d3c |
| B5 | 列表页族收口 | DateRangeFilter 6 页、RowActions 8 页、工具栏主操作左移 3 页 | 24f90de |
| B6 | 单据/开单页拆分 | `DocDetailShell`、`DocItemsPane`、`useReturnCreate`、`usePosCheckout` | bb81a47 |
| B7 | ProTable 拆分 | 2091 → 800 行：皮肤外置 + 四 hook + `cell-view.ts` | 4bdfa5e |

**排序依据**：B1 是唯一让后续各块「有安全网」的投入；B3 一次消除 3 类重复、覆盖 19 个消费页；B7 刻意靠后——它是护栏最厚但结构最复杂的物种，先让消费侧稳定，回归半径最小。

## 2. 最终快照（`client/src`）

- **规模**：188 个 `.vue`/`.ts`，25,463 行；92 个 SFC 中 **22 个超 250 有效行**（`structure.md` 拆分触发线）。
- **超大件 top5**：`pro-table/ProTable.vue` 800（原 2091）、`pro-table/ColumnSettingsPanel.vue` 709、
  `sale/List.vue` 690、`product/List.vue` 669、`dev/ProTableDemo.vue` 572。TS 侧最大 `pro-table/use-table-engine.ts` 492。
- **B6 成效**：Pos 1019 → 527、ReturnCreate 692 → 200、Detail 386 → 349、ReturnDetail 267 → 239、底窗 271 → 156。
- **剩余大件属「消费者自有逻辑」**：`sale/List` / `product/List` 的大头是各自的查询/列/弹层编排，没有第二个消费者可复用，再拆只能拆出「一次性 hook」。

## 3. 抽象层产出（复用入口）

| 件 | 位置 | 说明 |
|---|---|---|
| `ModalForm` | `components/ui/ModalForm.vue` | 4 个表单弹窗全量迁移；model 存在才渲染 NForm 并确认前 validate |
| `DateRangeFilter` | `components/ui/DateRangeFilter.vue` | 6 页接入；label 可选决定是否套 field-row，默认 260px |
| `RowActions` | `components/ui/RowActions.vue` | 8 页接入；actions 数组 + more 透传 DropdownOption |
| `DocDetailShell` | `components/shells/DocDetailShell.vue` | 销售/退货详情共用；header/items/amount/extra/actions 五槽 |
| `DocItemsPane` | `pages/sale/panes/DocItemsPane.vue` | 明细底窗壳（拖高 + 收起 + 量宽重算）；**必须传 pane-class**，视觉 spec 依赖该选择器 |
| `downloadXlsx` | `utils/export-xlsx.ts` | 销售/退货/商品三处导出共用落盘层 |

**刻意不做**：金额表单行（`field-row` + `MoneyInput` 已够薄）、分页 / `remote` 接线（13 页均单行，真重复在查询组装）、POS holds/submit 再抽（无 UI 级 e2e，风险收益不匹配）。

## 4. 护栏盲区（剩余；另 2 条明确排除）

| 模块 | 盲区路由 |
|---|---|
| fund | `/fund/payment/create` |
| purchase | `/purchase/create` |
| partner | `/customer/create`、`/customer/edit/:id` |
| product | `/product/create`、`/product/edit/:id`、`/product/brand`、`/product/unit` |
| sale | `/sale/return-create` |
| 其他 | `/change-password` |

明确排除（**运行期才确定的内容**落在参与量宽的列里 → 像素基线必翻面，见坑 70）：
`/system/log`、`/system/user`。

现有 23 条基线见 `e2e/visual/visual.spec.ts`；残余暴露：无日期窗的 `/customer`、`/product/list` 仍列全量行（`/inventory/records` 已改为按固件前缀筛选，对库新增免疫）。

## 5. 已达标（重构时不要动）

`defineOptions({name})` 80/80 覆盖 0 重名；lucide 直引 0（注册表除外）；组件内 `useMessage()` 0；
`role === 'admin'` 散写 0；`any` 0；`TODO/FIXME` 0；散写 hex / 色板类 / 阴影字面量 0（hex 全在打印白名单）；
绕过 api 层的 axios 直调 0；旧表格物种 0；**lint warning 0**（原 53 条已清零，e23996e）。

## 6. 剩余待办

| 项 | 内容 | 前置 |
|---|---|---|
| B8 | 性能与体验：**先定指标再动手**——首屏 JS 体积与 LCP、POS 键入延迟（100 行明细逐键响应）、大列表滚动 FPS（1000 行） | 三项指标先各自量出基线 |
| 护栏 | `/customer`、`/product/list` 改「按固件前缀筛选后再截图」免疫库新增 | — |
| 已知 | `ColumnSettingsPanel.vue` 709 行（列宽/显隐/固定/顺序四维度 UI，未拆） | — |

## 7. 协作协议（人机分工）

- **一次一块**：给「块号 + 范围 + 样板文件 + 验收命令 + 边界（什么不许动）」，不要一次给整表。
- **先计划后动手**：大块先要「改哪几个文件、怎么验」的书面计划，认可后再编码。
- **样板先行**：批量任务第一轮只做 1 个样板，review 通过后复制。
- **护栏先绿**：每块开工前先跑一遍 lint / typecheck / e2e 取基线；基线本就不绿先报，不硬改。
- **收尾**：按 AGENTS.md 工作流第 3、4 步——跑绿 → GUI 自检 → commit → 回写本文与对应 conventions。
