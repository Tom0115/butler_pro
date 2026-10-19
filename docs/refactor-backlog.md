# 前端重构 backlog

> 本文是**工作台账**，不是规范：记录分块顺序、现状快照、验收判据与协作协议。
> 规范本身在各 `docs/conventions/*.md`；踩坑仍写 `docs/pitfalls.md`。
> **快照基线**：`main@997ba52`（2026-10-19），扫描范围 `client/src`（168 文件 / 25,680 行）。
> 每完成一块，回到 §1 勾销该行，并按 §6 更新受影响小节；**禁止内联修订链**，重写该行即可。

## 1. 执行顺序（按序推进，勿跳块）

| 序 | 块 | 内容 | 前置 | 验收判据 | 状态 |
|---|---|---|---|---|---|
| 1-pre | B1-pre 视觉族固件化 | 固件数据集 + 冻结浏览器时钟，视觉族脱离「库里恰好有数据」 | — | 连跑 ≥2 轮逐字节恒等（21 条） | 已完成（700bd2c） |
| 1 | B1 护栏扩面 | 给主干盲区路由补视觉基线（新增 10 条） | 1-pre | `pnpm e2e:visual` 全绿 | 已完成（700bd2c） |
| 2 | B2 违规清理 | V1–V3：金额内核直引 ×2 + 裸 NInput 搜索 ×2 | — | `pnpm lint && pnpm typecheck` | 已完成（28eb9f7） |
| 3 | B3 抽象补齐 | ModalForm / DateRangeFilter / RowActions 三件 + 样板 | B1 | typecheck + GUI 自检 + 视觉 | 已完成（cc4a4e0） |
| 4 | B4 sale 目录收拢 | `pages/sale/` 23 文件分组（纯移动） | B1 | typecheck + visual + sale 三族 e2e | 已完成（1a69d3c） |
| 5 | B5 列表页族收口 | 15 页对齐：DateRangeFilter 6 页 / RowActions 8 页 + 工具栏主操作左移 3 页 | B3 | 逐页视觉 | 已完成（24f90de） |
| 6 | B6 单据/开单页拆分 | 详情壳 DocDetailShell、退货开单四件 + useReturnCreate、POS 表现层 + usePosCheckout、明细底窗壳 DocItemsPane | B3 | pos-tax / return-flow / sale-search | 已完成（bb81a47） |
| 7 | B7 ProTable 主文件拆分 | 2091 → 800 行：皮肤外置 `pro-table.css` + 四个 hook（列工程/编辑域/展示域/sticky 阴影）+ `cell-view.ts` | B3 | `pnpm e2e pro-table` + 全部视觉 | 已完成（4bdfa5e） |
| 8 | B8 性能与体验 | 量化优先，可选 | 前七块 | 量化脚本 | 待办 |

**排序依据**：B1 是唯一能让后续各块"有安全网"的投入；B3 一次消除 3 类重复，覆盖 19 个消费页。
**B7 刻意靠后**：ProTable 是护栏最厚但结构最复杂的物种，先让消费侧稳定，回归半径最小——四步拆分全程靠 58 例护栏 + 全量视觉兜底，每步均 0 diff。

## 2. 现状快照（`client/src`）

- **规模**：187 个 `.vue`/`.ts`，25,344 行；92 个 SFC 中 **22 个超 250 有效行**（`structure.md` 拆分触发线）。
- **目录**：`pages/sale/` 已收拢（8 路由页 + `line/` / `pos/` / `return/` / `panes/`）；`pages/product/`、`pages/partner/` 同为先例。
- **超大件 top5**：`pro-table/ProTable.vue` 800、`pro-table/ColumnSettingsPanel.vue` 709、`sale/List.vue` 687、
  `product/List.vue` 620、`dev/ProTableDemo.vue` 572。TS 侧最大 `pro-table/use-table-engine.ts` 492。
- **规律**：盲区里的大文件占多数——先扩护栏再拆，否则等于盲改。

## 3. 抽象补齐结论（B3）

- **已沉淀**：`ModalForm`（4 个表单弹窗全量迁移）、`DateRangeFilter` / `RowActions`（已批量接入，见下）；用法见 `frontend.md`。
- **刻意不做**：金额表单行（`field-row` + `MoneyInput` 已够薄）、分页 / `remote` 接线（13 页均单行，真正重复在查询组装）。
- **已批量接入**：DateRangeFilter 6 页（销售/退货/进货/收款/盘点/对账）、RowActions 8 页（销售/退货/进货/收款/客户/商品/库存/盘点）；User 的「停用」是 popconfirm，保留自定义。
- **已移交 B6 并完成**：详情壳 `DocDetailShell`、明细底窗壳 `DocItemsPane`；`sale/Detail.vue` ↔ `sale/ReturnDetail.vue`、`OrderItemsPane.vue` ↔ `ReturnItemsPane.vue` 的平行实现已收拢。

## 4. 护栏盲区（B1 后剩余；另 2 条明确排除）

| 模块 | 盲区路由 |
|---|---|
| fund | `/fund/payment/create` |
| purchase | `/purchase/create` |
| partner | `/customer/create`、`/customer/edit/:id` |
| product | `/product/create`、`/product/edit/:id`、`/product/brand`、`/product/unit` |
| sale | `/sale/return-create` |
| 其他 | `/change-password` |

明确排除（不试图立基线，同因：**运行期才确定的内容**落在参与量宽的列里 → 像素基线必翻面；详见 `e2e/visual/visual.spec.ts` 注释与坑 70）：
`/system/log`（每轮新增服务端打点行 + 按时间倒序 → 顶部行恒变）、`/system/user`（「最近登录」= 逐轮变化的登录时间戳 → 定宽列实宽逐轮差 → 其后弹性列整体位移 3px）。

现有基线（21 条）：登录、首页、POS、dev 演示页、销售列表/详情/明细底窗、退货列表/详情、商品列表、商品导入弹层、实时库存、库存流水、盘点列表/详情、进货列表、收款单列表、客户列表、客户对账单、销售报表、库存变动汇总。
B1 新增 10 条：退货列表/详情、库存流水、盘点列表/详情、进货列表、收款单列表、客户列表、客户对账单、库存变动汇总（数据全部由视觉固件提供，见 testing.md）。

残余暴露（待优化）：无日期窗的列表页列全量行，开发库新增记录会顶翻基线。`/inventory/records` 已改为「按固件前缀筛选后再截图」对库新增免疫；`/customer`、`/product/list` 仍待同法处理。
另有行为护栏覆盖退货全流程、销售检索、POS 开票列——这三族的页面**不算完全盲区**，但缺像素基线。

## 5. 已达标（重构时不要动）

`defineOptions({name})` 80/80 覆盖 0 重名；lucide 直引 0（注册表除外）；组件内 `useMessage()` 0；
`role === 'admin'` 散写 0；`any` 0；`TODO/FIXME` 0；散写 hex / 色板类 / 阴影字面量 0（hex 全在打印白名单）；
绕过 api 层的 axios 直调 0；旧表格物种 0；**lint warning 0**（原 53 条已清零，`e23996e`）。

> 解读：**卫生层已经做完**，剩余全是结构性工程。重构收益是"可维护性与改动成本"，不是修 bug。

## 6. 维护规则（每完成一块）

1. §1 对应行 `状态` 改「已完成（commit 短号）」；发现新块就插行，勿改已完成的编号。
2. 块改变了 §2 的数字事实（行数 / 文件数 / 目录结构）→ **重写**对应行。
3. 块修掉了 §3/§4 的某条 → 删该行（不留「已修」痕迹，历史进 commit message）。
4. 全表清空后本文可整体删除，并同步摘掉 AGENTS.md 文档地图的对应行。

## 7. 协作协议（人机分工）

- **一次一块**：给「块号 + 范围 + 样板文件 + 验收命令 + 边界（什么不许动）」，不要一次给整表。
- **先计划后动手**：大块（B3/B6/B7）先要"改哪几个文件、怎么验"的书面计划，认可后再编码。
- **样板先行**：批量任务（B5 十五页、B3 四件）第一轮只做 1 个样板，review 通过后复制。
- **护栏先绿**：每块开工前先跑一遍 lint / typecheck / e2e 取基线；基线本就不绿先报，不硬改。
- **收尾**：按 AGENTS.md 工作流第 3、4 步——跑绿 → GUI 自检 → commit → 回写本文与对应 conventions。
