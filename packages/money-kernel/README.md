# @butler/money-kernel

金额计算内核（独立包，纯计算，零框架依赖）。前后端共用同一套金额口径与公式，随包发布。

## 定位与边界

内核负责：十进制算术、量化与舍入、值域/小数位护栏、整数分桥、金额/数量/费率值对象。

内核不负责：数据库读写、事务与锁、HTTP/权限/审计、业务实体状态机、UI 展示格式化。

## 已确认决策

- 包形态：独立包 @butler/money-kernel（不并入 api-contracts）。
- 币种：无币种概念，金额为纯数值（不做多币种、不做 FX）。
- 舍入：half-up（商业口径），全内核唯一舍入模式。
- 位宽：金额、单价、数量、费率统一 2 位小数；当前无 4 位小数场景。
- 负数：内核允许负数（支持冲正、盘点差异），业务层再约束。
- 错误：编程错误抛异常（MoneyError），用户输入校验走错误码；不依赖框架。
- 迁移：新内核验证通过后走影子对比，再灰度切换。

## 位宽登记表（唯一事实源）

    | 类别                         | scale | 上限                 |
    | 金额（价格/金额/税额/折扣）   | 2     | 9999999999.99        |
    | 单价/成交单价                | 2     | 9999999999.99        |
    | 数量                         | 2     | 9999999999.99        |
    | 折扣率/税率                  | 2     | 0 ~ 100（百分比）     |
    
对应数据库现状：金额/数量列均为 decimal(12,2)，费率列 decimal(5,2)，无 4 位小数金额列。

## 不变量（可执行断言）

- 序列化往返：dec(text).toFixed(scale) 与规范化文本一致。
- 加后减还原：sub(add(a, b), b) == a。
- 取负对合：neg(neg(a)) == a。
- 舍入幂等：quantize(quantize(a)) == quantize(a)。
- 舍入单调：a <= b 则 quantize(a) <= quantize(b)。
- 负零归一：任何结果为 0 输出 0.00，绝不出现 -0.00。
- 值域上限：任何接受的值都 <= 登记表上限。

## 目录

    src/constants.ts    位宽 spec（defineSpec 冻结）与费率域常量
    src/errors.ts       MoneyError 与错误码
    src/decimal.ts      隔离十进制实例、引擎精度/舍入、dec 归一、文本形态
    src/numeric.ts      量化与边界校验（maxOf/quantize/round2/guard/assertFits）
    src/text.ts         canonical 文本唯一出口（textOf）
    src/arithmetic.ts   包内纯算术（不对外导出；加/减/负/绝对/乘/除/比较）
    src/types.ts        Money / Quantity / Rate 值对象
    src/index.ts        公共出口

## 公共 API 一览

    Money / Quantity / Rate                  值对象（业务唯一入口）
    lineAmountFromPrice / applyDiscountRate / applyOrderDiscount / taxOf / grossOf / inclusiveSplit / allocate / invoiceReference   公式层
    MoneyError / MoneyErrorCode              错误类型与错误码
    DecimalSpec / MONEY_SPEC 等              位宽描述符（constants）
    dec / MoneyDecimal / round2              物理原语出口（入参归一、共享实例、金额量化；业务路径优先值对象）
    （text / arithmetic 仍为包内内部层，不对外导出）

## 公式层（P2）

- lineAmount(折后单价, 数量) = round2(单价 × 数量)（底层，入参须已折后）
- lineAmountFromPrice(不含税单价, 折扣率, 数量) = lineAmount(applyDiscountRate(单价, 折扣率), 数量)（组合，推荐对外用）
- applyDiscountRate(单价, 折扣率) = round2(单价 × 折扣率/100)，折扣率 0–100（0 = 全免/赠品）
- discountRateOf(折前单价, 折后单价) = round2(折后 / 折前 × 100)，钳入 0–100，原价 0 归 100.00
- reconcileDiscountRate(折前单价, 折后单价, 客户端折扣率) => 折后 ≤ 折前，正算成立保留入参率，否则反算覆盖
- applyOrderDiscount(折前价税合计, 优惠) => 校验 0 ≤ 优惠 ≤ gross，越界报错（不钳制）；返回 discount 与 net
- taxOf(行金额, 税率) = round2(金额 × 税率/100)，价外税
- grossOf(net, tax) = net + tax
- inclusiveSplit(价税合计, 税率) => net = round2(价税合计/(1+税率))，tax = 价税合计 − net
- taxOf / grossOf：净额可为负（冲正/红字），税额随符号；开票要求净额非负由业务层保证
- inclusiveSplit：极小金额下 net 舍入可能使 tax=0，但 net + tax ≡ 价税合计 恒成立
- allocate(总额, 权重) => 最大余数法，Σ份额 ≡ 总额
- invoiceReference(行快照, 优惠) => net/tax/gross 与逐行净额，net + tax ≡ gross；优惠越界报错（与 applyOrderDiscount 同口径）
- sumMoney(...) => Σ
- 舍入边界：Money.from 构造即量化到 2 位，公式内部不再重复 round2

## 值对象 API

- Money.from / Quantity.from：严格构造，小数位超位宽抛错，不静默舍入。
- Money.round / Quantity.round：显式 half-up 量化构造，公式结果用。
- Money.sum / Quantity.sum：同量纲合计，空数组返回 0。
- plus / minus / negated / abs / compare / equals / isZero / isNegative：同量纲精确运算与比较。
- toWire / toJSON：唯一序列化出口（canonical 文本）。
- toDecimal：计算访问器（计算用，禁止用于格式化输出；全仓 lint 校验禁止 .toDecimal().toFixed/.toNumber 绕过出口）。
- 位宽与上限由 DecimalSpec(precision, scale) 统一描述，上限经 maxOf 推导。
- 底层 arithmetic 不对外导出：业务只通过 Money/Quantity 方法与公式函数运算。
- decimal.ts 是唯一值导入 decimal.js 的文件；其余文件只用 import type（全仓脚本校验）。

## 出口约定

- 计算用 toRatio() / toDecimal()；序列化唯一出口 toWire()。
- 禁止对访问器结果自行 toFixed 拼接输出，避免格式口径散写。
- Rate 只暴露 toRatio() 与 toWire()，不暴露百分数访问器。

## 品牌与类型识别

- Money / Quantity / Rate / MoneyError 均带 `Symbol.for` 全局品牌，`instanceof` / `isX` 跨 ESM·CJS、跨打包副本安全。
- 品牌仅用于**类型收窄**，不是安全边界；不可信数据一律走 wire（字符串）+ `from` 重建，勿信任反序列化对象。

## 错误码

INVALID_DECIMAL、INVALID_WEIGHT、OUT_OF_RANGE、SCALE_EXCEEDED、DIVISION_BY_ZERO、RATE_OUT_OF_RANGE、NEGATIVE_NOT_ALLOWED、INVARIANT_VIOLATION。

category 由 code 唯一决定（MONEY_ERROR_META）：INPUT / DOMAIN / INTERNAL。

内核 → wire 映射（服务层按表翻译）：INPUT 类（INVALID_DECIMAL / INVALID_WEIGHT / OUT_OF_RANGE / SCALE_EXCEEDED / RATE_OUT_OF_RANGE）→ ERR.MONEY.INVALID（OUT_OF_RANGE 映射 ERR.MONEY.OUT_OF_RANGE）；DOMAIN 类（DIVISION_BY_ZERO / NEGATIVE_NOT_ALLOWED）→ 4xx 业务错误；INTERNAL（INVARIANT_VIOLATION）→ 500。

## 测试策略

- 单元与边界表：0、负数、±上限、超位宽、科学计数法、空串、-0。
- 属性测试：加后减还原、取负对合、舍入幂等、舍入单调、canonical 文本。
- 后续 P2/P3 增加：分摊守恒（Σ份额 == 总额）、价税恒等（net + tax == gross）、序列化往返、差分对拍。

运行：pnpm --filter @butler/money-kernel test

## 迁移计划

P6 影子对比：线上请求同时跑新旧内核，差异日志为零后再切读路径，最后切写路径，旧实现下线。全程可回滚。
