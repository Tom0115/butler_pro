# 钱相关设计（金额 / 成本 / 余额）

> 原 AGENTS 9.10 迁入（2026-09-22 分层拆分）。金额口径的实现层在 @butler/money-core。


> 目标：钱的正确性不依赖"写代码时小心"，靠**结构保证 + 主动校验**。

### 五条底线

1. **十进制运算，全程无浮点；wire 恒为字符串（2026-09-04 string 模式；2026-09-05 strict string）**——钱的算术只发生在服务端 decimal.js（Prisma 的 Decimal 即其封装，经 `common/utils/money.ts` 使用）。API 传输层金额/数量**一律 canonical 十进制文本**（两位小数固定 `"12.30"`、成本四位 `"1.2345"`），JS number 只允许出现在两处：FIFO/分摊的整数分内部域（值恒为 2^53 内精确整数）与前端展示终点（ECharts 等经 `moneyToNumber` 转换）。
2. **计算收口**——所有金额算术只存在于 `server/src/common/utils/money.ts`（add/sub/mul/div/round/allocate/applyDiscountRate/lineAmount），业务代码禁止散写 `qty * price`；业务侧传入 string/Decimal，**禁止** `Number(decimal)` 后再算术。前端算术收口 `client/src/utils/money.ts`（同口径），页面禁止散写 `Math.round(v * 100) / 100`。
3. **舍入策略显式且唯一**——四舍五入（half-up）；行金额 = 数量 × 单价后**立即 round2**，单据总额 = 各行金额相加；同一链路绝不混用"先舍入再求和"与"先求和再舍入"。成本/均价中间值保留 4 位（round4），落库前舍入到字段位宽。
4. **余额零存储，流水即真相**——应付/应收余额、单据付款状态一律实时推导（规则 E1/E5）；冗余字段（payment_status、paid_amount）只是推导结果缓存，永远可用流水重算校验。
5. **每笔钱可对账**——恒等式随时可验，不一致即 bug 停手排查（见"对账防线"）。

### string 模式 wire 格式（2026-09-04 定稿）

- **canonical 形态**：金额/数量 = `^-?\d+\.\d{2}$` 固定两位（成本 `^-?\d+\.\d{4}$` 固定四位），拒绝 `"12"`/`"-0.00"`/科学计数；正负号语义由字段选择（期初余额/盘点差异/毛利用带符号工厂）。
- **输入输出均 strict string（2026-09-06 收紧）**：请求体输入工厂（`moneySchema/signedMoneySchema/quantitySchema`）只接受字符串文本（1~2 位小数均可），**number 一律拒绝不归一**——2026-09-04 起的 number 容差归一（normalizeMoneyInput）是前端 stringMode 迁移期的过渡设计，前端全量 stringMode + Excel 导入文本归一落地后移除（容差留着会掩盖前端漏改）；响应体 DTO 工厂（`moneyDtoSchema/signedMoneyDtoSchema/quantityDtoSchema/costDtoSchema`）只接受 canonical 文本**绝不归一**——两侧任何一处漏改在 dev 运行时校验立即暴露。
- **值域护栏纯字符串实现**：正则已锁形态，上限比较 ⟺ 去前导零后整数部分位数 ≤ 上限整数位数（10 位整数最大即 9999999999.99），**契约包零浮点**（2026-09-06 strict string 后输入侧不再有 number 归一层，normalizeMoneyInput 已删除）。
- **折扣率例外**：比率是计算参数非计量值，wire 保持 number；**FIFO 例外**：fund-fifo 整数分核销是内部实现不经 wire。
- **序列化唯一出口**：server money.ts 的 `moneyText/qtyText/costText`（= round2/round4 后 toFixed）；响应组装禁止散写 `Number(x)`/`toFixed(x)`——改共用 DTO 字段后必须 grep 该 DTO 全部引用端点逐一核对（已知坑⑩）。

### money.ts 防御契约（2026-09-02 二次评审补强）

- **MoneyError 领域错误**：所有函数对非法输入 fail-fast 抛 `MoneyError`（错误码即契约 `ERR.MONEY` 叶子值 `MONEY_INVALID`/`MONEY_OUT_OF_RANGE`），绝不产出 NaN/Infinity/超位宽值；**全局异常过滤器统一承接**（MoneyError → HTTP 200 + 对应 ERR.MONEY 码，2026-09-05 落地于 GlobalExceptionFilter，服务层无需散写 try/catch），避免泛化 500。
- **Decimal.clone 隔离配置**：`Decimal.clone({ precision: 50, rounding: HALF_UP })`，不用全局 `Decimal.set`（会污染进程内其他 decimal.js 使用方）；precision 50 保证中间乘除不被静默舍入。
- **-0 归一**：所有输出出口统一归一，杜绝 `"-0"` 落库/外显。
- **值域护栏**：`round2` 出口按 DB 位宽封顶（decimal(12,2) 上限 9999999999.99）、`round4` 按 decimal(12,4) 上限 999999.9999，超限抛 `MONEY_OUT_OF_RANGE`；护栏同时保证 decimal.js toString 永不输出指数形式（decimal.js 对 ≥1e21 输出 `1e+21`）。
- **number 全域禁入（2026-09-05 strict string 定稿）**：`DecInput = string | Decimal`（Prisma decimal 读取值经 `Decimal.isDecimal` 跨实例识别放行），运行时收到 number 一律 MoneyError fail-fast，杜绝双精度尾数污染半入边界——此前"number 经 toString 进 Decimal"的容差通道已移除。折扣率的 rate 入参是唯一保留的 number 形参（计算参数非金额，见下）。`dec()` 对 string 先过契约同源形态预检（`isMoneyTextShape`，最宽按成本 4 位小数，拒绝 "1e3"/"+5"/".5"/超 4 位小数等非人类可读形态），值域仍由出口 guard2/guard4 按字段位宽把关。
- **整数分换算（2026-09-04 新增；2026-09-05 收口为唯一 number 出口）**：`toCents`/`fromCents` 是全模块**唯一** number 边界，供 FIFO 核销整数精确比较/累加——先 round2 归一再乘 100，decimal(12,2) 分值 ≤1e12 在 2^53 内恒精确，超安全整数抛错；核销引擎（fund-fifo.ts）**入参 DecInput、出口一律整数分**（allocateFifo 返回分值 Map、derivePaymentStatus 收分值），转元文本由调用方 `moneyText(fromCents(cents))` 完成，禁用 epsilon 比较。
- **wire 文本出口（2026-09-04 string 模式新增）**：`moneyText`/`qtyText`（canonical 两位）/`costText`（canonical 四位）是响应组装唯一出口，含 -0 归一与值域护栏；契约 DTO 工厂按此形态强校验。`neg(v)` 供 changeStock 等 DecInput 入参取负（禁止 `-qty` 数字化）。`MAX_MONEY_2/4` 上限常量唯一来源 = 契约包（canonical 文本），server 侧 `new Decimal` 直接消费。

### 折扣率与行金额（M4 开单口径，2026-09-02 确认需求）

- **折扣率为百分比语义**：`80 = 8 折`、`100 = 无折扣`，合法范围 0.01–100（免费与负折扣不合法）；rate 是 number，money.ts 内部经 `String(rate)` 精确计算。
- **唯一取整点在折扣价**：`折扣价 = round2(单价 × 折扣率 / 100)`（`applyDiscountRate`）；**行金额 = round2(折扣价 × 数量)**（`lineAmount`，数量支持两位小数如 0.5kg）。（原"最低售价拦截"条目随该功能 2026-09-12 移除而删除）

### 价税计算链（2026-09-26 价外税口径，应收 = 价税合计）

- **行链（前后端同源 money-core）**：不含税单价 → 折扣价 → 行不含税金额 A（lineAmount）→ **行税额 T = round2(A × 税率/100)（taxOf，计入应收）** → 行价税合计 G = A + T（两位精确加法）。系统不判断税率合法性（0–100 自由输入，默认 0 = 不加收），填几客户多付几。
- **头链**：折前价税合计 = ΣG；**应收 = totalAmount = ΣG − 整单优惠**（applyOrderDiscount，钳 0 ≤ 优惠 ≤ ΣG）；`tax_total` = ΣT 表头快照。收款/现结/FIFO/余额/应收冲减全下游消费 totalAmount 自动含税；退回/换出/差价同为价税合计口径。
- **开票参考（纯展示派生不落库）**：money-core `invoiceReference(items, discount)`——无优惠 = 不含税/税额/价税直接取行快照；有优惠 = 优惠按行价税占比 allocate 分摊到行、行内 `inclusiveSplit` 倒挤（不含税 = round2(净价税 ÷ (1+税率))、税额 = 净价税 − 不含税），恒等 **net + tax ≡ 价税合计 ≡ 应收** 一分不差。开单页预览与 detail 服务端同一函数，预览 = 展示。
- **报表口径**：销售额 = 不含税净额 Σ(total_amount − tax_total)、其中税额单列、毛利 = 不含税净额 − 成本（税是代收代付不是利润）；仪表盘今日/本月销售 = 应收口径（含税净额，钱视角）。
- **注意（坑）**：订单级金额（total/tax_total）与明细 join 聚合时会按行数**扇出重复计数**——净额与成本必须各用标量子查询分开聚合（2026-09-26 dashboard 毛利虚高实测踩中后修正）。

### 分摊算法（最大余数法）

运费摊销（A6）、FIFO 核销（E5）、后续优惠分摊统一走 money.ts 的 `allocate`：按比例取理论值（高位小数）→ 全部向下取到分 → 尾差按小数部分降序逐份 +1 分。**保证 Σ分摊 ≡ 被分摊总额，一分不差**；仅接受非负总额，负数场景显式报错。典型守恒用例：100 元分 3 份 = 33.34/33.33/33.33。

**内部实现 = BigInt 精确整数分（2026-09-05）**：权重统一 ×10^k（k = 最大小数位，≤30）升为 BigInt 整数，理论份额 `W_i×T/S` 的整除商与余数直接给出 floor 与"小数部分"，零 number、零 precision 近似；权重受 guard2 位宽约束（金额/数量量纲），两者共同保证升整零舍入，余数恒在 `[0, n)` 并有断言兜底。

### 余额与核销（推导层，零存储）

- 余额公式见规则 E1，全部由流水实时求和；改单/改付款/删付款不存在"余额忘了更新"这类 bug 面。
- FIFO 推导 = 该往来方单据按业务日期+id 升序排队，收付款流水按时间正序逐张冲抵 → 单据已付金额与付款状态；多付自然溢出为负余额（预付）。推导逻辑收口 fund 模块单一函数；每次收付款增/改/删后**重算该往来方全部单据状态**并刷新冗余字段，与收付款写入同一事务。
- **重算并发串行化（2026-09-04 重构）**：`recalcCustomerOrders`/`recalcSupplierOrders` 入口先 `SELECT ... FOR UPDATE` 锁 customers/suppliers 行，"读快照 → 算 → 写"全程串行，杜绝 READ COMMITTED 下并发事务用陈旧快照覆盖 paid_amount/payment_status。
- **现结流水关联 = 结构化列（2026-09-04 重构）**：`payment_records.settle_order_no` 绑定销售单号（部分唯一索引兜底重复现结），删除/识别一律按该列精确匹配；remark 同文本仅作展示，禁止再用 remark 前缀做关联识别。
- 千级单据内存推导毫秒级，不做优化。

### 事务与并发

- 钱+库存写操作单事务（B1/B6），事务内顺序固定：锁库存行 → 改库存 → 写流水 → 写/改单据 → 刷新冗余金额字段。
- 编辑已生效单据先过乐观锁（B3），"单据已被他人修改"优先于一切金额计算。
- 余额是推导值，天然无并发写冲突，不锁余额。

### 对账防线（主动校验）

对账能力（M3 起管理端点，M5 补全；上线后每日定时跑并写日志）校验四组恒等式；**只读 SQL 版已落地 `server/scripts/money-reconcile.sql`（2026-09-04）**，psql 直跑，四组差异必须全为 0 行（③ 为逐客户清单供人工核对）：

1. 库存 = Σ该商品全部流水（A1）
2. 往来余额 = 期初 ± Σ相关流水（E1）
3. 单据已付金额 = FIFO 推导值（冗余字段未被漏刷；散客现结单无流水、开单即收清，不在校验范围）
4. 销售价税恒等（2026-09-26）：`tax_total = Σ明细 tax_amount` 且 `total_amount + discount_amount = Σ明细(amount + tax_amount)`——任一状态单据都必须满足

任一不满足返回差异清单。冗余字段与流水推导的偏差会被主动暴露，而非悄悄给出错误报表。

### 契约与前端边界

- 契约包金额/数量校验统一走 `money.ts`（契约包金额模块：常量 + 纯字符串谓词 + schema 工厂三合一，与 server 侧 `common/utils/money.ts` 计算内核成对）（输入 `moneySchema`/`signedMoneySchema`/`quantitySchema`，响应 DTO `moneyDtoSchema`/`signedMoneyDtoSchema`/`quantityDtoSchema`/`costDtoSchema`，2026-09-04 string 模式定稿）：形态用正则锁死、值域纯字符串位数判断，附 DB 位宽护栏；各模块禁止再散写 `z.number()` 金额字段或 `multipleOf(0.01)`。**形态/值域规则单一事实源（2026-09-05 消双轨）**：`isMoneyTextShape`/`isMoneyTextInRange`/`isCanonicalMoneyText` 纯字符串谓词导出自契约包，schema refine 与 server `dec()` 形态预检共用同一实现，两层规则不可能漂移。**折扣率保持 number**（`discountRateSchema`，禁止复用 normalizeMoneyInput——number 会被归一成文本被 z.number() 拒绝）；折扣率范围常量 `MIN/MAX_DISCOUNT_RATE` 唯一来源亦为契约包，schema 校验与 server `applyDiscountRate` 共用。
- **域命名空间收拢评估后回退（2026-09-06）**：曾试验把 Money/Page/BizDate 收拢为命名空间对象（旧具名导出双轨过渡），同日回退——money 契约面已定稿、单人开发消费面小、包内约 200 处旧名调用点迁移无实质收益，双轨并存反而制造"同一事物两种写法"的歧义；**公共校验面维持扁平具名导出即为约定**（与 `ERR`/`xxxContracts` 对象聚合的既有分工：领域契约用对象、公共校验物用具名导出）。未来若契约消费面显著扩大（多端/多人）再评估。
- 前端金额预览统一走 `client/src/utils/money.ts`（decimal.js，与服务端 half-up 同口径的 `moneyText/lineAmountText/sumText/subText/discountPriceText/discountRateOf/cmpMoney/isNegMoney`），保证"预览 = 落库"；金额/数量输入一律 MoneyInput 或 EntryTable decimal 列（字符串受控、出参恒为 string——n-input-number 的 number 值违反 strict string 契约禁用，min/max 用字符串字面量）；金额比较只用 `cmpMoney`，禁止文本直接 `<` 比较（字典序会错）或 `Number()` 后算术；`moneyToNumber` 仅限图表等展示终点。计算结果不提交，落库仍以服务端为准。
- 大写金额转换（送货单打印，M4）收口 client/src/utils/capital.ts，输入 canonical 文本、按字符串位取角分，与展示共用同一舍入口径。
- **报表/仪表盘时间窗口禁止 JS Date 参数**：与 @db.Date/timestamp 列比较一律传 'YYYY-MM-DD' 字符串并在 SQL 显式 `::date`/`::timestamp` 收口——东八区零点的 Date 经驱动 UTC 序列化后日期退回一天，"今日"会静默变成"昨日"（2026-09-04 已修复，见已知坑⑪）。
- **raw SQL 文本出口纪律（2026-09-05，已知坑⑬）**：`::text` 输出直接喂 money 链路的，乘法聚合一律 `ROUND(..., 2)` 收口——Postgres numeric 乘法 scale 相加（12,2 × 12,4 = 6 位小数），裸文本会被 `dec()` 形态预检拒绝；Postgres `ROUND(numeric)` 半远离零与 HALF_UP 同口径。report-sql.test.ts 以源码扫描兜底，集成测试落地后由真库用例接管。

### 落地节奏与测试

- M3 开工前：money.ts + 契约两位小数校验 + 单测（**已落地**，2026-09-02）。
- 单测必含尾差用例：摊销除不尽、核销额小于首张单、多付转预付、冲正重入后重推导；money.ts 与 FIFO 推导属"改必须带测试"核心服务。

