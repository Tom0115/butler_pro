# 钱相关设计（金额口径）

> 金额口径的**实现层**在 `@butler/money-core`（契约包再导出）。
> 范围：金额与价税口径。成本/毛利/均价未采用（进货价纯人工参考价，见 `backend.md`）；往来账余额口径见 fund 服务。
> 目标：钱的正确性不依赖「写代码时小心」，靠**结构保证 + 主动校验**。

## 五条底线

1. **十进制运算，全程无浮点；wire 恒为字符串**——钱的算术只发生在服务端 decimal.js（Prisma 的 Decimal 即其封装，经 `common/utils/money.ts` 使用）。API 传输层金额/数量**一律 canonical 十进制文本**（两位小数固定 `"12.30"`；内核另保留 4 位成本工厂，当前无 DB 消费字段）。JS number 只允许出现在分摊的整数分内部域（值恒为 2^53 内精确整数）与前端展示终点（ECharts 等经 `moneyToNumber` 转换）。
2. **计算收口**——所有金额算术只存在于 `server/src/common/utils/money.ts`（add/sub/mul/div/round/allocate/applyDiscountRate/lineAmount），业务代码禁止散写 `qty * price`；业务侧传入 string/Decimal，**禁止** `Number(decimal)` 后再算术。前端算术收口 `client/src/utils/money.ts`（同口径），页面禁止散写 `Math.round(v * 100) / 100`。
3. **舍入策略显式且唯一**——四舍五入（half-up）；行金额 = 数量 × 单价后**立即 round2**，单据总额 = 各行金额相加；同一链路绝不混用「先舍入再求和」与「先求和再舍入」。
4. **计算结果不落库**——金额合计/税额由服务层算，前端不传不存计算结果（往来账余额即此原则的另一实例：全流水推导、零存储，收款单与销售单解耦）。
5. **每笔钱可对账**——恒等式随时可验，不一致即 bug 停手排查（见「对账防线」）。

## wire 格式（string 模式）

- **canonical 形态**：金额/数量 = `^-?\d+\.\d{2}$` 固定两位（内核另保留四位成本工厂 `costDtoSchema`，当前无消费字段），拒绝 `"12"`/`"-0.00"`/科学计数；正负号语义由字段选择（盘点差异数量/退换差价用带符号工厂）。
- **输入输出均 strict string**：请求体输入工厂（`moneySchema`/`signedMoneySchema`/`quantitySchema`）只接受字符串文本（1~2 位小数均可），**number 一律拒绝不归一**；响应体 DTO 工厂（`moneyDtoSchema`/`signedMoneyDtoSchema`/`quantityDtoSchema`/`costDtoSchema`）只接受 canonical 文本**绝不归一**——两侧任何一处漏改在 dev 运行时校验立即暴露。
- **值域护栏纯字符串实现**：正则已锁形态，上限比较 ⟺ 去前导零后整数部分位数 ≤ 上限整数位数（10 位整数最大即 9999999999.99），**契约包零浮点**。
- **折扣率例外**：比率是计算参数非计量值，wire 保持 number。
- **序列化唯一出口**：server money.ts 的 `moneyText`/`qtyText`/`costText`（= round2/round4 后 toFixed）；响应组装禁止散写 `Number(x)`/`toFixed(x)`——改共用 DTO 字段后必须 grep 该 DTO 全部引用端点逐一核对（坑 ⑩）。

## money-core 防御契约

- **MoneyError 领域错误**：所有函数对非法输入 fail-fast 抛 `MoneyError`（错误码即契约 `ERR.MONEY` 叶子值 `MONEY_INVALID`/`MONEY_OUT_OF_RANGE`），绝不产出 NaN/Infinity/超位宽值；**全局异常过滤器统一承接**（MoneyError → HTTP 200 + 对应 ERR.MONEY 码），服务层无需散写 try/catch，避免泛化 500。
- **Decimal.clone 隔离配置**：`Decimal.clone({ precision: 50, rounding: HALF_UP })`，不用全局 `Decimal.set`（会污染进程内其他 decimal.js 使用方）；precision 50 保证中间乘除不被静默舍入。
- **外部 Decimal 实例必须归一（2026-10-22 审计）**：`dec()` 对 `Decimal.isDecimal(v)` 的入参**不能原样放行**——decimal.js 的 `times/div` 结果精度取接收者实例的构造器配置，而 Prisma 的 Decimal 是默认 precision 20 的另一个 clone。原样放行时 `mul(Prisma('9999999999.99'), '9999999999.99')` 得 `99999999999800000000`（丢 .0001），string 入参才是 `...0000.0001`。现在 `dec()` 用 `constructor === MoneyDecimal` 判定并 `new MoneyDecimal(v.toString())` 归一（**注意各 clone 共享 prototype，`instanceof` 恒真，无法区分**）。**客户端 `client/src/utils/money.ts` 的同款判定已同步**（2026-10-22）。
- **前端镜像层必须有对拍测试（2026-10-22）**：`client/src/utils/money.ts` 是**手抄的第二份公式**（`lineAmountText`/`taxText`/`discountPriceText` 等逐条镜像内核规则，因为要宽容入参、不能直接调内核）。抄得再准也会漂移——`client/src/utils/money-equiv.test.ts` 用固定种子随机 2000+ 组断言「合法输入上客户端 ≡ 内核，逐分一致」，并单独锁住有意的宽松差异（非法输入归 0）。此测试红了就说明两份实现已分叉，按内核为准改客户端。
- **页面禁止浮点金额算术（2026-10-22）**：金额/数量的一切乘除取整必须走 `utils/money`（`moneyText`/`lineAmountText`/`sumText`/`subText`，Decimal half-up），**禁 `Number(x).toFixed(2)` 与 `Math.round(n*100)/100`**。`pnpm lint` 的 check-design-tokens 已加规则十一自动拦（豁免 `utils/money.ts`/`format.ts`/`capital.ts`/演示页）。起因：进货开单预览写浮点乘，`0.15 × 0.10` 预览 `0.01` 而服务端 `lineAmount` 落库 `0.02`——**落库一直对，但用户看到的预览与单据不一致**。
- **-0 归一**：所有输出出口统一归一，杜绝 `"-0"` 落库/外显。
- **值域护栏**：`round2` 出口按 DB 位宽封顶（decimal(12,2) 上限 9999999999.99）、`round4` 按预留的 4 位工厂上限（999999.9999；当前无 DB 字段消费），超限抛 `MONEY_OUT_OF_RANGE`；护栏同时保证 decimal.js toString 永不输出指数形式（decimal.js 对 ≥1e21 输出 `1e+21`）。**注意百分数/比率类派生值不走 guard2**——偏差百分比（`server/src/modules/product/item/shared/product-sale-avg.ts` 的 `deviationPct`）可以把金额上限放大两个数量级，套 `round2` 会被误拦成「金额超范围」，应只用 Decimal 自身 `toDecimalPlaces`（2026-10-21 审计）。
- **number 全域禁入**：`DecInput = string | Decimal`（Prisma decimal 读取值经 `Decimal.isDecimal` 跨实例识别放行），运行时收到 number 一律 MoneyError fail-fast，杜绝双精度尾数污染半入边界。折扣率的 rate 入参是唯一保留的 number 形参（计算参数非金额）。`dec()` 对 string 先过契约同源形态预检（`isMoneyTextShape`，最宽按成本 4 位小数，拒绝 `"1e3"`/`"+5"`/`".5"`/超 4 位小数等非人类可读形态），值域仍由出口 guard2/guard4 按字段位宽把关。
- **整数分换算**：`toCents`/`fromCents` 是内核**唯一** number 边界——先 round2 归一再乘 100，decimal(12,2) 分值 ≤1e12 在 2^53 内恒精确，超安全整数抛错；当前无内核外消费方（能力与测试保留）。
- **wire 文本出口**：`moneyText`/`qtyText`（canonical 两位）/`costText`（canonical 四位）是响应组装唯一出口，含 -0 归一与值域护栏；契约 DTO 工厂按此形态强校验。`neg(v)` 供 changeStock 等 DecInput 入参取负（禁止 `-qty` 数字化）。`MAX_MONEY_2/4` 上限常量唯一来源 = 契约包（canonical 文本），server 侧 `new Decimal` 直接消费。
- **落库出口用 Strict 版（2026-10-22 加固）**：`moneyTextStrict`/`costTextStrict` 与普通出口同值，但**拒绝超过 2/4 位小数的入参**而不是静默 round2。原因：`guard2` 只查量级，`add('1.2345','0')` 这种 4 位小数能一路静默通过，最后交给 `decimal(12,2)` 列**静默四舍五入**——内存算出的值和真正落库的值已不是同一个数，账面上却看不出异常。中间计算照旧用 `round2`/`mul`（那里需要高精度），**只在"这个值必须已经取整过"的落库点上用 Strict**。

## 折扣率与行金额

- **折扣率为百分比语义**：`80 = 8 折`、`100 = 无折扣`，合法范围 0.01–100（免费与负折扣不合法）；rate 是 number，money.ts 内部经 `String(rate)` 精确计算。
- **唯一取整点在折扣价**：`折扣价 = round2(单价 × 折扣率 / 100)`（`applyDiscountRate`）；**行金额 = round2(折扣价 × 数量)**（`lineAmount`，数量支持两位小数如 0.5kg）。

## 价税计算链（价外税口径，应收 = 价税合计）

- **行链（前后端同源 money-core）**：不含税单价 → 折扣价 → 行不含税金额 A（lineAmount）→ **行税额 T = round2(A × 税率/100)（taxOf，计入应收）** → 行价税合计 G = A + T（两位精确加法）。系统不判断税率合法性（0–100 自由输入，默认 0 = 不加收），填几客户多付几。
- **头链**：折前价税合计 = ΣG；**应收 = totalAmount = ΣG − 整单优惠**（applyOrderDiscount，钳 0 ≤ 优惠 ≤ ΣG）；`tax_total` = ΣT 表头快照。退回/换出/差价同为价税合计口径。
- **开票参考（纯展示派生不落库）**：money-core `invoiceReference(items, discount)`——无优惠 = 不含税/税额/价税直接取行快照；有优惠 = 优惠按行价税占比 allocate 分摊到行、行内 `inclusiveSplit` 倒挤（不含税 = round2(净价税 ÷ (1+税率))、税额 = 净价税 − 不含税），恒等 **net + tax ≡ 价税合计 ≡ 应收** 一分不差。开单页预览与 detail 服务端同一函数，预览 = 展示。
- **报表口径（2026-10-22 修正）**：销售额 = **与开票参考同源的不含税净额**——有优惠单逐单走 `invoiceReference`（优惠按行价税占比摊到行、行内倒挤），无优惠单即 Σ行金额；`其中税额` 同源。任何维度恒等 `净额 + 税额 ≡ 应收`。**禁用 `Σ(total_amount − tax_total)`**：`tax_total` 是折前快照、`total_amount` 是折后净额，有优惠时两者不同基（实测 100+13%税、优惠 10：旧式 90.00/13.00，正确 91.15/11.85；100% 优惠还会算出 −13.00 → DTO 拒负 → 整页 zod parse 失败）。仪表盘今日/本月销售 = 应收口径（含税净额，钱视角）。
- **报表维度一致性**：product 维度必须 LEFT JOIN products 纳入自定义行（`COALESCE(p.name, i.product_name, '自定义商品')`），否则自定义行金额凭空消失（实测差 4.00）；`orderCount` 在 product 维度是「含该商品的不同单数」（COUNT DISTINCT 单 id），不是明细行数；排序一律用数值（`ORDER BY total::numeric` 或在应用层按 Decimal 比较），禁止按 `::text` 别名排序（字典序会把 9.00 排在 100.00 前）。
- **坑 ㊻**：订单级金额（total/tax_total）与明细 join 聚合时会按行数**扇出重复计数**——净额聚合必须用标量子查询与明细聚合分开。

## 分摊算法（最大余数法）

优惠分摊（开票参考按行价税占比摊）等场景统一走 money.ts 的 `allocate`：按比例取理论值（高位小数）→ 全部向下取到分 → 尾差按小数部分降序逐份 +1 分。**保证 Σ分摊 ≡ 被分摊总额，一分不差**；仅接受非负总额，负数场景显式报错。典型守恒用例：100 元分 3 份 = 33.34/33.33/33.33。

**内部实现 = BigInt 精确整数分**：权重统一 ×10^k（k = 最大小数位，≤30）升为 BigInt 整数，理论份额 `W_i×T/S` 的整除商与余数直接给出 floor 与「小数部分」，零 number、零 precision 近似；权重受 guard2 位宽约束（金额/数量量纲），两者共同保证升整零舍入，余数恒在 `[0, n)` 并有断言兜底。

## 事务与并发

- 钱+库存写操作单事务（B1/B6），事务内顺序固定：锁库存行 → 改库存 → 写流水 → 写/改单据。
- 编辑已生效单据先过乐观锁（B3），「单据已被他人修改」优先于一切金额计算。
- **客户外键一律 RESTRICT（2026-10-22 审计）**：`sales_orders.customer_id` / `sale_return_orders.customer_id` 原为 `ON DELETE SET NULL`——删除客户会把赊账单据变成「散客 + 赊账」，应收从所有客户余额聚合里**静默消失**（只有对账⑥能事后发现）。删除入口另有应用层四类引用预检（销售/退货/收款/期初）；客户的正确退出方式是**停用**。
- **带货退货的客户必须与原单一致**：`sale_return` create/update 在关联原单时强制 `customerId = 原单.customerId`（漏传则兜底，不一致则拒绝），否则 A 的应收不减、B 的余额被冲，两个客户往来账同时错。
- **幂等占位是租约，不是墓碑**：业务失败必须删除 `pending` 占位（`releaseIdempotencySlot`，由 ResponseInterceptor 的 catchError 调用），否则一次校验失败会把该提交意图钉死到租约到期（`PENDING_LEASE_SECONDS` = 3 分钟，实测超退确认「首提被拒 → 同键重提」必然失败）。**catchError 覆盖不到超时**（外层 `timeout()` unsubscribe 内层流），故 pending 另设租约：超龄即被同键重试原子回收（坑 155）。只删/只回收 `pending`，`completed` 永不删除（响应故障时重试必须回放首次结果）。

## 对账防线（主动校验）

对账能力**两件套**：`server/scripts/money-reconcile.sql`（十式明细，psql 直跑看差异行）+ `server/scripts/money-reconcile.ts`（同十式只取 count，`pnpm reconcile`，有差异即非 0 退出码，已接入 `pnpm gate:full`）。现存十式：

1. 库存 = Σ该商品全部流水（A1）
2. 销售价税恒等：`tax_total = Σ明细 tax_amount` 且 `total_amount + discount_amount = Σ明细(amount + tax_amount)`——任一状态单据都必须满足
3. 退货退款恒等：`return_amount = Σ明细(amount + tax_amount)`
4. 进货金额恒等：`total_amount = Σ明细 amount`
5. 流水结存链：每条 `inventory_records.after_qty` = 该商品按 id 升序的 change_qty 累计（① 只守端点）
6. 散客恒现结：`customer_id` 为空则 `settlement = cash`
7. **行级公式**（2026-10-22 补）：`amount = round2(qty×unit_price)`、`tax_amount = round2(amount×tax_rate/100)`（销售/退货/进货；Postgres ROUND 与 HALF_UP 同口径）
8. **退货归属**（2026-10-22 补）：关联原单的退货，客户与结算必须与原单一致
9. **值域**（2026-10-22 补）：`write_off_amount ≥ 0`、期初欠款 `amount > 0`
10. **表头符号**（2026-10-22 补）：应收/税额/优惠/退款/进货金额均非负

任一不满足返回差异清单。**客户往来余额恒等式不纳入**：余额无存储字段，本身即四类流水聚合的定义，SQL 重算等于与自己比对（恒真）；其防线是全流水推导零存储（改即生效自动纠偏）。

> **调度已落地（2026-10-22）**：`scripts/money-reconcile.sh`（Linux cron）/ `.ps1`（Windows 计划任务），每日 02:30，与备份同形态（宿主机 cron + `docker compose exec postgres psql`，不依赖 app 容器存活）。判定不靠 psql 退出码——SQL 文件末尾生成一个 DO 块逐式数差异行，非 0 即 `RAISE EXCEPTION`。恒等式只在 `server/scripts/money-reconcile.ts` 的 CHECKS 定义，`.sql` 是 `pnpm reconcile:emit` 的生成物，`pnpm reconcile:check` 防止两边漂移（漂移的后果是"永远绿"，比没有对账更危险）。

## 数据库层兜底（2026-10-22 审计补）

应用层护栏之外，DB 现在也挡（迁移 `20261022160000_money_check_constraints`）：

- 金额/税额/优惠/退款/进货金额 `>= 0`；单据明细数量 `> 0`；税率与折扣率在 0–100。
- `payments.write_off_amount >= 0`、`opening_debts.amount > 0`、盘点实盘数 `>= 0`。
- **`inventories.qty` / `inventory_records.change_qty` 刻意不加非负约束**——负库存是合法台账状态（C2：实物已出、账未入）。
- `stocktakings` 部分唯一索引 `WHERE status='draft'`：把"同时只允许一张录入中盘点单"从 check-then-act 升级为 DB 互斥（并发创建第二个直接 P2002 → guardDb 翻成 `DRAFT_EXISTS`）。


## 契约与前端边界

- 契约包金额/数量校验统一走契约包 `money.ts`（常量 + 纯字符串谓词 + schema 工厂三合一，与 server 侧 `common/utils/money.ts` 计算内核成对）：输入 `moneySchema`/`signedMoneySchema`/`quantitySchema`，响应 DTO `moneyDtoSchema`/`signedMoneyDtoSchema`/`quantityDtoSchema`/`costDtoSchema`。形态用正则锁死、值域纯字符串位数判断，附 DB 位宽护栏；各模块禁止再散写 `z.number()` 金额字段或 `multipleOf(0.01)`。
- **形态/值域规则单一事实源**：`isMoneyTextShape`/`isMoneyTextInRange`/`isCanonicalMoneyText` 纯字符串谓词导出自契约包，schema refine 与 server `dec()` 形态预检共用同一实现，两层规则不可能漂移。**折扣率保持 number**（`discountRateSchema`）；折扣率范围常量 `MIN`/`MAX_DISCOUNT_RATE` 唯一来源亦为契约包，schema 校验与 server `applyDiscountRate` 共用。
- **公共校验面用扁平具名导出**（与 `ERR`/`xxxContracts` 的对象聚合分工：领域契约用对象、公共校验物用具名导出）——不引入命名空间双轨（同一事物两种写法即歧义）。契约消费面显著扩大（多端/多人）时再评估。
- 前端金额预览统一走 `client/src/utils/money.ts`（decimal.js，与服务端 half-up 同口径的 `moneyText`/`lineAmountText`/`sumText`/`subText`/`discountPriceText`/`discountRateOf`/`cmpMoney`/`isNegMoney`），保证「预览 = 落库」；金额/数量输入一律 `MoneyInput` 或 ProTable entry 形态的 decimal 列（字符串受控、出参恒为 string——`n-input-number` 的 number 值违反 strict string 契约禁用，min/max 用字符串字面量）；金额比较只用 `cmpMoney`，禁止文本直接 `<` 比较（字典序会错）或 `Number()` 后算术；`moneyToNumber` 仅限图表等展示终点。计算结果不提交，落库仍以服务端为准。
- 大写金额转换（送货单打印）收口 `client/src/utils/capital.ts`，输入 canonical 文本、按字符串位取角分，与展示共用同一舍入口径。
- **报表/仪表盘时间窗口参数形态配列类型**：`@db.Date` 列传 `'YYYY-MM-DD'` 字符串并显式 `::date` 收口；时刻列（timestamptz）raw SQL 传 beijingDayStart 折算的 ISO 带 Z 串 + `::timestamptz` 收口，**禁 `::timestamp`**（裸文本按会话时区解释，坑 ⑪/73）。两类都禁止把 JS Date 直接交给 raw SQL——东八区零点的 Date 经驱动序列化后日期退回一天，「今日」会静默变成「昨日」（坑 ⑪）。
- **raw SQL 文本出口纪律（坑 ⑬）**：`::text` 输出直接喂 money 链路的，乘法聚合一律 `ROUND(..., 2)` 收口——Postgres numeric 乘法 scale 相加（12,2 × 12,4 = 6 位小数），裸文本会被 `dec()` 形态预检拒绝；Postgres `ROUND(numeric)` 半远离零与 HALF_UP 同口径。`report-sql.test.ts` 以源码扫描兜底。

## 改动纪律

- money-core / `common/utils/money.ts` 属「改必须带测试」核心服务：单测必含尾差用例（分摊除不尽、边界钳制）；改金额口径必须带测试。
- **派生值选舍入函数的两条判据**（2026-10-21 审计）：① 落库/外显的**金额**才用 `round2`（含值域护栏）；② **比率/百分数/偏差**类派生值用 Decimal 自身 `toDecimalPlaces(2)`，不套 `guard2`。用错会把正常业务值误判成「金额超范围」而 500。
- **契约层已校验 ≠ 内核可跳过**：`invoiceReference` 的「无优惠」与「有优惠」两条分支曾对同一非法税率行为不一致（前者从不校验）。凡同一函数的多个分支读同一入参，校验必须前置到分支之前。
