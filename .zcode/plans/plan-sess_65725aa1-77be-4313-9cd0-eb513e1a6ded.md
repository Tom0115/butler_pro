# 金额全链路 string 模式重构方案（生产级）

## 一、现状结论（探索确认）

工作区已有一批**未提交的半成品改动**（6 个契约文件 + 2 个 purchase 文件）：请求体已翻转成 string 模式（`moneySchema` = preprocess 归一 + string 正则），但只完成了一半，当前 `tsc` 全红（server 2 处、client 25 处 number→string 错误）。本次重构 = 把这条路线走完并收口成规范：

1. **契约请求侧已 string 化**（容差设计：2 位内 number 自动归一为文本，超精度拒绝不静默取整）——保留此设计。
2. **契约响应 DTO 全部还是 `z.number()`**（sales/purchase/fund/product/partner/inventory/report 7 个文件约 60 个字段）——待翻转。
3. **服务端无统一序列化层**，13 个 service 在响应组装处手工 `Number(x)`——本次收口为统一文本出口。
4. **FIFO（fund-fifo.ts）零改动**：输入 `DecInput` 天然接受 string，内部整数分核销保持不变（按你的要求排除）。
5. **发现 in-progress 改动中的 bug**：`discountRateSchema` 复用了 `normalizeMoneyInput`（number→string 归一），导致合法折扣率 80 进入 preprocess 变成 `"80.00"` 被 `z.number()` 拒绝——开单必炸，必须修。
6. DB 不动（decimal(12,2)/(12,4) 不变）、无迁移、对账脚本不受影响。

## 二、目标形态（设计定稿）

**wire format 规则**：

| 层 | 形态 | 说明 |
|---|---|---|
| 请求体金额/数量 | 容差输入 → **string** | 2 位内合法 number 自动归一为文本（渐进迁移期兼容），超精度/非法形态拒绝 |
| 响应体金额/数量 | **严格 canonical string** | 固定两位小数 `"12.00"`（成本四位 `"1.2345"`），DTO 正则强校验，服务端漏改立即暴露 |
| 折扣率 discountRate | 保持 **number** | 比率是计算参数非计量值（既有定稿） |
| FIFO | 保持**整数分** | 内部实现，不改 wire |
| JS number 残留 | 仅两处 | 前端展示层（ECharts 图表轴 `moneyToNumber` 转换）与 FIFO 整数分 |

**canonical 定义**：非负/带符号金额与数量 = `^-?\d+\.\d{2}$`（拒绝 `-0.00`、`"12"`、`"12.3"`）；成本 = `^-?\d+\.\d{4}$`。固定小数位保证字符串相等性/比较/去重确定性，且与 DB scale 一一对应。

**分层职责**：
- **契约包**：输入工厂（`moneySchema/signedMoneySchema/quantitySchema`，容差）+ 新增 DTO 工厂（`moneyDto/signedMoneyDto/quantityDto/costDto`，严格 canonical，**不做 number 归一**——服务端漏发 number 必须暴露而非被吞）；`discountRateSchema` 修 bug（去掉 number→string 归一）；`MAX_MONEY_2` 保持契约包为唯一事实源，server money.ts 改为从契约包导入。
- **server money.ts**：新增三个**序列化唯一出口** `moneyText(v)=round2(v).toFixed(2)`、`qtyText`（语义别名）、`costText(v)=round4(v).toFixed(4)`（含 -0 归一与值域护栏）；13 个 service 的 `Number(x)` 全部替换。
- **client utils/money.ts**：出口全部改文本——`moneyText/lineAmountText/sumText/discountPriceText/subText/cmpText/isNegText` + `moneyToNumber`（仅供图表）；`format.ts money()` 接受 `string|number|null`（Decimal 解析 + 千分位，不走 float）；`capital.ts` 大写金额改从 canonical 字符串按位取数（消灭 `abs*10 % 10` 浮点运算）。
- **前端页面**：InputNumber 全部启用 `stringMode`（动手前先用 AntD 官方 MCP 核实 AntD 6 的 stringMode 行为）；行状态改 string，预览走 money.ts，比较走 `cmpText`；仅 dashboard 趋势图在消费点 `moneyToNumber`。

## 三、改动清单

**A. 契约包 `packages/api-contracts/src`**
- `money-schema.ts`：修 `discountRateSchema`；新增 4 个 DTO 严格工厂；补类型注释。
- DTO 字段翻转（`z.number()` → 对应 DTO 工厂，nullable 保持）：
  - sales.ts：SalesOrderItemDto(qty/unitPrice/amount/costPrice→costDto；discountRate 留 number)、SalesOrderDto(totalAmount/paidAmount/returnedQty)、SaleReturnItemDto、SaleReturnDto(returnAmount/exchangeAmount/diffAmount)
  - purchase.ts：OrderItemDto(orderedQty/unitPrice/amount/receivedQty)、ReceiptItemDto、ReceiptDto、OrderDto(totalAmount/freight)、ReturnItemDto、ReturnDto
  - fund.ts：PaymentRecordDto.amount、FundBalanceDto 5 字段、FundFlowItemDto 3 字段、FundFlowDto 2 字段
  - product.ts：ProductDto(salePrice/minSalePrice/minStock/maxStock/qty、avgCost/lastCostPrice→costDto)
  - partner.ts：两个 openingBalance
  - inventory.ts：StocktakeItemDto(bookQty/actualQty/diffQty)、diffAmount×2、InventoryRecordDto(changeQty/afterQty)、StockWarningDto 3 字段；**补漏网输入** `StocktakeSaveActualSchema.actualQty`
  - report.ts：三张报表行 schema 全部金额/数量字段 + dashboard 8 指标 + trend30d[].amount + latestOrders[].totalAmount；删本地 `amountNullable` 别名
- 新增 `money-schema.test.ts` + package.json 补 `test` script（node:test + tsx，与 server 同模式）。

**B. server**
- `common/utils/money.ts`：新增 `moneyText/qtyText/costText`；`MAX_MONEY_2` 改从契约包导入；补单测。
- 响应序列化 sweep（`Number(x)` → `moneyText/qtyText/costText`；discountRate 保持 Number）：sale.service、sale-return.service、fund.service、inventory.service、stocktake.service、purchase.service、purchase-return.service、product.service、partner.service、report.service（raw SQL `::text` 汇总同样收口）。
- 输入侧适配：sale.service `buildLines` 参数 string 化（内部 dec()）、sale-payment.rules `paidInput: string`、product/partner service 的 `dto.xxx.toFixed(2)` → `moneyText(...)`、purchase-inbound 撤掉过渡期 `Number(...)` hack 并把 `purchase-calc.ts` 的 `weightedAvgCost/allocateFreight` 签名统一 DecInput（纯函数），同步改 purchase-calc.test。
- FIFO 及 fund-ledger 内部不动。

**C. client**
- utils：money.ts 重写为文本出口、format.ts、capital.ts。
- 页面（13 个）：sale/{pos,edit,return,print,print-return}、purchase/{form,list,confirm,return}、fund/records、product/{list,customer,supplier,import-modal}（`toNum`→文本归一）、inventory/stocktake、dashboard（图表 number 转换点）；表格列 render 标注与比较逻辑（`v<0`、`Math.min`、差价计算）随类型改 `cmpText/subText`。

**D. 文档（沉淀）**
- AGENTS.md 9.10：底线 1 改写 + 新增「string 模式」小节（容差输入/严格输出/canonical 定义/序列化收口/两个例外）；工作树中的既有未提交改动与本任务合并为一次提交。

## 四、执行顺序与验证

1. 契约包改造 → `pnpm --filter @butler/api-contracts build` → 契约单测绿。
2. server 改造 → `pnpm typecheck && pnpm lint` + server 单测（money/purchase-calc/fund-fifo）绿。
3. client 改造（先查 AntD MCP 确认 stringMode）→ 全 workspace `pnpm lint && pnpm typecheck` 绿（client 现存 25 个红线应清零）。
4. 重启 dev server（坑③；后台起服清 NODE_OPTIONS 坑⑨），浏览器走查关键流：商品建档/改价/导入 → 采购开单/入库/退货 → 销售 POS 开单/编辑/退换/打印（含大写金额）→ 收付款 → 盘点 → 报表/仪表盘图表，对照 docs/acceptance/M3、M4 清单；按坑⑩ grep 共用 DTO（SalesOrderDto 等）的全部引用端点逐一核对。
5. `money-reconcile.sql` 复跑确认三组恒等式仍为 0 行 → 文档回写 → git commit。

**风险对策**：DTO 严格化后服务端漏改某端点 → 前端运行时校验（defineApi 无条件 parse）会在开发期立刻整页暴露，故步骤 4 的逐端点走查是硬性关卡；zod v4 坑⑧（refine 后不可 omit/extend）不触碰（工厂均为独立字段 schema，不参与 extend）；全程无 DB/迁移变更，随时可回退（单提交）。