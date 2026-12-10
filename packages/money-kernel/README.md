# @butler/money-kernel

金额计算内核（独立包，纯函数，零框架依赖）。钱的算术只发生在这里：string 进、canonical 两位文本出，Decimal 只在函数体内存活；前后端共用同一套口径与公式。

## 定位与边界

内核负责：十进制算术、half-up 量化、值域与小数位护栏、率的校验、整数分分摊、单据级派生公式（整单优惠拆分、开票参考）。

内核不负责：数据库读写、事务与锁、HTTP/权限/审计、业务实体状态机、UI 展示格式化、wire schema。前端的展示适配在 `client/src/utils/money.ts`，wire 金额 schema 与错误映射在 `@butler/api-contracts`（`core/money-field.ts`、`core/money-error-map.ts`）。

## 已确认决策

- 包形态：独立包，不并入 api-contracts；api-contracts 一跳再导出内核的边界常量。
- 币种：无，金额为纯数值。
- 舍入：half-up，全内核唯一舍入模式；引擎 precision 50，中间乘除不被静默舍入。
- 位宽：金额、单价、数量、率统一 2 位小数，无 4 位小数场景。
- 表示：无类、无值对象。金额、数量、率在内核内外都是 canonical 文本（`"12.30"`），`DecInput = string | Decimal`，number 一律拒收。
- 负数：值层允许负数（差额派生、库存流水冲正）；单据级派生与率反算拒负；率的值域 0–100。
- 错误：非法输入 fail-fast 抛 `MoneyError`，绝不产出 NaN、Infinity 或超位宽值。

## 校验口径分三类

1. **严格**：`exactMoney` / `exactQuantity` / `exactRate` 拒超位与越界，不静默舍入，是落库与外发的唯一出口。非负入参域（价格、库存阈值、期初、单据级派生）统一走 `nonNegativeMoney` / `nonNegativeQuantity`（域严格门 + 拒负，`NEGATIVE_NOT_ALLOWED`，label 进文案、field 进错误上下文）——服务层不再自建第二份非负包装，wire 翻译统一由 money-error-map 承接。
2. **录入联动公式对位数容错**：`discountPrice` / `discountRateOf` / `reconcileDiscountRate` / `lineAmount` / `taxOf` 的金额与数量入参允许超位，由公式内的 `roundMoney` 一次 half-up；率入参一律先过 `exactRate`。
3. **单据级派生严格**：`splitOrderDiscount` / `invoiceReference` 的入参须 canonical 且非负，先整体校验再进分支。

## 位宽登记表（唯一事实源 = `src/constants.ts`）

| 类别 | scale | 上限 |
| --- | --- | --- |
| 金额（价格、金额、税额、折扣） | 2 | 9999999999.99 |
| 数量 | 2 | 9999999999.99 |
| 折扣率 / 税率 | 2 | 0 ~ 100（百分比） |

- 率的边界按域分写：`DISCOUNT_RATE_MIN/MAX_TEXT` 与 `RATE_MIN/MAX_TEXT` 同值不同域不共享（`docs/conventions/structure.md` 登记的决策）。
- 对外导出六个边界常量；scale 与零值常量仅包内使用。
- 对应数据库现状：金额与数量列 `decimal(12,2)`，费率列 `decimal(5,2)`。

## 目录

    src/constants.ts    位宽登记表
    src/decimal.ts      隔离十进制实例 MoneyDecimal、dec 归一、normZero、DecInput
    src/errors.ts       MoneyError 与错误码
    src/values.ts       值文本层：严格/舍入文本化、算术、比较谓词
    src/formula.ts      公式层
    src/index.ts        公共出口（显式清单）
    src/test-support.ts 单测共用的随机源与整数分基准件

## 公共 API（`index.ts` 显式导出；新增导出必须登记）

- 值文本层：`exactMoney` / `exactMoneyNullable` / `roundMoney`、`exactQuantity` / `exactQuantityNullable` / `negateQuantity` / `sumQuantity`、`nonNegativeMoney` / `nonNegativeQuantity`（非负门）、`exactRate`、`sumMoney` / `subMoney`、`cmpDecimal` / `equalsDecimal` / `isNegDecimal` / `isZeroDecimal`。
- 公式层：`discountPrice` / `discountRateOf` / `reconcileDiscountRate`、`lineAmount` / `taxOf`、`splitOrderDiscount` / `allocate` / `invoiceReference`。
- 实例机制层：`dec` / `MoneyDecimal` / `DecInput`。
- 错误：`MoneyError` / `isMoneyError` / `MoneyErrorCode`。
- 常量：`MONEY_MAX_TEXT` / `QUANTITY_MAX_TEXT` / `RATE_MIN_TEXT` / `RATE_MAX_TEXT` / `DISCOUNT_RATE_MIN_TEXT` / `DISCOUNT_RATE_MAX_TEXT`。

## 公式

- `discountPrice(单价, 折扣率)` = round2(单价 × 折扣率 ÷ 100)，折扣链的唯一取整点；率越界或超位抛错。
- `discountRateOf(折前单价, 折后单价)` = round2(折后 ÷ 折前 × 100)。折前为 0 或折后不低于折前归 `100.00`，折后为 0 归 `0.00`，负单价抛错。它是**有损派生值**：单价不足 100 元时可以精确往返，100 元起开始有损（实测 100–1000 元约八成组合、1000–10000 元约 98% 组合无法经两位折扣率还原折后价，一万元以上接近全部），成交价以折后单价为事实源，绝不能用存档的折扣率重算成交价。
- `reconcileDiscountRate(折前单价, 折后单价, 客户端折扣率)`：折后高于折前抛 `RULE_VIOLATION`；正算等式成立保留客户端折扣率，否则反算覆盖。
- `lineAmount(折后单价, 数量)` = round2(单价 × 数量)，数量支持两位小数。
- `taxOf(净额, 税率)` = round2(净额 × 税率 ÷ 100)，价外税，净额可为负。
- `splitOrderDiscount(折前金额, 优惠)` 返回 `{ gross, discount, net }`：入参严格归一后把优惠钳进 `[0, 折前金额]`（越上限不报错），恒等 gross − discount ≡ net。
- `allocate(总额, 权重)` 返回逐份金额：最大余数法，Σ份额 ≡ 总额；权重须非负且最多两位小数、权重之和须为正，总额为 0 时各份额为 `0.00`。
- `invoiceReference(行快照, 优惠)` 返回开票参考：入参整体校验后分支，无优惠取行快照，有优惠按行价税占比 `allocate` 分摊、行内含税倒挤（净额 = round2(净价税 ÷ (1 + 税率))，税额 = 净价税 − 净额）；恒等 net + tax ≡ gross ≡ 折前合计 − 优惠。

## 不变量（`property.test.ts` 可执行断言）

- 加后减还原、取负对合、舍入幂等、舍入单调。
- canonical 往返：`exactMoney(t)` ≡ t，出口恒为两位定点；零输入经任何公式出口都是 `0.00`，不出负零。
- 值域上限：任何接受的值都不超过登记表上限，公式结果超界抛 `OUT_OF_RANGE`。
- `allocate`：总额被分完，单份份额不超过自身权重。
- 五个公式与含税倒挤对拍 BigInt 精确有理数（五个公式各三万组、含税倒挤六千组，另含临界点半分定点），多行开票参考恒等四百单。

## 入参纪律

- `dec()`：Decimal 实例按 constructor 判定，外部实例（如 Prisma 的 Decimal）经 toString 重建，防低精度实例污染；字符串先过形态与长度（不超过 100 字符）校验，文法窄于 decimal.js（禁科学计数与进制前缀）；number 一律 `INVALID_DECIMAL`。
- decimal.js 的值导入全仓仅限 `src/decimal.ts`；`MoneyDecimal` / `dec` 的直用仅限内核与前端两个适配文件（`scripts/check-decimal-imports.mjs` 守）。
- 禁止 `Decimal.clone` 与全局 `Decimal.set`：舍入配置的唯一来源是 `src/decimal.ts`。

## 错误

错误码：`INVALID_DECIMAL`、`SCALE_EXCEEDED`、`OUT_OF_RANGE`、`RATE_OUT_OF_RANGE`、`NEGATIVE_NOT_ALLOWED`、`INVALID_WEIGHT`、`RULE_VIOLATION`（业务规则，如折后价高于折前）、`INVARIANT_VIOLATION`（内部不变量被破坏）。

`MoneyError` 带 `Symbol.for` 全局品牌，`isMoneyError` 按品牌识别，同进程混载 ESM 与 CJS 两份构建产物时也互认（`instanceof` 做不到）。品牌只用于类型收窄，不是安全边界。

wire 映射不在内核：api-contracts `core/money-error-map.ts` 把输入类码映射到 `ERR.MONEY.*`，`RULE_VIOLATION` 映射到 `ERR.VALIDATION.FAILED`；不变量破坏与未知码走内部出口 `ERR.SYSTEM.ERROR`——换通用文案且不透传 context，内部性由映射表出口描述的 internal 标志单源。

## 测试

单测与实现同目录（`node:test` + tsx），覆盖边界表、恒等式与有理数对拍。运行：`pnpm test:packages`（先构建再跑内核与契约包两套单测，随 `pnpm gate` 与 `pnpm gate:full`）。
