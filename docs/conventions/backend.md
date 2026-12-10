# 后端约定：核心 / 写命令 / 契约 / 金额 / 文本（canonical）

> 本文件合并原 backend.md、crud.md、api.md、money.md、text.md 五份细则；铁律速查见 AGENTS.md。改任何写端点 / 迁移 / 文本归一 / 金额口径前先读本文件对应节。

## A. 后端核心（原 backend.md）


> 铁律速查（AGENTS.md）是底线摘要，细则在此。


- 所有入参经 zod schema 校验（全局 ZodValidationPipe）：schema 同时是 DTO 的 TS 类型来源（z.infer）；校验失败返回 `code: 'VALIDATION_FAILED'` + `details: [{ field, message }]`（字段级，供前端表单定位）；**不用 class-validator**（维护长期停滞、嵌套校验依赖装饰器易静默失效）；前端 naive Form rules 与后端 schema 规则保持一致（双重校验）；商品是否存在不属于形式校验——单据行引用的商品已被删除属业务事实，服务端在解析明细后统一抛 `PRODUCT_NOT_FOUND`（details.missingProductIds），不混入 `VALIDATION_FAILED`
- **库存扣减**：统一走库存服务，事务 + `SELECT ... FOR UPDATE` 行锁（并发同一商品串行化），**负库存照记不拦截**（台账如实，负数 = 待补录入库信号，见规则 C2）；所有库存变动必须产生 inventory_records 流水；**其他代码禁止直接写 inventories 表**（规则 B1）
- **成本体系未采用**：无均价/成本快照/毛利计算；商品进货价为人工维护参考价（全员可见可写；销售单行在建单时冻结这份快照，供开单低于进货价软警示用——采购单只记事实台账，不回写商品档案价）
- **无权限码**：登录即用全部功能（无角色表，别再复活权限模型——字段门散在读/写/快照 9 条路径上，必然长成"读置空、写丢弃、改价 403"三套语义）。不可逆动作靠 operation_logs 留痕（铁律 10/12）；账号侧两条兜底：不能停用自己、不能停用最后一个启用账号（`SYSTEM_LAST_USER`）。用户域写命令（2026-12-06 重构定稿，`system/user/user-plan.ts` 决策单源）：update/resetPassword 走 `casWrite` guarded write（`updateManyAndReturn` where id+version）；toggleStatus 保持单条 SQL CAS——「最后启用账号」是跨行不变量，按 §B.4 用 WHERE 子查询守卫内联在 UPDATE（`u.version` 谓词 + `version = version + 1`），失败 re-read 三分：行没→NOT_FOUND、版本不符→DATA_CONFLICT、行未变→LAST_USER
- **日志**：登录、作废、删除、修改已生效单据、库存调整、账号变更等关键操作写 operation_logs。**写侧快照只许一份映射**：商品建档的 `after` 与编辑的 `before/after` 共用 `productAuditSnapshot`（`server/src/modules/product/item/product-row.ts`），三处各写一遍 = 加字段必漏一处（坑 94）；快照金额与数量经内核值文本函数规范化为 canonical 文本（`exactMoney`/`exactQuantity`，坑 218）；**审计与业务同事务的适用范围（哪些必须、哪些不需要、多事务命令归属）见本文件 §B**
- **模块依赖方向**：模块间只通过对方 service 调用、禁止循环依赖；跨模块常量放对方模块独立常量文件或契约包，禁止从对方 service 文件 import；**common 不反向依赖任何 module**（只允许 type-only import）。库存唯一入口 = inventory 服务的 `changeStock`（规则 B1），sale / purchase / inventory / 商品导入一律经它改库存
- **数据库入口（PrismaService）**：Prisma 7 经 driver adapter 连接（`@prisma/adapter-pg` + `pg`，连接串取自 ConfigService）；`PrismaModule` 为 `@Global()` 全局模块（2026-12-06 起物理位于 `common/prisma/`，与 prisma-codes/translate-db-error 同址），PrismaService 是全系统唯一数据库入口，随优雅停机断连
- **认证体系（2026-12-06 重构定稿）**：`@nestjs/jwt` + `bcryptjs`（Windows 无原生编译风险）；认证基建归 common——`common/security/` 四件：`access-token.ts`（JWT 唯一单源：`JWT_EXPIRES`='7d' 一份、HS256 钉死一处、`signAccessToken`/`verifyAccessToken` 纯函数按秘钥 memoize `new JwtService`——JwtModule 全局注册已退役；`SESSION_EXPIRED_MESSAGE` 会话过期文案单源）、`auth-context.ts`（`@Public()`/`@CurrentUser()`/`AuthUser` 全仓消费点）、`jwt-auth.guard.ts`（全局守卫，`@Public()` 豁免 login/health）、`password-crypto.ts`（哈希器，auth 与 system 共用）；claims 仅 `{sub, tokenVersion}`（资料以库为准：守卫每请求查库校验 status + tokenVersion 并回读最新 username/name 挂 `req.user`——审计操作者名恒为库内最新）；tokenVersion 单一规则「**凡使旧会话失效的事件必递增**」：改自己密码 / 管理员重置密码 / 停用账号（重新启用不回滚，旧 token 恒死）；改密响应换发新 token 由前端替换。登录侧时序安全：未知/停用用户同样跑一次 dummy bcrypt compare（`auth-login.service.ts` 的 `DUMMY_PASSWORD_HASH`）。**手写 Guard 不用 passport**，且没有权限 Guard——`@CurrentUser()` 取请求用户即代表已登录
- **登录失败不限次**：本系统仅局域网内实名员工使用、无公网入口，故不设失败计数/账号锁定；若未来暴露公网，必须在 nginx 用 `limit_req` 补回登录限流
- **密码策略**：`api-contracts/auth.ts` 是唯一事实源——新设密码非空 + ≤72 字节（bcrypt 物理上限）；**登录侧只校验非空**
- **安全响应头（helmet）**：`create-app.ts` 的 `createApp()` 启用（`main.ts` 只管 listen/退出码，装配只允许这一处，探针复用同一份）——`nosniff` / `frame-ancestors 'none'` / 自定义 CSP。**HSTS 与 CSP 的 `upgrade-insecure-requests` 由 `HTTPS_ENABLED` 控制**：默认「内网 IP + 80 纯 HTTP」部署下发这两项会让浏览器把同源子资源升级到 https:// 而服务端无 TLS → 整站加载失败。生产环境页面由 nginx 直接返回、不经 NestJS，故 nginx 侧另配同一套头（两侧分工见 docs/DEPLOY.md）
- **中间件顺序**：`requestIdMiddleware` → `useBodyParser`（json/urlencoded）。Express 严格按注册顺序执行，而 bodyParser 自己会抛 413/400，这两类失败发生在路由与 Guard **之前**——追踪挂在它后面就等于对"提交大包失败"整段失明（无 rid，坑 122）。跨横切关注点（追踪/指标）一律挂最早位置
- **连接级护栏（2026-11-21 请求预算体系整体下线后的仅存防线）**：①PrismaService 连接串带 `-c statement_timeout=30000 -c idle_in_transaction_session_timeout=60000` + 启动断言——失控 SQL 由 PG 在 30s 取消（SQLSTATE **57014**，过滤器映射成 `ERR.SYSTEM.REQUEST_TIMEOUT`，可重试文案，不掉 500）。②取连接排队有界——`pg.Pool` 默认 `connectionTimeoutMillis=0` **无限等**，池被长事务占满时现象是「整站卡住、日志一片安静」；`DB_CONNECT_TIMEOUT_MS`（默认 2000，50~60000）到点失败并回 **`ERR.SYSTEM.UNAVAILABLE`**（≠`DATA_CONFLICT`，后者前端当幂等/版本冲突渲染）+ `details.retryAfterMs`。③业务事务统一走 `withWriteTx`（`common/db/write-tx.ts`，与 `runInSavepoint` 同文件）：默认 `maxWait 2s / timeout 31s`——31s **必须大于** statement_timeout=30s，保证 57014（可重试）先于 Prisma P2028 触发；并发重试（40P01/40001）内联在 `withWriteTx` 编排里——P2034/并发 P2010 重跑**整段事务**（≤3 次退避），耗尽后才交 `translateDbError` 翻译。裸写 `$transaction(fn)` 会把 Prisma 默认 5s 硬编码回去（坑 169）
- **请求体上限**：`app.useBodyParser('json'|'urlencoded', { limit: '2mb' })` 显式设置（默认 100KB 会让商品导入 480 行以上必然失败）。body-parser 的 `PayloadTooLargeError` 源自 http-errors、是**纯 Error 子类（不继承 HttpException）**，全局过滤器按 `status === 413` 单独识别并回可操作文案
- **校验错误详情截断**：`ZodValidationPipe` 只回前 20 条 issue（数组入参校验失败逐行报错，3000 行可产 6000+ 条、响应体 470KB），message 附"另有 N 处未列出"
- **竞态兜底（guardDb）**：Prisma 写操作一律包 `guardDb()`（见规则 B7）。映射支持 `unique`（单条）与 `uniqueByField(target => …)` 双形态，两者都可带可选 `details`——它**原样进 `BizException.bizDetails`**，让调用方按「确认撞了哪条约束」决策。某表有多个唯一索引时（现状：`products.code` + `products.dup_key`）必须用 `uniqueByField` 依 `meta.target` 分档，且**判据只能是 `details`、不能是错误码**：`meta.target` 取不到时回落分支与真身同码不同因（商品自动号自愈就踩过，坑 150）。映射登记位按「谁拥有语句谁挂翻译」归位：商品 create 的 unique+FK 全挂 `ProductInsertService.applyCreation` 内层语句级 `guardDb`（导入提交复用 applyCreation，其外层 `withWriteTx` 只带 context；编排层外层挂 FK 是 2026-12-04 退役的旧形状——外层在主路径打不中，命中期初/审计语句的 FK 还会误译），update 则一层挂全（CAS 语句在编排体）——新增写路径照此归位，不要为对称把映射复制到另一层了事
- **外键冲突按约束名分档（别再逐条预检）**：P2003 的约束名在 Prisma 7 + driver adapter 下**不在 `meta.field_name`**，而在 `meta.driverAdapterError.cause.constraint.index`（如 `products_category_id_fkey`）——`guardDb({ fkByField })` 按它报字段级错误，预检不必再写。商品建档已删 `assertCategoryExists`（纯存在性判断，FK 就够；预检与写入之间还有删除窗口），分类/品牌/单位三个外键共用一处映射（`product-guard.ts` 的 `PRODUCT_FK_GUARD`）。单位的存在性/停用判定全收在事务内 `lockUnitRow` 的 `FOR SHARE`（同一 `assertReferenceUsable` 查存在+停用，brand/unit/category 三域一张 `REFERENCE_SPECS` 真相表喂同一断言与同一锁读，停用是 FK 管不了的那半；brand/unit/category 写路径的 NOT_FOUND 文案单源是 `*_NOT_FOUND_ON_WRITE` 三常量，`product-guard.ts` 的 FK 兜底与锁内抛出共用）；事务外单位预检已**整体删除**（先降级为「只在取自动号时做」，后 2e3d5de8 全删：TOCTOU 非正确性防线、单位无效只是白烧一个号且跳号已被坑 185 接受、删后手填/自动两路径对称）——不要再照坑 151 旧行文把它加回来
- **期初入库与一切库存变动同走一条内核路径**（2026-12-06 重构收口）：`inventory-stock.ts` 的 `applyOpeningStock` = 拒负 → 0 静默跳过（0 与「没填」同义，都不落流水）→ 复用 `changeStock`（占位→`FOR UPDATE`→内存算→回写→流水，4 条语句）。旧「原子 upsert 2 条语句快路径」退役——它曾是绕过行锁纪律的第二写法，毫秒级性能差不值两套锁语义。**前提不变：「同一事务里刚建的商品」**：库存行必不存在、无并发读者**期初 0 与「没填」同义**（都不落流水），所以详情端点恒输出 `initialQty`（无 INIT 流水即 `0.00`）——别把「没有流水」当成「用户没填」拿去区分，那条信息在建档时就不存在
- **写命令收 `tx` 参数，事务内不调持 `this.prisma` 的方法**：`$transaction` 回调里调用注入服务的 `xxx()` 若它用 `this.prisma`，会另开一条池连接（调用方事务 + 这一条，`DB_POOL_MAX` 默认 10 → 并发 5 笔建档即耗尽池，超时报 P2024「操作繁忙」），且事务持有的 `FOR SHARE` 行锁要等这条连接才释放，连带阻塞品牌改名/停用。商品建档链路已收口为 `ProductInsertService.applyCreation(tx, input, operator)`（`product-insert.service.ts`；手工建档 / Excel 导入共用同一份编码校验（`assertCreationCode`，编码与来源合流入 `input.codeOrigin`） + 字典行锁 + 建行 + 期初 + 价格历史，入参经 `toCreationInput` 显式构造——`?? 默认` 补全与「建档恒启用」单点在此）。**防重不走预检**：`products.dup_key` 与 `products_code_lower_key` 两条唯一索引是唯一权威，撞键由内层 `guardDb` 的 `uniqueByField` 按 `meta.target` 分档（`dup_key` → `PRODUCT_NAME_DUPLICATED`、`code` → `PRODUCT_CODE_EXISTS`，坑 149/150）；不存在候选集预读、`confirmed` 确认放行或弱匹配开关——别再照坑 149 之前的旧模型加回来
- **写后响应在写事务内读全**：写接口的响应必须在同一事务里、用**与详情读同一份 SQL** 读出来（`product-row.ts` 的 `loadProductDetailRow(tx, id)`，建档/编辑与 `ProductQueryService.detail` 共用），别「提交后再查一次详情」——多一次带 join 的往返，且提交与回读之间的并发删除会把已成功的写报成「不存在」，用户重试又撞唯一键。`RETURNING` 替代不了这次读：期初库存/INIT 流水在 `product.create` 之后才写（坑 153）
- **派生唯一键的唯一写入点**：`products.dup_key`（名称|规格|品牌id 的规范化拼接，分隔符 ``）由 `buildProductWriteRow` 生成，唯一索引 `products_dup_key_key` 负责「同名同规格只能有一条档案」。改字段映射只改 `buildProductWriteRow` 一处；键里是 brand_id（放名字则改名要全表重算），因此改名零成本，也没有任何批量重算旁路（品牌合并功能 2026-11-04 已删除）。`pnpm probe:dup-key` 守三条：索引在、全表键与重算值一致、同键插入被拒——漏写的写路径会在这里变红，而不是等用户建出重复档案（坑 149）。
- **并发冲突是可重试错误，不是 500**：死锁（40P01）与序列化失败（40001）在 Prisma 里表现为 **P2034（ORM 语句）与 P2010（raw `$queryRaw`/`$executeRaw`）**——`prisma-codes.ts` 的 `isConcurrencyConflict(e)` 读 `meta.driverAdapterError.cause.originalCode` 判定，`guardDb` 与全局过滤器都在此给 **200 + `ERR.SYSTEM.DATA_CONFLICT`**（前端提示"稍后重试"），不落末路 500。判据：`prisma-codes.test.ts` / `guard-db.test.ts` 锁两种码与"非并发原因的 P2010 原样直通"（坑 124）
- **多行写库存（一次改 N 行）**：单行 `changeStock` 是 4 条语句（约 3~9ms/行）。多行一律**按 productId 升序执行**（坑 123）——机制收死在各域动线出口一处（`moveSaleStock` 的 sort，check-crud 钉点；2026-12-09 退役 inventory 的 `applyStockChanges`：零生产调用、其排序从不在任何执行路径上，「双保险兜底」名不实，且构成 `STOCK_WRITE_RE` 登记护栏旁路——新文件调它不文本命中 `changeStock(` 即逃过 CHANGE_STOCK_CALLERS 登记）；新增多行动库入口必须同样内置升序并在 CHANGE_STOCK_CALLERS 登记；行数由契约上限（`ORDER_ITEMS_MAX`）兜住；商品删除/批删/换单位的锁内预读收口在 `product-in-use.ts` 的 `loadProductUsageFacts(tx, ids)`（一条 `WHERE product_id IN (...) ORDER BY product_id FOR UPDATE` 只锁锁读到的活行；占位型需求用 `inventory-stock.ts` 的 `lockStockRow` 函数）。判据 `pnpm probe:inventory`
- **加锁顺序全仓一个口径**：同一类资源（这里是库存行）一律按主键**升序**加锁——销售退货、销售出库都已如此（先按 productId 升序再逐行 `changeStock`；管理操作则在 `loadProductUsageFacts` 里一条 SQL 升序锁全量），新增入口不得自己乱序加锁（坑 123 就是销售出库漏了这一条，两人同时反序开单即 40P01 死锁）。**跨表锁序只有一个方向：products → inventories**（删除/批删/换单位这类管理操作先取商品行锁、再在 `loadProductUsageFacts` 内锁库存行；POS 开单/退货建单天然是「插明细经 FK 取 `FOR KEY SHARE` → `changeStock` 锁库存」，同为 P→I）。**死锁由锁序决定，不是锁强度**：旧口径「inventories→products + 商品行 `FOR NO KEY UPDATE`」经 `probe:deadlock` 在真库实测仍稳定复现 40P01（先锁库存、再回锁商品，与开单的 P→I 反向成环，2026-11-11 修正）。删除类既已把商品行放在最前，用 `FOR UPDATE` 独占挡住并发改/删即可——开单在商品行处排队，不成环
- **CORS 关闭**：dev 走 Vite 代理、prod 走 nginx 反代均为同源，不开 CORS
- **健康检查**：`GET /api/health` 真实探 DB（`SELECT 1`），不可达返回 **503** + `db:"down"`；compose 的 server healthcheck 指向它、nginx 以 `service_healthy` 依赖 server——避免"进程活着但 DB 断了却报健康"
- **优雅停机**：`enableShutdownHooks()`，PrismaService `onModuleDestroy` 断开连接
- **日志**：统一 `common/logger`（零依赖自实现 JSON Lines，非 ConsoleLogger 子类）注入 requestId context（AsyncLocalStorage 贯穿请求），禁止业务代码散用 console；关键操作照旧写 operation_logs。`logger.error(msg, err)` 第二参传 `Error` 会被结构化成 `err: {name,message,stack}`（`LogContext = Record<string, unknown>`，勿把 Error 塞进 ctx 里——会序列化成 `{}`）。**输出走 console、由容器 json-file 驱动收集**——compose 已配轮转（`max-size 10m` / `max-file 3`），无轮转会写满磁盘
- **配置读取**：@nestjs/config 全局 ConfigModule 统一注入，业务代码禁止散读 process.env；configuration.ts 启动期 fail-fast 校验（JWT_SECRET ≥16 字符、DATABASE_URL 合法、`PORT` 1~65535 整数、`DB_POOL_MAX` 1~100 整数，任一非法**带字段名**抛错拒绝启动——`parseInt('abc')` 得 NaN 要等到 `listen()` 才炸 `ERR_SOCKET_BAD_PORT`，报错不指向 PORT）；`HTTPS_ENABLED=true` 才发 HSTS 与 upgrade-insecure-requests
- **数据库连接池**：`PrismaService` 自持 `pg.Pool`（`new Pool({connectionString, max: DB_POOL_MAX, connectionTimeoutMillis: DB_CONNECT_TIMEOUT_MS})` 传给 `PrismaPg`——**取连接必须有界**，0=无限等会让「池满」表现成请求永久挂起，坑 159），`schema.prisma` 的 datasource 不自建池）——Prisma 7 没有 `$poolStats`，只有自持 Pool 才能读 `totalCount/idleCount/waitingCount` 出池指标；`PrismaPg` 第二参必须传 `disposeExternalPool: true`（否则 `$disconnect` 只 removeListener、连接不关）+ `onPoolError`/`onConnectionError`（否则 DB 重启/闪断**零日志**）。坑 119/121
- **索引约定**：所有外键列建索引；大表组合索引——`inventory_records(product_id, created_at)`、`sales_orders(customer_id, sale_date)`；products 的 `search_text` 建 trgm GIN 索引（`products_search_text_trgm_idx`，raw SQL 迁移建，服务全文检索）；品牌名不进 products.search_text（见下方两段式）
- **2026-10-24 全量审计结论**（阶段 3 数据层，方法与结果落档）：
  - **写库存唯一入口（铁律 7，2026-12-06 重构定稿）**：业务代码写 inventories/inventory_records 的仅 `server/src/modules/inventory/inventory-stock.ts` 一个文件——changeStock（单行动线：占位→FOR UPDATE→回写→流水同事务）、applyOpeningStock（建档期初，复用 changeStock 同一内核路径）、purgeZeroStockRows（商品删除配套清零库存行）；流水 INSERT 是该文件私有函数（全仓唯一写点）。消费方（sale/product 全部）**直导函数**调用（`InventoryService` 类已退役），**零直写**。product 模块两处 prisma.inventory 是读判断（count/findUnique），非写。新增 `changeStock` / `applyOpeningStock` 消费者必须先锁商品行并在 `scripts/check-crud.mjs` 的 `CHANGE_STOCK_CALLERS` 登记（判据见 §4「写库存入口必须先锁商品行」）。
  - **raw SQL 时区**：`raw-sql-time-sentinel.test.ts` 哨兵（禁 `::timestamp` 裸 cast 与 `CURRENT_DATE`/`LOCALTIMESTAMP`）随 `pnpm test` 在 CI 链，新增违规即红，无需人工重审。
  - **索引 × 查询对账**：高频查询逐条匹配索引形态——列表族（status+日期窗：sales/return 各有 `[status, 日期]`）；明细（各明细表 `[单据Id]`）；全文检索吃 trgm GIN（raw SQL 迁移建）。**零缺口**。小库 EXPLAIN 走 Seq Scan 属 planner 对小表的正常决策，非缺陷；生产量级的慢查询需人工 EXPLAIN 归因，不在 dev 库测性能。
- **分页收口分层（2026-12-10 修订，取代原「分页与 keyword 映射刻意不收口」）**：列表 keyword 字段映射**维持刻意不收口**（各页自持，与前端 P3 的克制同款）。分页原依据「Prisma/raw/内存三语境形状各异」已过时——Prisma 语境消亡（全仓 `skip:`/`take:` 零命中），现状两形态：机械 5 处（customer/brand/unit/user/log）全走 `pagedListSql` 骨架，手写异形 5 处（product 检索排序 `row_number`、sale/sale-return 聚合 CTE、inventory 聚合与多级 join）真异形。据此收口两层：offset 数学单源（骨架内部换算 + 异形走 `pagedOffset`，禁散写 `(page-1)*pageSize`）与骨架消费端形 `shapePagedList`（total 提取 + 保底行判空 + DTO 映射三连）；SQL 查询形态仍各页自持
- **keyword 长度档统一 100（2026-11-30）**：搜索关键词长度单源 `TEXT_LIMITS.searchKeyword`，`searchKeyword()` 工厂缺省收档（消费者不再散写数字）——列表/详情/下拉同关键词必须同档：销售列表→详情行高亮把同一 keyword 原样透传（`OrderItemsPane`），档差会让详情请求被校验 400；100 = 最长被搜字段宽（productName/spec），多词 AND 语义下超出必零命中；原无上限的四个重检索端点（商品列表/库存/流水/销售退货列表）收档同时钳死逐词 replace 相关性排序的成本上界。keyword 字段映射仍各页自持（上一条），本条只收长度档。
- **大小写不敏感唯一（品牌/单位）**：权威是 `name_norm @unique`（见下文「名称归一唯一」条），应用侧查重一律 `WHERE name_norm = normalizeForDup(name)`；Prisma 的 `mode: 'insensitive'` 走不到唯一索引（编译成 `ILIKE`/`contains`，EXPLAIN 实测 Seq Scan），别拿它查重。`name` 的精确 `@@unique` 保留不删（两索引并存时 P2002 无法分辨撞的是哪个——两路文案一致，可接受）
- **品牌检索信息拆分 + 两段式（方案 A）**：品牌名**不进** `products.search_text`，改由 `brands.search_text` 承载（`buildBrandSearchText(name)` 生成四形态+子串裁剪，2026-11-29 起与商品同机器）。读侧统一两段式：先在 brands 用 `search_text LIKE '%词%'` 解析出 brand_id 集合（`common/search/engine.ts` 的 `resolveKeywordBrandIds`，N 词合并成 1 次查询），再对 products 单表 `(search_text LIKE '%词%' OR brand_id IN (...))`——两枚索引同表走 BitmapOr（`products_search_text_trgm_idx` + `products_brand_id_idx`）；**不能写成跨表 OR**（BitmapOr 只能同表，跨表 OR 实测 8ms→142ms 退化）。写侧商品不再读品牌名拼 search_text（`buildProductWriteRow` 不接收 brandName），品牌建档/改名只维护自身 `search_text`，改名不再触发商品批量重算（原 `brand-rescore` 已删）。行级 `buildItemSearchText` 仍含品牌（销售/退货明细冻结快照，不随品牌改名）。`probe:brand-search` 断言两段式查询同时命中两枚索引。品牌管理页与 `brandOptions` 的 keyword 同样走 `brands.search_text`（2026-11-29 起与商品同构：`parseKeywordQuery` 双形态词元 + `buildSearchWhere(brandSurface:false)` 两阶段三段，`brandKeywordSql` 的 `name ILIKE` 兜底分支与 `brands_name_trgm_idx` 已随迁移 20261125000001 退役）；`brandOptions` 回传 `searchText`，4 个下拉统一用 `filterBrandOption` 本地过滤。
- **客户检索单列（2026-11-23 收敛；2026-11-29 升级三段）**：`customers.search_text` 是客户唯一检索列，内容为名称/联系人/电话的四形态+子串裁剪（`buildCustomerSearchText({name,contact,phone})`）。写侧 create/update（name/contact/phone 任一真变，按终态重建）/ensure 维护；读侧升级为与商品同构的三段检索（精确双形态词元 → 回退分词 → 2b 兜底切分，`buildSearchWhere(brandSurface:false)` + `relevanceOrderSql(specSurface:false)`），跨字段连打（如 `张三13900001111`）经 2b 命中；备注不参与关键字检索。存量回填 `pnpm db:backfill:customer-search`。
- **客户列表查询**：单语句「count 子查询 LEFT JOIN 分页子查询」（rows/total 同快照；空页由 LEFT JOIN 保底行带出 total，不再二次计数，全仓列表（客户/品牌/单位/流水）统一这一形，2026-11-25 起品牌与单位各自在 service 内写、公共件 `archive-list-page.ts` 已删）；keyword→SQL 片段两函数收口 `common/utils/search-conditions.ts`（brand/customer 逐字节同构才抽——`search_text LIKE` 词元数组 + `name_norm` 三档 rank；list/options 骨架仍各域内联，差异见 brand↔customer 对齐条）；`ORDER BY` 用 `name_norm` 精确/前缀优先，纯逻辑无索引。客户量小（<100 行），不建 trgm 索引（≤100 行规划器必走 Seq Scan，索引只增写入负担）；量级上来后只给 `customers.search_text` 加一枚 trgm GIN，查询不改。
- **开单下拉 CustomerSelect**：走独立 `POST /customer/options`（2026-11-26 起与品牌同构：无入参恒全量、含停用、行带 `searchText`，服务端不过滤不截断）；停用客户的取舍归前端——开单新引用灰显禁选 + 标「（已停用）」排末尾（编辑老单已挂停用客户不丢回显），筛选/对账场景 `includeDisabled` 可选；关键字/拼音命中由 NSelect `:filter` 本地过滤（searchText+label contains，同 `filterBrandOption` 口径），NSelect **不再 `remote`**（全量模式下 remote 反而制造防抖请求与回显 memo 复杂度）。量级线：全量舒适到约 3k 客户（~300–450KB JSON / gzip ~100KB），过 1 万再回到服务端 keyword 检索（改造面 = 一个组件 + 一个端点 + 契约，低后悔）。
- **档案改名乐观锁（品牌/单位）**：`version` 整型列；`BrandService.update` / `UnitService.update` 用 `updateManyAndReturn({ where: { id, version }, data: { ..., version: { increment: 1 } } })` 做 CAS——写与返回是**同一条语句**（PG `RETURNING`），返回空数组即「行已删或 version 陈旧」，再 `findUnique` 区分 `*_NOT_FOUND` / `*_VERSION_CONFLICT`。不要再写「`updateMany` 之后再 `findUnique` 回读」：多一次往返，且回读窗口里被他人再改一次会让审计的 `after` 记成别人的值（禁 `updated_at` 当令牌，坑 74；service 入参 id 只从 dto 取，别让调用点保证两个 id 一致）
- **停用文案与重名错误码单源**：引用停用档案的提示统一由 `common/utils/disabled-message.ts` 的 `disabledMessage(label, name)` 产出（品牌/单位/客户 + 商品导入共用；此前品牌/单位/导入三处各说一套话）；重名错误码按域取（`DICTIONARY_BRAND_EXISTS` / `DICTIONARY_UNIT_EXISTS`），`PRODUCT_CODE_EXISTS` 只归商品编码，分类保留 `PRODUCT_NAME_DUPLICATED`（唯一性作用域是同级兄弟）。**品牌/单位唯一性预检不再是写前 check-then-act**——写入口直接 `guardDb`，P2002 由静态 `unique: { code, message }` 翻成 `*_EXISTS`（文案自带「含已停用档」引导，不做回查），真正防重仍是 DB 唯一索引；导入路径的权威判定也不靠上传校验用的名字索引：每行进 `ProductInsertService.applyCreation`（`product-insert.service.ts`）后由 `lockBrandRow` / `lockUnitRow`（`dictionaries/reference-lock.ts`，内部 FOR SHARE 锁读 + 不存在/停用/retained 断言）在事务内复检存在性与停用态。**分类是唯一保留内存预检的域**：`assertSiblingNameAvailable` 只是提示层（`rows` 是结构锁内已加载的全表快照，一次比对零额外 SQL，比 P2002 兜底更早给出可定位文案），权威仍是 `(parent_id, lower(name))` 唯一索引；码/文案与 `guardDb` 兜底收敛成 `CATEGORY_NAME_DUPLICATED` 单源。删它的前提只有两条：存量名已归一（迁移 `20261028000012`）+ 所有写入口过 L1 单行归一（`requiredTextField`）
- **品牌批量（2026-10-29）**：`BrandService.batchStatus` 单条 `updateMany({ where: { id: { in } , status: { not: target } }, data: { status, version: { increment: 1 } } })`——只改状态确实变化的行，全已是目标态时返回 `updated: 0`，version 自增防旧编辑把状态改回。`BrandService.batchDelete` 预检引用后，事务内 `runBatchDelete` 的锁段（`SELECT id, name … ORDER BY id FOR UPDATE`；2026-11-11 由 `FOR NO KEY UPDATE` 修正为 `FOR UPDATE`——只有 `FOR UPDATE` 与并发子记录的 `FOR KEY SHARE` 互斥，锁内复核才权威）锁读，**只有锁住的行走删除**（锁不到的行＝已被另一路删掉，逐行进 `skipped`），`deleted + skipped.length === attempted`；审计 `detail` 固定 `{ attempted, deleted, candidates, skipped }`，`candidates` 只记真正删掉的行（名字从锁读里拿，行删掉再查不到，坑 134/170），FK 兜底 `PRODUCT_IN_USE`。brand 列表的 rows 与 total 由 `pagedListSql` 单语句同快照，行与 DTO 同形（2026-11-05 起无 `productCount`）；`detail` 按 id 单取单行。
- **商品人读点名格式单源（2026-12-07，排版 2026-12-07 用户定稿电商商品行形态）**：报错/提示文案里点名商品一律走契约包 `formatProductLabel`（`product/label.ts`）——格式 `code 名 spec（品牌）`（如 `P1001 可乐 500ml（可口可乐）`、`10086 小型断路器 NXB-63 2P C63（正泰）`）：code 空格打头（锚前置，多商品并列时段首垂直对齐可扫读）、spec 空格紧跟 name、品牌有则全角括号收尾；各段 trim 后空则整段省略，品牌括号只在有品牌时出现、全空退化裸名。动机：同名不同规格/品牌是合法常态（`dup_key` 唯一索引），裸名文案在人读面上歧义——details 的 id 救不了操作员（响应协议分工：message 给人、details 给程序）。已接：sale-guard 停售/判重两断言 + 商品审计 targetDesc 全部四路径与库存调整日志（`商品 ${label}`）。**审计快照同时补 `brandName` 值快照**——此前品牌只有 brandId 引用，品牌改名后历史审计语义漂移；现在 id 与值并存（id 管跨行连接、值管历史语义）。取数单源 `brandNameOf`（`product-row.ts`，单行 PK 点查）；改品牌路径复用 `lockBrandRow`（已改返回 name，与 `lockUnitRow` 对称）；库存调整由 `lockProductForEdit` 拍宽 SELECT 免费带出（`FOR NO KEY UPDATE OF p` 锁语义不变）。只增表：新日志新格式，历史日志不迁移。
- **系统初始化**（首次部署自动执行）：管理员账号 admin、预置常用单位 14 个


---

## B. 写命令与 CRUD 固定流程（原 crud.md）


> 铁律速查与各 conventions 是分域细则；本文是**写命令的执行序**——新增或改造任何写端点，先按第 1 节走完九段，再过第 12 节五条红线，最后用第 10 节自检。
> 顺序即正确性：任何一段提前、挪到事务外或与另一段合并，都会退化成右列那类事故。

### 1. 写命令九段（固定顺序，不许跳）

| # | 段 | 必须做的事 | 落点 | 漏了会怎样 |
|---|---|---|---|---|
| 1 | 契约 | 端点 + body/response schema + 错误码进契约包；可空字段三态（undefined 不改 / null 清空）；数组必须有 `.max()`；id/version 用 `idField`/`versionField`；**写契约一律 `z.strictObject`**（未知字段拒收并回字段级 `details`，拼错键当场 400 而不是静默 no-op；明细行等嵌套写对象同样，多形态写子对象用 `z.discriminatedUnion` 且每个分支均为 `z.strictObject`；未知键报错路径带父路径与下标，如 `items.0.xxx`；读/查询契约不在此列） | `packages/api-contracts` | 前后端漂移；脏数据到服务层才炸 500；拼错字段被静默丢弃（提示成功但没改 / 建档缺字段） |
| 2 | 路由 | 全 `POST /api/<模块>/<动作>`；`@Body()` 配 `ZodValidationPipe`；操作者用 `@CurrentUser()` | controller | 绕过校验；审计缺人 |
| 3 | 守卫 | 鉴权（`JwtAuthGuard`） | `common/security` | 未登录写入 |
| 4 | 预读 | 事务外只做快路径：取 before 快照，version 过期**优先于**引用判定；引用预检 `findFirst` 命中即停；before 只喂审计与快路径，**算增量一律锁内重读**（§12） | service | 审计无 before；用户先去改一堆商品 |
| 5 | 事务 | 一律走 `withWriteTx(prisma, opts, fn)`（`opts` = 域级错误映射 + context）——线性编排：31s/2s 开事务 → 并发冲突重跑整段（≤3 次）→ 耗尽经 `translateDbError` 单一出口翻译 | `common/db/write-tx.ts` | 5s 假超时；事务级错误落 500 |
| 6 | 写 | CAS 单语句：`updateManyAndReturn({ where: { id, version }, data: { ..., version: { increment: 1 } } })`；空数组回查区分 NOT_FOUND / VERSION_CONFLICT；唯一性交 DB 索引 | `common/prisma/translate-db-error.ts` | 丢更新；check-then-act 并发双插 |
| 7 | 副作用 | 库存只走 `changeStock`/`applyOpeningStock`（多行先按 productId 升序再逐行）；价格史、流水、计数器与主写同事务 | `inventory-stock.ts` | 账实不符；锁序反向成 40P01 死锁 |
| 8 | 审计 | `opLog.log(entry, { tx })` **同事务且不吞错**；before/after 同源；批量 detail 固定四键，skipped 记明细数组（批停 id+reason；批删 id+name+reason+reasonCode） | `operation-log.service.ts` | 删了改了查不到是谁干的 |
| 9 | 响应 | 写后在同一事务内用**与详情同一个 include** 读全 | `product-row.ts` | 已成功的写被报成「不存在」 |

### 2. 读命令四形态

| 形态 | 固定要求 | 反例 |
|---|---|---|
| list | 服务端分页（`PageQuerySchema`）+ total，rows 与 total 同一快照（单条 SQL 保同快照：`pagedListSql` CTE 或同构单语句——READ COMMITTED 下两条独立查询会给出「total 说还有、list 空」，禁两查一拼）；keyword 走 `escapeLikePattern`；行与 DTO 同形、不带聚合列；status 缺省不过滤 | 前端分页；全量下拉 |
| detail | 行不存在报 `NOT_FOUND`，不返回 null | 返回 null 让前端自己判 |
| options | **恒全量（品牌/单位/客户 2026-11-26 统一）**：无入参、含停用、行带 `searchText`、`id DESC`，服务端不过滤不截断、不分页无 total；停用取舍归前端（开单灰显禁选、筛选可选），回显靠全量列表天然成立 | 参数化 options（keyword/selectedIds/limit）——回填与截断是全量模式下不存在的 bug 族；只给启用却不回填已选 → 编辑时静默清空引用 |
| detail | 按 id 单取；行不存在报 `NOT_FOUND` | 拿列表行猜版本 |

- **多语句读取的收敛落点（2026-11-17）**：`list` 的「行 + total」与 `detail` 的多关联装配一律收敛为**单条 SQL**（CTE + `row_number()` + `LATERAL`/`jsonb_agg`），不要用 Prisma `include` 逐关系拼装——READ COMMITTED 下每条 SELECT 各取各的快照，且 adapter-pg 在事务内 ≥3 include 会并发子查询（§5）。商品详情、进货单详情/写后回读、日志列表、用户列表、客户引用预检、导入字典预取与查重已按此收敛；关键词检索的品牌解析仍保留两段式（跨表 OR 会退化，§A），属有意保留。
- **分页骨架 `pagedListSql`（2026-12-06 下沉 `common/db/page-query.ts`；2026-12-10 入参与消费端形收口）**：`WITH filtered/page/total` 三段 CTE（WHERE 单写、`count(*)::bigint` 同快照、`LEFT JOIN page p ON TRUE` 保底行由消费端形件判空）——消费方带 `select/from/where/orderBy/outerOrderBy` 五槽 + `page/pageSize` 页参接入，offset 由骨架内部换算（禁散写 `(page-1)*pageSize`，异形走 `pagedOffset`）；消费端形 `shapePagedList(rows, map)` 单源收「Number(total) 提取 + 保底行按 id 判空 + DTO 映射」三连，row 类型约束 `id: bigint|null` + `total: bigint|number`（机械 5 域接入；异形行键 `totalCount` 且带聚合列，不接）；骨架不设防御 clamp——page/pageSize 值域由契约 `PageQuerySchema` 钳制，同仓调用方全部经 schema，原语保持无分支；**检索排序列必须进 select**（relevanceOrderSql 引用的 `name_norm/search_text` 不在 filtered 列集时外层 ORDER BY 直接 42P01）
- **读写拆分的域形态**（对齐 system/user+log 定稿）：`*-query.service.ts` 持有 list/options/detail 与写侧共用的查询件（如 `findInUseReasons`），`*.service.ts` 只留写命令，controller 双注入；已落地 customer/brand/unit（2026-12-06），**category 刻意不拆**——tree() 是 ≤5000 行全量快照、无分页/详情/关键字（check-crud 亦注明树不需要按 id 单取详情），唯一读端点拆出收益为负，读写合一保留。

### 3. 防重复提交（DB 唯一键 + CAS）

- 会产生库存流水/金额的写端点，重提交防线落在 **DB 唯一索引 + `version` CAS** 上（`guardDb` 捕 P2002、`updateManyAndReturn` 的 WHERE 带 version）；**服务端幂等键子系统（含 2026-11-08 的 idempotency-lite 版）已分别于 2026-11-08 / 2026-11-21 整体删除，`idempotency_keys` 表不存在**。
- 带 version 的更新 + 响应丢失 = 重试必撞自己刚写出的版本 → 前端只换令牌、内容不动再点一次即可（坑 164）。
- 前端置灰按钮只是体验层，不作正确性依据（坑 82）。
- 导入的重复按行判：靠自然键 upsert 逐行回报（§B）。validate 与 commit 必须共用 `product-import-analysis.ts` 的 `analyzeImportRows`（同一份解析/主数据/DB 查重/文件内判重），commit 在事务内重跑而不是信任预览；预览结果带 `validatedAt`，前端提示「仅参考、提交会再校验」（坑 192）。

### 4. 并发与锁

- 令牌只用整型 `version`，禁 `updated_at`；**所有**改状态的写（含作废、批量启停）都推进 version。
- 位置类字段（sortOrder）不进令牌：编辑契约 omit，sortOrder 仅服务端在建档/移动时 append=同级 max+1 维护（无独立排序端点，坑 138）。`CATEGORY_CAPACITY_EXCEEDED` 一个码承载两道容量门：①**全表行数熔断** `CATEGORY_ROWS_MAX`（5000）——结构写（新增/移动）在结构锁内读全表做层级/防环/重名校验，行数超限即拒，防持锁时间与内存随行数无限增长；删除不受限（要能减容）；②sortOrder 哨兵——同级 max+1 达 `CATEGORY_SORT_ORDER_MAX`（100 万）直接拒，append-only 下触发需同父百万级 sibling、被 5000 行熔断封死，数学不可达，此门只防未来放宽前提，没有重排/归档机制（审计 detail 无 renumbered 字段）。
- 唯一性交 DB 唯一索引 + `guardDb`；check-then-act 只作快路径与文案，不作正确性保证。
- 锁序全仓一个方向：**products → inventories**（管理操作先锁商品行再锁库存；4 条单据写路径 sale/sale-return×create/update 一律在事务内经 `lockAndLoadSaleProducts` 先调 `lockProductsForEdit(tx, 明细∪旧明细 productIds)` 单表按 `id` 升序 `FOR NO KEY UPDATE` 锁商品行、再发单条 `LEFT JOIN brands + INNER JOIN units` SQL 取锁后新快照、最后 `changeStock` 锁库存——禁止把 `INNER JOIN units` 与 `FOR NO KEY UPDATE OF p` 合并成单条 SQL，否则并发换单位触发 PG EvalPlanQual 丢行，坑 235；`FOR NO KEY UPDATE` 与换单位 `FOR UPDATE` 互斥，保证单据单位快照与商品单位一致，坑 181）；同类资源按主键升序加锁；同一事务要加第二把锁前，先查它会不会与并发事务成环（坑 173，2026-11-11 由 `probe:deadlock` 修正方向）。
- **写库存入口必须先锁商品行（换单位资格判定的前提）**：`changeStock` / `applyOpeningStock` 的每个调用方都必须在同一事务内先取 `products` 行锁（`lockProductsForEdit` / `lockProductForEdit`；建单路径已在 service 上游经 `lockAndLoadSaleProducts`/`lockSaleProducts` 预锁），否则「换单位」在拿到 `FOR UPDATE` 后做的「无引用 ∧ 无流水 ∧ 库存为零」判定会被并发插入穿透。现状 5 个入口全满足：sale 与 sale-return 三条经 `lockAndLoadSaleProducts`/`lockSaleProducts`、`inventory-adjust` 在函数内 `lockProductForEdit`、商品建档期初是新行无并发；新增的 `inventory_records` / `inventories` 插入即便漏了显式锁，FK 的 `FOR KEY SHARE` 也会被换单位的 `FOR UPDATE` 挡到提交——但那是兜底不是设计。**新增库存写入口必须在 `scripts/check-crud.mjs` 的 `CHANGE_STOCK_CALLERS` 登记并回答「商品行锁在哪」**（未登记即 lint 红）。
- 唯一键要声明作用域：停用/软删行是否仍占用键，只能靠 partial unique index（`WHERE deleted_at IS NULL`）表达；改硬删或改状态前先回答这个问题（§12）。
- 隔离级别就用默认 READ COMMITTED，不升 SERIALIZABLE；需要跨行一致判定时显式串行化——`pg_advisory_xact_lock`、把判定折进单条 SQL 的 `WHERE`（如 `UPDATE ... WHERE 启用账号数 > 1`）、或让唯一索引裁决。
- 商品批量改分类的「目标分类」同样在改商品之前 `lockCategoryRow(tx, target)`（`FOR SHARE`）锁住，锁序 `categories → products`（坑 191）。
- 锁强度：删除/批删/换单位在锁序**最前**对商品行用 `FOR UPDATE`（独占挡改/删；因先于库存锁，开单在商品行排队不成环）；`updatePrice` 这类不在 I/P 环内的单锁用 `FOR NO KEY UPDATE`；库存行 `FOR UPDATE`；树结构写用 `pg_advisory_xact_lock`；「查不到就建」先 `INSERT ... ON CONFLICT DO NOTHING` 再 `FOR UPDATE`（坑 92）；档案域（品牌/单位/客户）批量删除：候选父行 `ORDER BY id FOR UPDATE`（升序独占挡住并发子记录插入）→ 锁内复核引用 → 只删无引用行，统一在 `common/crud/` 的 `row-delete` / `batch-delete` / `batch-status` 三个 run 内核事务内完成，批删与批启停同款「决策层纯函数 + 编排器」分层：`batch-delete-plan.ts` + `batch-delete.ts`（`classifyBatchDeleteRows` 一张真相表同供事务外预检与锁内复核、`deleted` 只认 `deleteRows` count）与 `batch-status-plan.ts` + `batch-status.ts`（`unchangedIds` 差集单源、`classifyBatchStatusRows` 一张真相表、`batchStatusLogEntry` 审计单源；商品批分类同走此内核，spec 三扩展缝：`beforeWrite` 事务内锁目标分类行、`errorMap` FK 兜底、`logEntry` 域内审计覆盖）；入参 id 归一 `toDbIds` 单源在 `utils/wire-id.ts`（去重升序，批删/批启停/批分类共用）；禁止降级 `FOR NO KEY UPDATE`——复核后到 `deleteMany` 间若被塞入子记录会撞 FK 致整批回滚；批量操作 `skipped` 一律按 id 升序——档案域批删「预检 + 锁内复核 + 锁后消失」三段 `mergeBatchDeleteSkips` 收尾一次数值排序（BigInt 比较，wire id 字符串字典序会 `'10'<'5'`），批启停/批分类入参 id 先升序再处理。
- 结构写（分类）全部序列化在同一把咨询锁内，所以「比 version → 写/删」之间没有窗口；`update` 与 `delete` 同一形态：先锁内 `casExpect` 比对 version（不存在→`NOT_FOUND`、陈旧→`VERSION_CONFLICT` 带 `currentVersion`），写/删语句的 WHERE 再带 `{ id, version }` 作不依赖锁不变量的双保险，落空走 cas 真相表（`casWrite`/`casDelete`）——同一域一种形态，别一半一半；决策与文案单源在 `category-plan.ts`，service 只剩编排。
- 异常翻译：P2034/P2010 → `DATA_CONFLICT`；等锁超时、事务超时、池超时三种文案分开；57014 → `REQUEST_TIMEOUT`。

### 5. 事务与审计

- 事务形状只有一种：写方法一律 `withWriteTx(prisma, opts, async tx => …)`（`common/db/write-tx.ts`：31s/2s 开事务 → 并发冲突重跑整段 ≤3 次 → 耗尽后 `translateDbError` 单一出口翻译；`opts` = 域级错误映射 + context）；直接手写 `$transaction(fn)` 等于把 Prisma 默认 5s 硬编码回去（坑 169）。判据：方法体里出现 `$transaction(async (tx)` 反而不是模板。**全仓收口于 2026-11-23**（坑 201）：文书（sale/sale-return）、库存调整、导入主事务、用户/改密此前是「withBusinessTx + 语句级 guard 或干脆无事务」，现全部走 `withWriteTx`（guard 包整段、主语句 P2034 先重试后翻译、事务级错误也进分档文案）；**2026-12-05 `withBusinessTx` 整体退役**——内核重组为 `common/db/write-tx.ts`（编排）+ `common/prisma/translate-db-error.ts`（翻译引擎，语句级 `guardDb` 是它的一行糖），原唯一豁免 `reserveAutoCodes` 号段预分配（坑 185）改走 `withWriteTx`：并发主路径响应逐字不变（内核与全局过滤器同码同文案），仅超时边缘分支从过滤器兜底文案换成内核三分文案；service 层剩余豁免只有事务外取号（nextSaleOrderNo/nextAutoCode，坑 184）。
- CAS 落空（条件写命中 0 行）的分类与 `details{currentVersion,expectedVersion}` 统一收口 `common/crud/cas.ts` 唯一真相表 `casMiss`——行已删→`*_NOT_FOUND`；版本漂移→`*_VERSION_CONFLICT` 带 currentVersion；版本未动却没写上→不变量破坏，报 `SYSTEM.DATA_CONFLICT`。动词原语 `casWrite`（updateManyAndReturn 命中即返行）/ `casDelete`（count 落空同表）一律经它分类，四个域不再各写一遍。
- **简单编辑骨架统一走 `casUpdate`（2026-11-13 立骨架，2026-12-05 收口为「闸门→决策→写入」动词系）**：品牌/单位/客户的 `update` 用 `common/crud/cas.ts` 的 `casUpdate`（内部 `casExpect` 验版本 → `plan` 决策 → `casWrite` 条件写：WHERE 带 `{id,version}` 且 `version:{increment:1}`、命中即返行、落空走真相表；回查复用 `load` 不另传 reload；空改动不写库、不涨版本，但陈旧令牌仍报冲突）；商品/分类/单据（销售/退货）的 `update` **保持显式**——它们与库存冲正、加锁顺序、状态机、分类树移动耦合，直接用 `casExpect` + `casWrite` 原语拼装，塞进通用编排器只增间接层、不减规则。商品改价（`updatePrice`）是**既登记的锁式变体**：`FOR NO KEY UPDATE` 锁行后 `tx.product.update` 直写，期望价 CAS 收口在 plan 层 `resolvePriceUpdate`（conflict/noop/write 三态）、价格历史同事务，勿按 casWrite 范式"统一"它。`check-crud` 对已接入域钉 `casUpdate(，对保留显式域钉 `casExpect` / `casWrite` 与手写 `where { id, version }` 字面量。
- **plan 契约与决策层（2026-12-05 收口）**：决策层返回 `CasPatchPlan`（`{patch, changedFields}`，与 outcome 同一词表），审计 changed 单取 `outcome.changedFields`，禁止从 patch 键反推变更集；三域 plan 一律薄委托域内纯函数，决策单源各在 `<域>-plan.ts`（brand/unit/customer 三域同构，2026-12-05 起原 `*-update-plan.ts` 全部吸收，同文件兼文案/CAS/行形状/审计/DTO/搜索阶段决策单源，与 category-plan 同构；域差异如实保留：unit 无搜索决策与派生列函数——无 searchText，nameNorm 单行；customer 审计四形含 ensure 随手建，IN_USE reason 字面量留在 findInUseReasons SQL 原文不抽常量）；差量判定单源 `changedFields`（common/crud/changed-fields.ts，由 plan 消费）、增量审计 `{changed,before,after}` 组装单源 `casAuditDetail`（common/crud/audit-detail.ts）、补丁类型单源 `CasPatch`（Omit version），禁止再散写快照循环；patch 组装一律「类型化对象 + 逐键赋值」，禁止 `Record<string, unknown>` 补丁、`data as Prisma.X` 强转、条件展开与计算键循环字面量——TS 不查这些形态里的多余键，键名拼错静默过编译（2026-11-24 反例实测）。
- 事务内不调持 `this.prisma` 的 service 方法（另开池连接，持锁等连接 → P2024）；被调用方一律收 `tx` 参数。
- 事务内单条查询的 `include` 不超过 2 个——Prisma 7 + `@prisma/adapter-pg` 会在同一事务连接上并发发各关系子查询，≥3 个即触发 pg「client already executing a query」弃用警告（pg@9 会硬报错）；需要更多关联时拆成多条顺序查询（同事务内**串行** await，不要 `Promise.all`）再在内存装配。读端点在只读 `RepeatableRead` 事务里同样适用。
- 审计同事务、不吞错：日志写不进去就整笔回滚；异常明细进 ctx 不进 msg，bigint 先 `String()`（坑 154）。
- **哪些审计必须与业务同事务（2026-11-08 定稿；2026-11-23 user/auth 补齐入册）**：默认全部写命令——凡写业务表且留痕，`opLog.log(entry, { tx })` 与写在同一 `withWriteTx` 内、失败即整笔回滚。范围 = `scripts/check-crud.mjs` REGISTRY 登记的每个写方法：商品/品牌/单位/分类/客户的增删改与批量、`sales_*`、`sale_return_*`、`adjust_create`、`product_import`、各 `*_delete`/`*_batch_delete`、`user_*`/`change_password`、`brand_ensure`（find-or-create 的建档与审计同事务）；sale/sale-return 的审计 detail 由 `sale/sale-audit.ts` 六枚 builder（`sale{Create,Update,Cancel}LogEntry` / `saleReturn{...}LogEntry`）单源装配，service 直调 `opLog.log(builder(...), { tx })`，check-crud 钉 builder 字面 + `{ tx }`。purchase 域落地时照册登记。判据：把任一审计挪出事务，`check-crud` 立刻报「缺少审计必须与写同事务」。
- **审计 detail 三类两形（2026-11-23 全仓收口，坑 202）**：按对象生命周期分类，每类固定形态——**档案类**（品牌/单位/客户/分类/商品，硬删除）create/单删一律 `detail: { snapshot: xAuditSnapshot(row) }` 全业务字段基线（create 喂 insert 返回行、单删喂锁读行，快照 helper 单源：客户域在 `customer-plan.ts`（`customerAuditSnapshot` 与 `CUSTOMER_ROW_SELECT` 行形状同文件单源，随 2026-12-05 决策层收口自 customer.service.ts 迁入），品牌/单位各自内联在 `brand.service.ts` / `unit.service.ts`（行类型 + helper 就地声明），分类在 detail 里带 name+parentId，商品在 `product-audit.ts` 的 `productAuditSnapshot`（2026-12-05 商品域决策层收口自 product-row.ts 迁入，与六个写命令日志条目 builder 同文件单源）——商品 create 另带 `initialQty`/`codeAutoAssigned` 两个域内业务摘要键），update 用 `detail: { changed, before, after }`（changed=字段名数组、before/after=对象，全仓唯一键形）；批删 candidates 保持紧凑 `{id,name}`（商品域 2026-11-27 起扩为 `{id, snapshot: productAuditSnapshot}` 全业务字段——硬删后档案字段仅存审计，坑 171 完全体，见 §商品删除语义）。**单据类**（销售/退货/调整/导入）create 记摘要（金额/行数/业务键），永不复制明细——单据本体就是记录；update/cancel 记状态 before/after + 冲正计数，销售/退货单 update 另记 `changed`（头部真变字段名清单，单源同在 `sale/sale-head.ts`：销售 `finalizeSaleOrderHead` 按计价钳制后的终态装配、字段序 customerId/discountAmount/saleDate/settlement/remark；退货 `finalizeSaleReturnHead`、字段序 customerId/returnDate/settlement/remark（2026-12-09 起退货 update 与销售同形，改头不再无痕）；行级差异不记——明细整体冲正重建，`reversedLines` 计数即事实）。**账号类**（用户/认证）create/update 记白名单字段快照（username/name/remark/status），**永不含 passwordHash/tokenVersion**；改密类 detail 留空是合法形状（动作即记录，凭据零落盘）。键名封闭：detail 顶层键只许 `snapshot/changed/before/after/count/ids/skipped/reason` + 域内业务摘要键（totalAmount 等），新键先登记本段。已登记：商品编辑的 `derivedRebuild`——仅当这次写只重建了检索用派生列（`searchText`/`dupKey`/`nameNorm`/`specNorm`，懒修复）、业务字段零变化时为 `true`，给「`changed: []` 的一次写」一个可解释的理由（版本照常推进；混合变更时不出现，业务 diff 已足够解释）；商品换单位的 `unitChange: { from, to, pricesRetained }`——`from`/`to` 是旧/新单位名的 FOR SHARE 快照（`lockUnitRow` 在 `lockUpdateReferences` 内对两行都加锁，`from` 侧 `retained=true` 放行已停用单位，并发改名被挡到提交后才可见，快照严格定格判定时点；`to` 复用放行路径返回值），`pricesRetained` 恒 `true` 仅作量纲提醒标记（价格原数字保留不折算，语义见 REQUIREMENTS 3.1），仅 `unitChanged` 时出现。历史日志不回填。
- **单据写路径一条命令一个事务（2026-11-13 收口）**：销售/退货的 update/cancel 全部把「锁单头 FOR UPDATE → 校验状态/version → 读旧明细 → 锁商品 → 库存冲正/重出 → `update where version` → `opLog.log(entry,{tx})` → 事务内 `detail(id,tx)`」放在同一个事务里；销售单作废不再检查有效退货单（退货单独立，锁序 orders→products→inventories）。
- **多事务命令的审计归属**：`product_import` 这类「逐行独立事务（一行坏只坏一行，坑 146）」的命令，审计并不进逐行业务事务，统一写在**最后那笔 `withWriteTx`**；残余 = 收尾审计写失败时商品已建而接口报错，是「审计同事务」与「逐行独立」两条硬约束的取舍，已知并接受。
- **哪些不需要（也不应）与业务同事务**：① 纯读（不写业务、不留痕）；② 认证事件 `login` / `login_failed`——与业务数据无绑定，独立写、失败只计数不阻断登录（审计故障不能把登录挡在门外），故在 `withWriteTx` 之外。除此两类外没有「可异步」的审计：`operation_logs` 只增不改、不分表、不归档。
- 批量写先算「N 取契约上限时事务跑多久」；锁全量一条 SQL + `UPDATE ... FROM (VALUES)` + `INSERT ... VALUES`，语句数与行数无关（坑 125）。
- 批删恒等式：`deleted + skipped.length === attempted`；`deleted` 只认 `deleteMany.count`，`candidates` 只记锁读到的行（坑 134/170）。
- **批删 skipped 两字段分工（2026-11-24）**：`reason` 是给人看的说明（随域而异：「已被商品引用」「已有销售单」），`reasonCode` 是稳定的分类键（档案域 `BATCH_DELETE_SKIP_REASON` = `missing` / `referenced`（2026-12-07 由 `in_use` 统一，core 词表自此是商品域词表真子集），商品域在 core 两值外另有 `has_stock`/`has_records`）。前端一律按 `reasonCode` 分组、按 `reason` 展示——只按文本分组时，任何一处把计数写进 reason 就会把一组拆成几十段 toast。归档域由 `runBatchDelete` 统一填码（预检跳过与锁内跳过同一形状）。`reasonCode` 必填（2026-12-09 收紧：core/product 三处生产者恒赋值，曾误标 optional 逼前端背死兜底）。
- 批量启停（按状态幂等）也要逐行交代「没改成」的原因：`{ updated, skipped: [{ id, reason: 'already' | 'missing' }] }`。只回 `updated:0` 会让「本来就是目标状态」和「行已被删」混成一句话，前端既无法提示刷新、也看不出是数据变了。商品批量启停与三个档案域共用 `runBatchStatus`（2026-11-24 接入）。
- **算增量必须先拿到 CAS 成功，再用 before**：version 单调，`updateManyAndReturn` 返回非空即证明事务外读到的 before 就是写入前那一版，此后同一事务里用它算 `from→to`、库存差值、`dup_key` 是安全的；反过来「先算增量、后 CAS」才是把过期读数固化成变更（坑 92）。CAS 表达不了的跨行聚合才需要锁读或 SQL 原子表达式（`qty = qty + $1`）。
- **审计 detail 只记真变了的字段**：`before/after` 只在 `nameChanged` 时才带，否则只改备注也留一对「改前=改后」的噪声，「detail 里的字段 = 这次确实变更」这个口径就没了。

### 6. 契约与校验

#### 校验三层防线（写/挪任何校验前先按表归位，禁止跨层复读）

| 层 | 唯一职责 | 违反判据 | 本仓落点 |
| --- | --- | --- | --- |
| L1 契约层 | 形态与清洗：strict 禁未知键、禁 number、长度、集合上限、文本清洗、字段级中文定位 | 只代表格式/边界不合法（超长、带空格、多未知键），不碰库即可判 | api-contracts schema + `ZodValidationPipe`；服务层信任之，禁复读 |
| L2 共享领域原语 | 领域不变量守护 | 产生坏业务事实（出库变加库存、min>max 落库、状态机损坏） | 收口在最底层共享写入函数（`changeStock`/`buildProductWriteRow`/`applyCreation`），不能只写在某个外层调用方 |
| L3 数据库层 | 物理完整性终极底线 | 永久污染数据 / 对账冲正翻倍 | CHECK / 唯一索引 / FK / 只增 ACL；撞键由 guardDb 翻译（坑 149），登记册见 database.md，兜底义务见 §12 |

- 归位判据就一问：**违反这条规则产生的是什么**——格式不合法归 L1；坏业务事实归 L2 且必须收口在共享原语内；物理污染归 L3。
- 形状与状态分离：同一条规则的形状面归 L1、依赖 before 的状态面归 L2。商品编码三入口（create/update/import）的 L2 判定单点在服务层 `item/product-code-plan.ts` 的 `resolveProductCode`（归一→空值→同值回传→形状→保留段一条决策表）；形状面 L1 在契约层 `codeText`（update 服务曾复读，2026-12-04 退役）；「改成保留段」依赖 before，是 L2 状态规则，契约层拦会废自动码商品编辑回传（P+数字必须放行）——create/import 留空产 auto、update 未提交或同值产 keep，服务层错误面统一 `PRODUCT_CODE_INVALID`+`编码"xxx"`前缀。建档漏斗自守门 = `assertCreationCode`（auto 断言必为 P+数字、manual 复述形状+保留段）。
- 多门自守、单门不囤：多入口的 L2 原语（`applyCreation` 供 HTTP+导入两扇门）必须在原语内重持跨门不变量；单门端点服务不复制 L1——新入口的防线是「新增写端点必须登记契约 + check-crud REGISTRY」，不是服务层囤防御性复读。
- 双层并存是合法形态：库存区间 min>max 在 L1（`stockRangeRefine` 定位 maxStock 字段报错）与 L2（`buildProductWriteRow` 自守）各一份、职责不同；两份都不可缺时登记（坑 212 四点对称），防止日后被当冗余误删。

- 单行文本用 `requiredTextField`/`nullableTextField`（换行**换成空格**）；textarea 必须 `nullableTextAreaField`（坑 145）；编码走 `normalizeCodeInput` + `isIdentifierCharset`。
- 每个 `z.array` 必须有 `.max()`，值取业务实录量乘两个数量级；Excel 导入类端点 body 只守信封，行内字段服务层逐行 `safeParse`（坑 146）。
- 对象级 `.refine` 只许落在终端 schema；共用 DTO 加字段要核对全部引用端点。
- `message` 给人看、`details` 给程序用；错误码一律取 `ERR.*`，不散写字符串。
- **两种 conflict 的 details 形状统一，别只给文案**：版本冲突带 `{ currentVersion, expectedVersion }`（前端才能「只换令牌、内容不动再点一次」，update 与 delete 都必须带）；名称撞名不再回查、不带 details——静态 `unique.message` 直接写明「若属已停用档则在管理页取消「隐藏停用X」后启用」；停用档被引用时仍由 `assertArchiveEnabled` 抛 `{ reason: 'archive_disabled_conflict', existing }`。
- **客户域撞名口径（2026-11-24，自成一版、有意为之）**：`customer` 的 create/update 撞名不回查、不下发 `details`，静态 `unique.message` 直说「客户名称已存在（含已停用客户）。请换一个名称，或到客户管理启用同名客户」（update 变体末句为「核对同名客户」）；不再引导「取消隐藏停用」复选框——客户管理页默认就显示停用档（`Customer.vue` 的 `hideDisabled` 缺省 false），文案可直接照做。前端不要依赖客户冲突详情里的 `existing` 做深链（品牌/单位/分类仍按下发 `existing` 的通用口径）。
- **商品停用不阻断交易（有意为之，2026-11-11）**：`PRODUCT_STATUS.DISABLED` 的语义是「归档/停售」，**不是**「禁止交易」——真正禁止交易靠删除（FK `Restrict` + `findReferencedProductIds` + 库存/流水校验三重）。因此 `sale.service` / `sale-return.service` **刻意不对停用商品做硬校验**：含停用商品的新单、历史单编辑、退货都按正常单处理（照搬品牌/单位的维度拦截会误伤退货与老单补录）。唯一体验层收敛是交易选择器默认只给启用商品、列表停用行灰显，**不做**后端事务级断言。仅当业务把「停用」重定义为合规/质量冻结（停用即禁售）或出现误卖实际事故时，才升级为硬校验（此时需带 `retained`/`allowDisabled` 分支，退货放行）。
- **wire 三态，两路解释（2026-11-26 收敛）**：可空字段契约形状一律 `.nullable().optional()`，**禁 `.default()`**——zod 层只保真三态（有值 / `null`=清空 / `undefined`=不涉及），default 是契约层填空，把「未提交」冒充「提交了 null」，差量路径致命。解释归服务层两路：update 差量 undefined=不改、null=清空，前端按 `loadFor()` 基线 diff 出用户真动过的键、只发这些键（程序化回填与格式化不算改动），后端禁 `?? null` 折平（坑 163），diff 出的键集合写进审计 `detail`；create 收口单点（商品域 `toCreationInput`）每个可空字段一行 `?? 默认`（undefined→null 是显式归一，不是框架行为），语义默认值（如新建启用）只活在这一处。新字段三问「可空吗 / 进 update 吗 / 缺席何意」照此表抄。
- 差量落地原语（2026-11-24 收敛手写拼接，2026-12-10 升级为可执行原语，五域同构：客户/品牌/单位/分类/商品）：Update body 与可变更字段清单由 core/field-list.ts 的 `defineUpdateBody(saveSchema, extra)` 一步产出 `{ fields, schema }`——内部固定执行 `saveSchema.partial().extend({ ...extra, id: idField(), version: versionField() })` → fields 从 shape 派生排除 id/version → 挂对象级 refine「至少要提交一个要改动的字段」（`FIELDS.some(k => v[k] !== undefined)`，文案与 `path: ['name']` 单源在原语内）；`extra` 承载域差异键且一律 `.optional()`（品牌/单位/客户传 status，商品传 code 覆盖重声明，分类传 `{}`），域侧按需导出 `Xxx_UPDATE_FIELDS`（`fields` 键名不动，服务端 `changedFields` 白名单直接 import，`F UpdateField = (typeof FIELDS)[number]` 派生不受影响）或只取 `.schema`。手写四步链、手写字段枚举 refine、`Object.keys` 谓词、exclude 手传（exclude 已由原语内部固定，fieldList 的 exclude 参数受 `keyof Shape` 编译约束、拼错 TS 红）一律禁止；原语行为钉在契约包 `tests/update-body.test.ts`（排除/覆盖/全缺省/封口/exclude 编译钉），带 refine 后是终端 schema（只许 `.extend` 新键），登记在契约包 `tests/schema-tail-safety.test.ts` 的 SEALED 清单，别再往 SPLITTABLE 放；`fieldList` 仍导出，仅剩客户域 `CUSTOMER_SAVE_FIELDS` 一个包外消费方。
- **create 必须声明去重键**（编码/单号/业务唯一组合）：它是并发双插的防线；声明不出去重键的实体，不许承诺「可安全重跑」。

### 7. 原子事实单源

- 快照（审计 before/after）、派生键（`dup_key`/`search_text`）、文本归一（`cleanText`/`normalizeForDup`）、金额（`dec`/`round2`）各只有一处实现；写第二份 = 加字段必漏一处（坑 94/149）。商品审计快照统一 `productAuditSnapshot` 且包含 `purchasePrice`，删除复用同一形状，不再有「成本只进删除快照」的例外（坑 189）。
- 别名是集合不是序列：写库、回显与差量比较一律先 `canonicalAliases`（trim/去空/去重/稳定排序）；`searchText` 也按 canonical 别名生成，仅别名换序不得产生 changed（坑 188）。
- 商品价格历史的列表与商品存在性判定必须在同一个 `RepeatableRead` 事务里读取，不得分两次普通读（坑 190）。
- 服务端替调用方算的值（`nextSiblingSortOrder`、期初库存、单据合计）只许一处实现，新建与编辑共用。
- 合计与库存由服务层算，前端不传不存。

### 8. 单据命令扩展

单据不是 CRUD，是命令集；每个命令 = 九段 + 五条额外约束。

- 状态前置断言：非法转移直接拒（DRAFT→CONFIRMED→VOID），状态与 version 在同一条 CAS 里。
- 行项整体替换：主表持 version，子表不单独发令牌；行数上限走 `ORDER_ITEMS_MAX`。
- 库存副作用只经 `changeStock`（多行先按 productId 升序再逐行），锁序不变。
- 作废 = 反向冲正 + 留痕（铁律 10）；作废也要推进 version，否则编辑方看不见。
- 单号用计数器表原子取号，取号在业务事务外（独立短事务），允许跳号（坑 83）。
- 商品自动编码走独立的 `product_code_counters` 单行计数器，但同守「业务事务外取号」：单品 create 先 `nextAutoCode(this.prisma)` 取号再开 `withWriteTx`（仅首次撞编码唯一索引时 `resyncAutoCodeCounter(this.prisma)` 后重取一次）；商品导入用独立短事务 `reserveAutoCodes(tx,autoCount)` 预分配号段，主业务事务用 `reservedCodes[autoCursor++]`、不再碰计数器，行级 savepoint 保留；失败允许跳号（坑 185）。

### 9. 前端镜像

- 列表：筛选变更先清空选择并 clamp 页码；批量前预检上限；写后按「谁读了这份数据」列全失效面（本域 + product + inventory）。
- 表单：dirty 标记 + 装载快照（`baseline`）做 diff——未变字段不进 body、一个字段都没变就不发请求（空保存不该涨版本）+ 提交意图（换单必重置）+ 成功后回填 version 并 markClean。
- 冲突：弹窗给两条真会换状态的路（只重取 version / `loadFor()`）；重取令牌后只重发本次改过的字段（§12），别整份回写；取不到就明说「仍未保存」（坑 164）。
- 失败：`presentFailure` 必须在请求发出**前**声明，事后撤不回 toast（坑 160）。

### 10. 新增一个域时的验收清单

- [ ] 九段分别落在哪个文件哪一行
- [ ] 会产生库存流水/金额的写端点，防双写是否靠 DB 唯一索引 + CAS（不是先查后插）
- [ ] 写事务统一走 `withWriteTx`（31s/2s + 并发重试 + translateDbError 单一出口），没有裸写 `$transaction` 吗
- [ ] 每个 CAS 空数组都区分了 NOT_FOUND 与 VERSION_CONFLICT 吗
- [ ] 审计与写同事务吗（逐行删掉那条日志，整笔会不会回滚）
- [ ] 批量端点有四数恒等式单测吗
- [ ] 最坏交错跑过真并发探针吗（同 version N 并发只 1 成功、失败者不涨版本不留痕；样板 `probe:crud-brand`）
- [ ] 锁序与锁强度与全仓一致吗（grep `FOR UPDATE`）
- [ ] 写后响应是事务内读全、且与详情共用 include 吗
- [ ] 每个 `z.array` 都有 `.max()` 吗
- [ ] 派生键 / 快照 / 归一有没有第二份实现
- [ ] §12 五条红线逐条回答了吗（差量提交 / 不变量清单 / DB 约束 / 批量语义 / 导入行级）
- [ ] create 的去重键是什么？说不出就删掉「可安全重跑」这个承诺
- [ ] `pnpm gate:full` 全绿；`scripts/check-crud.mjs` 的 REGISTRY 里登记了这个域的写方法吗（删掉 CAS 的 `version`、把审计挪出事务、绕开 `withWriteTx` 立刻报红）
- [ ] 前端：换单重置、失效面、冲突两条路都验过吗
- [ ] 本域上线前另跑 `docs/archive/pre-launch.md`（多副本一致性 / 故障注入 / 观测与压测）

### 11. 只读端点与选项规模

- `ensure`（find-or-create）：并发结果收敛到同一行。但**建档与审计必须同事务**（否则「建了但无痕」，与 create 同一失败模式），并发收敛靠 DB 唯一索引 + P2002 回读，不靠先查后建。返回的 `created` 只表示「本次调用是否新建」（复用/并发回读/重试都是 false），**不是「恰好一次建档」的凭证**；需要恰好一次的调用方走 create。
- `sort`（整组覆盖）：重放结果相同，但仍须整组齐全性校验。
- `options` 选择面**恒全量**（品牌/单位/客户 2026-11-26 统一：无入参、含停用、行带 `searchText`、`id DESC`，服务端不过滤不截断；客户自此从「take 50 + selectedIds 回填」收编入全量族）。量级判据：全量舒适到约 3k 行（客户 ~300–450KB JSON / gzip ~100KB），**触发任一条就升级回服务端 keyword 检索（take + ids 补齐形态）**：档案超 1 万条、单次响应 > 1MB、开单页出现 > 200ms 可感知卡顿——升级改造面 = 一个组件 + 一个端点 + 契约，低后悔；**不要只加 `take`**——截断会让编辑「引用了被截掉档案」的单据选项缺失、引用被静默清空，升级必须配 ids 补齐。

### 12. 并发正确性红线

九段保证「写语句在事务里」；这五条保证「算出来的值、并发下的不变量」不出错。九段少一段是 bug，这五条少一条是丢数据。

- **改只提交改过的字段**：基线 diff 在前端（`loadFor()` 时那份快照），只发用户真动过的键（§6）；整份快照回写 + 「重取令牌再保存」= 静默覆盖他人对其它字段的改动。**同一字段的覆盖允许**（用户意图明确、后来者赢），**不同字段的覆盖不允许**——这是分界，不是「冲突就拦」。§9 的弹窗按这条改。
- **行级 version 管不到跨行不变量**：先列本域不变量（整组排序序号不重、库存合计 = 流水合计、单据金额 = 行项合计、余额 = 单据聚合），逐条指定防线——整组写用 `pg_advisory_xact_lock`、聚合用重算、唯一性用索引；令牌只保证「这一行别被同时改」。
- **每个不变量都要有 DB 约束兜底**：金额/数量非负用 CHECK、状态用枚举、父子用 FK RESTRICT、排序用 `(parent_id, sort_order)` 唯一。应用层校验是把错挡在门外，约束是门锁；库里出现负库存、重复序号，缺的都是这一层。
- **批量端点先声明语义**：全或无（一条冲突整批回滚）或部分成功（200 + 逐条 `{id, ok, code, version?}`，且 `ok + skipped === attempted`）；成功行必须回传新 `version`，否则前端下一次操作必撞冲突；同域只许一种并写进契约，批删恒等式（§5）是「部分成功」的既定形态。
- **导入的重复按行判**：重试失败行靠自然键 upsert 逐行回报。

### 13. 明确不做

- 泛型 `BaseCrudService`：顺序问题藏进基类就查不出来，单据与档案的差异会被挤成 if。
- 代码生成器：一次性生成必然漂移，规范 + 探针才持久。
- 用 `updated_at` 当并发令牌，或用渲染串做相等判断。
- 把单据硬做成 CRUD——它没有「只改一行字段」这种语义。
- 软删/回收站：档案一律硬删 + FK RESTRICT + 快照审计；删错了只能靠备份重建，且快照只够重建主行，级联子行（价格史等）不还原——这是取舍，不是缺陷，别当 bug 追。
- `operation_logs` 归档：只增不改、不归档不分表，`detail` 按 `LOG_DETAIL_PREVIEW_MAX` 裁剪后不可还原；要逐字段还原就读业务侧的价格史/库存流水，不读审计。

### 14. 档案启停可见性（停用/启用在各面的约定，2026-11-11）

`status=disabled` 是「归档/不再维护」，**可逆**；删除才是「不可再用」，靠 FK RESTRICT + 引用预检。两者不可混用；**分类（Category）没有 status，其归档用删除表达，不引入启停**。

四种面由端点与参数区分，不再用 `surface` 开关（该参数 2026-11-23 删除）：

| 面 | 默认可见性 | 参数 | 服务端职责 |
|---|---|---|---|
| 管理面（列表/搜索/导出） | 全部（含停用） | `status?`、`keyword`、分页 | 默认不过滤，传 status 才收窄 |
| 选择面（下拉/选择器） | 全量（含停用，2026-11-26 起） | 无入参（零参端点省略 body） | 恒全量带 `searchText` 与 `status`、`id DESC`、不分页无 total；停用取舍归前端（开单灰显禁选、筛选可选） |
| 详情面 | 按 id 恒返回 | id | 不看 status |
| 写入/引用面 | 事务内二次校验 | `retained` | 见下 |

- **选择面由独立 options 端点承载**：客户 `POST /customer/options`、商品 `POST /product/suggest`、品牌/单位 `*/options`；不要让 `list` 兼职 picker（`surface` 参数已删除，避免第二开关）。
- **检索口径全仓统一 `search_text` 单列词袋（2026-11-26 命名统一，原 brands/customers 叫 `search_token`）**：客户列含名称/联系人/电话（备注不参与），商品列含名称/编码/规格/别名（品牌名不进，经 `brands.search_text` 两段式并入），销售/退货行列含名称/编码/规格/品牌/单位快照；不再有 picker/manage 两套字段面。
- **brand↔customer 链路已对齐（2026-11-25；options 形态 2026-11-26 起也一致），刻意差异登记**：①错误码/审计域归属——品牌挂 `ERR.DICTIONARY.BRAND_*`（wire 值 `DICTIONARY_BRAND_*`；2026-12-05 从 ERR.PRODUCT 迁出，码域与 dictionaries/ 契约文件域对齐）与 `LOG_MODULES.PRODUCT`（品牌=商品字典，路由 `/product/brand`，审计 module 历史连续），客户独立 `ERR.CUSTOMER.*` + `LOG_MODULES.CUSTOMER`；②`ensure` 仅客户有（开单随手建场景；品牌入口已删，`BRAND_ENSURE` 动作码死码已清）；③options 两域同为全量 + 前端本地 filter（option 均带 `searchText`；2026-11-26 客户从 LIMIT 50 远程搜索收编）；④检索派生字段面——品牌列仅名称，客户列含名称/联系人/电话；⑤表单形态——品牌弹窗表单（字段少），客户独立表单页 + 详情抽屉（字段多）。
- **选择面全量模式下「编辑老单不静默丢引用」由全量列表天然成立**：停用客户/品牌恒在 options 里（前端灰显禁选或筛选可选），回显永远找得到 label。历史教训（2026-11-26 前的 take+selectedIds 形态）：**禁止把已选回填塞进分页 list 的 WHERE**——会被 LIMIT 截断、被 keyword AND 掉、`includeDisabled` 分支还可能整段不生效；若未来量级逼回服务端检索形态，ids 补齐是硬性配套。
- **管理面默认含停用、显式 `status` 收窄**；`detail` 恒返回。
- **写入/引用面**：品牌/单位/客户在事务内、扣库存前 `assert*Usable`，`retained` 放行原单已有引用、新增行才拦；销售单的客户在事务内用 `lockCustomer` 的 `SELECT … FOR SHARE` 取状态再断言（create/update 同口径，停用仍用 retained 放行原客户），消除事务外 check-then-act 与并发停用窗口；**商品写入面不拦**（停用=归档不阻断交易，见 §6 例外）。选择面过滤只是体验层，正确性只看事务内这一层。
- 文案/错误码单源（`*_DISABLED` + `disabledMessage`）；被拦不写 operation_logs，强制放行须留痕。

验收：list 默认含停用、传 status 收窄；options 恒全量含停用且行带 `searchText`；detail 停用可取；维度/客户写入 retained 放行、新增拦；编辑引用已停用品牌的商品不被静默清空。

---

## C. API 契约与端到端类型安全（原 api.md）


> 铁律速查（AGENTS.md）是底线摘要，细则在此。


- **全 POST + RPC 风格路径**：所有请求统一 `POST /api/<模块>/<动作>`（如 `/api/product/list`、`/api/sale/create`），参数一律放 body——内部系统无缓存/第三方对接需求，统一格式换取最低出错率；**防重复提交**：提交类按钮点击后立即 loading 置灰，关键单据由单号唯一约束兜底。**GET 例外清单（协议端点，非业务端点）：仅 `GET /api/health`**——探活需被 compose healthcheck/浏览器/运维 curl 消费。任何新增业务端点（含只读查询）一律 POST，不设其他例外
- **零参端点一律省略 body（2026-11-25 统一，此前 z.object({}) 空体与省略 body 两制并存）**：无入参的 POST 端点（auth.me / 各 options / categoryTree / stockWarningCount）契约不声明 `body`，控制器方法不带 `@Body`，前端 `defineApi` 无参调用（wire 上 `defineApi` 恒 POST `{}`，服务端无管道即无校验语义）。**禁止 `z.object({})` 空体声明**——它会让 `probe:validation` 造不出投毒 body 直接 fail（白名单豁免机制已随本裁决删除）；需要"留参位"不是理由，加参数时再加 body schema 并同步 `MIN_ENDPOINTS`（无 bodySchema 的端点不进探针枚举）
- **响应协议**：
  - 成功：`HTTP 200 { code: 'OK', message: '', data }`
  - 业务失败：`HTTP 200 { code: '错误码常量', message: '可直接展示的中文', data: null, details? }`——**message 给人看（默认 toast），details 给程序用（分支/定位字段）**：`details` 可选，仅在需程序化处理时返回；`VALIDATION_FAILED`（zod 校验失败）统一 `details: [{ field, message }]`（与 zod issues 一一对应，前端映射进 naive 表单定位字段）；其他错误码按需自定义 details 结构，需分支处理的在 api-contracts 可选声明 details schema（TS 类型默认宽泛，声明即收窄）；**商品存在性专用码**：`PRODUCT_NOT_FOUND` 的 details 为 `{ missingProductIds: string[] }`（wire id 字符串，全量去重升序），`PRODUCT_DISABLED` 的 details 为 `{ disabledProductIds: string[] }`（开单/退货撞停用档）——两形状随 product 域契约文件声明、不进 core/errors.ts（见「契约包组织」），不归入 `VALIDATION_FAILED`（后者仅 zod 字段校验），message 只列前 5 个 id
  - **401 / 403 / 404 / 500 保留真实状态码**（系统层错误不混入业务层）：401 未登录/token 过期 → 拦截器统一清登录态跳登录；403 无权限 → 统一提示；404 → `SYSTEM_ROUTE_NOT_FOUND`（接口不存在）；500 系统异常 → `{ code: 'SYSTEM_ERROR', message: '系统繁忙，请稍后重试' }`；其余框架层 HttpException（400/408/413 等）→ `SYSTEM_REQUEST_INVALID` 透传原 message——框架层出口码与业务码同一注册表（ERR），只有全局过滤器引用
  - **code 为常量字符串，按模块嵌套组织**：`ERR.AUTH.UNAUTHORIZED`、`ERR.PRODUCT.IN_USE` 这样的访问路径（IDE 按域补全），**叶子值保持扁平大写下划线**（`'AUTH_UNAUTHORIZED'`、`'PRODUCT_IN_USE'`——wire format / 日志 / grep 友好）；成功为 `'OK'`；定义于 api-contracts 并导出 `ErrorCode` 联合类型（递归压平叶子值且 **Exclude 掉 'OK' 只含失败码**——BizException 等失败构造位类型上收不进成功码，成功码只出现在 `ERR.OK` 与 `ApiResponse.code: string`），前端分支处理有完整类型提示（多数业务错误统一 message.error 即可，少数场景如库存不足、名称重复按 code 分支）
- **请求追踪**：后端全局中间件生成 requestId（短随机串），贯穿该请求全部日志并写入响应头 `X-Request-Id`；**响应体不加 requestId/path/timestamp**（响应体字段必须有前端消费方）；HTTP 500 的 toast 附带 requestId 后 8 位（如"系统繁忙，请稍后重试（编号 a1b2c3d4）"），报障时按编号检索日志
- **常量与枚举规范（防字面量漂移）**：一切跨端字符串常量（状态、模块名、动作名、错误码等）的**唯一事实源 = api-contracts**（constants.ts 等），前后端业务代码禁止散写字符串字面量；**错误码字面量有自动守护**——`scripts/check-contract-drift.mjs`（挂 `pnpm lint`，2026-10-24）扫 server/client 生产码，与 errors.ts 叶子值同形的字符串即红（存量 6 处已收口为 `ERR.*` 引用）；e2e/ 与单测豁免（断言用字面量是合理姿势，契约改值时断言必须红给人工确认）；**错误码三项纪律由注册表护栏测试钉死（2026-12-06）**——`api-contracts/src/tests/err-registry.test.ts` 锁叶子 wire 值全局唯一、值恒等于「域名_键名」派生（顶层 OK 例外）、退役码防复活清单（`AUTH_USERNAME_EXISTS` 退役后 AUTH 域不得再出现 USERNAME_*），新增错误码必须走派生形式、改码迁移先撞这张网；**枚举判断同样禁字面量**——`scripts/check-enum-literals.mjs`（挂 `pnpm lint`）扫 server/client 生产码的 `status/settlement/target/bizType/severity/duplicatePolicy/policy/reason/reasonCode/surface/db/warning/warningType/stock/mode/block === '<枚举值>'` 与流水类型 `case`，命中即红（测试/demo/generated 豁免）；**封闭小集合**（如用户状态）在 DB 层用 Prisma enum 加约束，**开放增长集合**（如日志模块/动作，随里程碑扩充）DB 层用 varchar + 契约常量做类型层锁死；DB 存量数据映射回契约类型时用显式收窄（as LogModule 等）并给中文映射留 `?? 原值` 兜底；**状态中文映射（`*_STATUS_NAMES`，`Record<域Status, string>`）紧邻各自域常量放契约包**（server 日志文案与前端展示同源），**只在有消费点时存在**——零消费的映射就是死代码（2c36ff2 删过三个），重建必须与消费点同提交落地（出生即有消费者）；穷尽性 Record 的价值：域加状态值时映射缺键编译报错，替代三元 `'启用' : '停用'` 对新值的静默错显
- **文案单源口径（跟决策走，不立字典，2026-11-25）**：文案归谁看**判定归谁**——单触发点就地写在 throw/映射点旁；同域第 2 个触发点（或断言+兜底双路径）提为 `{ code, message }` 条目放**域内既有共享件**（形态对齐 `PRODUCT_DELETED_ON_WRITE`：`PRODUCT_NOT_FOUND`/`PRODUCT_VERSION_CONFLICT` 在 `product-guard.ts`、`PRODUCT_DELETED_ON_WRITE`/`SALE_ITEM_PRODUCT_DUPLICATED`/`SALE_ORDER_VERSION_CONFLICT`/`SALE_RETURN_VERSION_CONFLICT`/`SALE_ORDER_NOT_FOUND`/`SALE_RETURN_NOT_FOUND` 六条目在 `sale/sale-guard.ts`（NOT_FOUND 与 VERSION_CONFLICT 均已实体分层为 ORDER_/RETURN_ 双码，2026-12-06 起 wire 值与常量名同名））；跨域转述收归**表主域判定件**随件导出、引用方只许 import 条目禁止散写（`customer-lock.ts` 的 `CUSTOMER_NOT_FOUND_ON_WRITE`）；common 只收跨域通用句式生成器（`disabledMessage`），点名域的句子不进 common；**不新建 `*-messages.ts` 字典**——文案是场景决策不是词条，管理面「请刷新」与开单面「请重新选择」的分叉是特性，字典鼓励合并同义项反磨平场景；零消费条目即死代码（对齐 `*_STATUS_NAMES` 裁决）。机械守护 `scripts/check-message-dup.mjs`（挂 lint）：同一「错误码+中文文案」跨 ≥2 生产文件即红（单引号与模板串都扫，模板串按源码骨架逐字比对），测试/generated 豁免、同文件重复不拦（product-data 断言与 FK 映射同句是既定风格）——先就地写、红了再收敛；存量已收口
- **桶码豁免（2026-11-25）**：`VALIDATION_FAILED`、`SYSTEM_ERROR`、`SYSTEM_DATA_CONFLICT` 是协议级聚合码——zod 字段各有语义、P2002/P2025 兜底按上下文给不同处置句，一个码多种文案是设计，`check-message-dup` 不要求它们收敛。**域码不适用这条**：同一个域码承载 ≥2 种用户动作（不存在 / 状态不允许 / 版本冲突 / 被引用）就是码不够用，按「用户下一步动作」拆码，别靠文案补
- **CUSTOMER 域不实体分层、EXISTS 不拆场景码（2026-12-06 评估定稿）**：customer 是单实体域，`域_场景` 两段式即派生纪律的合法形态（强加实体层只产生 `CUSTOMER_CUSTOMER_*` 冗余前缀，对照 DICTIONARY 的实体层在那里是区分性信息）；`CUSTOMER_EXISTS` 承载新建/改名撞名与档案域先例同构（brand/unit 同为单 `*_EXISTS` 码），两场景用户下一步动作同一去向（到客户管理处理同名客户），文案微差（启用/核对）由 `CUSTOMER_DUP_CREATE`/`CUSTOMER_DUP_UPDATE` 条目区分、前端零按码分支；NOT_FOUND 三场景（detail/CAS 写查无/开单锁行）同理靠 message 与 `CUSTOMER_NOT_FOUND_ON_WRITE` 条目区分——待前端真出现按场景分流需求再拆码，不预设
- **前端只认 code（2026-11-25）**：`message` 是展示文本，前端只可 `toast(err.message)` 直显；禁止按文案内容分支/匹配，稳定交互（刷新/重选/重试/跳转）一律按 `code` 分支——后端改措辞不得改变前端行为。反向约束同 `check-contract-drift`：`code` 的语义变更必须让消费方一起过编译/过检
- **文本工厂与字符集门（2026-10-24；2026-12-09 拆分——清洗原语/归一件在 `api-contracts/src/core/text-clean.ts`、schema 工厂在 `text-field.ts`；清洗口径 canonical 见 `backend.md` §E）**：`stripInvisible`（剥不可见字符内核，字符集单源；保留 ZWJ/ZWNJ 以免拆散 emoji 组合）、**L0/L1 统一管线 `cleanPipeline`（私有）**（NFC → 断行归一 → 剥不可见（登记表派生全剥/保 LF 双正则）→ 折全角，`keepLF` 开关分叉；`toSingleLine`/`toMultiLine`/`textPrelude` 三出口共用——2026-12-09 收口：此前 `toMultiLine` 内联重写管线并以 `MULTILINE_KEEP_LF_RE` 手抄 `INVISIBLE_RE` 减 `\n`，两份字符集副本改一忘一即单行/多行口径静默分叉；转半角是所有文本唯一会改可见字符的处理——`ＴＣＬ`→`TCL`、`Ｐ1001`→`P1001`，见坑 144）、**L1 `toSingleLine` / `toMultiLine`**（形态层：单行把换行/制表换成空格再压空白，多行保留换行、制表换空格）、`hasSearchableChar`（是否含 Latin/Han/Greek/Cyrillic/数字之一；**只给商品编码的 `codeIssue` 用**——名称不再设检索门，见 `backend.md`）、`foldFullwidthAlnum`（全角**字母数字**→半角，L0 用）、`foldFullwidth`（全角**整段** U+FF01–FF5E 与全角空格→半角，给**编码归一**与派生数据——搜索 `toWordForm` 与判重键；名称等自由文本不用它，全角标点是书写习惯）、`requiredTextField`（必填单行：`label/max` + `min/minMessage/maxMessage` 可定制；**不设检索门**——2026-11-01 删除"至少一个可检索字符"，理由是 `raw` 形态让纯符号名照样可搜，见 `backend.md`；同一天把原 `nameField` 合并进来）、`nullableTextField`（可空**单行**短文本，剥完为空归一 null）、`nullableTextAreaField`（可空**多行**文本：**保留 `\n`**、CRLF/CR 统一为 LF、其余不可见字符照剥，2026-10-28）、`searchKeyword`（查询关键字）、`importColumn`（导入列：允许空串表达"该列没提供"，L1 单行 + 长度，与名称入库同一个 `toSingleLine`）、`isIdentifierCharset`（**身份字段白名单门**：商品编码与导入编码列只收半角可打印 ASCII（**不含空格**）+ 汉字（U+4E00–9FFF，命名常量 `IDENTIFIER_HAN_RANGE`；检索侧 `\p{Script=Han}` 故意更宽——白名单闭合取窄域，扩展 A 区不收编码，2026-12-09 登记），越界拒收，2026-11-01；配套文案 `IDENTIFIER_CHARSET_MESSAGE` 随唯一消费方 `codeIssue` 落在 `product/code.ts`，与 `CODE_SPACE_MESSAGE`/`CODE_NEEDS_CHAR_MESSAGE` 相邻——core 只留判定，用户可见文案跟决策点走）。**分工而非一刀切**：所有文本先过 L0（**含全角字母数字转半角**——这类字符对任何字段都没有正面价值）；自由文本（备注/客户资料）**净化、不拒绝**——防的不是攻击（内部可信用户），是复制粘贴带入不可见字符后"视觉相同却搜不到/判重对不上"；身份字段（编码/单号）在 L0 之后**拒收**白名单外字符——`Ｐ1001` 先变 `P1001`、再撞保留段被拒（不会被静默建成系统号），`Ω`/`é` 仍直接拒；**编码另有严格归一（2026-11-01）**：`normalizeCodeInput` 先把空白形态统一、全角段整段折半角（`Ａ－１`→`A-1`），再由 `codeIssue` 按「禁空白 → 字符集 → 至少一个字母数字汉字」只报第一条——表单 refine 与导入行内校验共用这一份，两边文案不会漂；emoji/符号一律保留，且保留 ZWJ（U+200D）/ZWNJ（U+200C）（组合连接符，剥掉会拆散 emoji/改变字形），只剥 U+200B/方向控制/词连接符/BOM。接入现状：`requiredTextField` 13 处（10 处名称域：品牌/单位/分类/客户/商品/用户/导入列等，label 传「XX名称」；3 处身份/别名域：用户名 ×2、商品别名）、`nullableTextField` 37 处（规格/地址/单位/联系人等单行域）、`nullableTextAreaField` 10 处（**全部是 textarea 备注**：品牌/客户/用户/商品/销售单/退货）、`searchKeyword` 11 处（brand/unit/category 传上限 100，其余不设限）。**单行 vs 多行是硬分界**：单行域走 `toSingleLine`（换行/制表**换成空格**——2026-11-01 前是直接剥掉，粘贴 Excel 多列会粘成一个词、永远搜不到，坑 145）；多行域走 `toMultiLine` 保留换行；textarea 备注误用单行工厂 = 静默吞掉用户敲的回车——凡前端 `n-input type="textarea"` 绑定的字段必须用 `nullableTextAreaField`。**`searchKeyword` 与两种 nullable 文本字段的 max 必须带中文文案**——zod 裸 `max()` 吐英文原文，而它经 `ZodValidationPipe` 原样进用户可见 message、前端 `defineApi` 也直接 toast 它。
  - **归一前奏单源（`textPrelude`）**：契约 `core/text-clean.ts` 的 `textPrelude`（NFC → 断行变空格 → `stripInvisible` → `foldFullwidth`）被 `core/normalize-dup.ts`（判重 `normalizeForDup`）、server `common/search/forms.ts`（检索三档 `toRawForm`/`toWordForm`/`toCompactForm`）与 `product/code.ts`（编码身份归一 `normalizeCodeInput`）三路共用，不复制步骤或正则——两侧口径一旦分叉就是"视觉同名、判重/检索对不上"的静默故障。
  - **可空语义由调用方决定**：`nullableTextField` 只做卫生与长度，差量/全量语义靠调用方包 `.optional()`（编辑差量）或 `.default(null)`（新建/全量），见下一节。
  - **手写副本已全部收口（2026-10-28）**：原先手写 `stripInvisible(s).trim()` 的 4 处（`product/import.ts` 的 `importColumn`、`product/product.ts` 的别名条目与商品编码、`system/user.ts` 的用户名）已迁入 `requiredTextField`（必填，文案可定制）与 `importColumn`（导入列：允许空串表达"该列没提供"，走与名称入库同一个 `toSingleLine`）；商品编码另有自己的门（`codeText` = `normalizeCodeInput` + 长度 + `codeIssue` 三条判定），不走 `requiredTextField`。现在全仓仅这两个新工厂（`requiredTextField` / `importColumn`）与既有工厂共用 `stripInvisible` 内核、字符集单源，不再有手写副本；导入品牌名走名称归一，避免 "正  泰" 绕过品牌去重入库。
- **校验文案与失败通路（2026-10-26）**：zod 的 `issue.message` 是**用户可见文本**，两条通路都会原样露出去——服务端 `ZodValidationPipe` 把它拼进 `BizException` 的 message 与 `details`；前端 `defineApi` 在发请求前先 `bodySchema.safeParse`，失败即 toast。因此：① 兜底是 `api-contracts/src/core/zod-locale.ts` 的**自研中文词条**（覆写官方 zhCN 的机翻条目、其余委托官方兜底；裸 `min/max/int/enum/format` 天然输出自然中文，"不写 message"是合法状态；经包 barrel 转发导出、加载即生效，勿给包加 `sideEffects:false` 把它摇掉）；② 显式 message 优先于词条且措辞更好（"品牌名称最长 50 个字符"类），值得写但不再是义务——护栏是 zod-locale.test.ts 矩阵锁 + schema-sweep.test.ts 全仓扫描（189 个 schema × 16 坏输入全检无英文）。③ 前端先行校验失败**不得抛裸 `ZodError`**：它不经过 axios 拦截器、全仓无捕获，最终落进 `main.ts` 的 `unhandledrejection` 只弹一句"页面出现异常"，真实原因只在 console（`client/src/api/zod-error.ts` 负责转成 `RequestError(VALIDATION_FAILED, message, details)` 并就地 toast——`RequestError.handled=true` 让全局兜底跳过，不双弹；details 形状与服务端一致，字段级消费方不区分来源）。响应侧 `responseSchema.parse` 抛原生 ZodError（形状不符 = 契约漂移，该响），**按 DEV 门控**：dev 与 node 测试环境恒开、生产构建（vite 静态替换 `import.meta.env.DEV=false`）关闭——两端 `defineApi`/`authApi` 共用 `define-api.ts` 的 `parseResponse` 唯一入口。④ **失败汇总单源（2026-10-26）**：issues → `{ message, details }` 的拼装（`字段.路径: 消息`、details 截断 20 条 +「另有 N 处」尾注）唯一实现在契约包 `validationSummary`（`validation.ts`），服务端 Pipe 与前端 zod-error 都消费它——此前两端各写一份同构逻辑，任何一端改格式另一端必跟丢（铁律 94）
- **编辑差量语义（2026-10-24 收敛，用户裁决）**：Update 契约的可选字段统一 **undefined = 不改动、显式 null/[] = 清空**——禁止 `default(null/[])`（它把"不传"静默变成"清空"，差量调用漏传即丢数据，write-paths w2 实证过：商品 update 漏传 brandId 清掉了品牌引用）。首个落地：`ProductUpdateSchema`（服务端实现 = before 终态 + dto 非 undefined 项合并后走同一落库映射，searchText 随终态重建，min≤max 差量下服务端复检）。**逐域收敛进度（2026-10-26）**：品牌/商品/用户 → 销售（remark）/退货（remark）/进货（supplierName、remark）/收款（method、remark）**已改 `.optional()`**；**金额与结算类字段仍保持 `default`**——`PaymentUpdate.writeOffAmount` 改 optional 会把"没改优惠"变成"优惠按 0 入账"（服务层 `money(dto.writeOffAmount ?? '0')`），`customerId`/`settlement`/`discountAmount` 参与散客判定与金额计算，漏传即改语义。判据：**该字段漏传时服务层是"忽略"还是"参与计算"**——前者可 optional，后者必须有确定值。create 场景 default 语义不变（新建必须有确定值）。
- **商品域对齐（2026-11-06）**：`product/update` 改真差量（`code/name/unitId/salePrice` 均可省，末链 `.refine(至少一项)`，未传字段不进 `data`）；`product/delete` 必带 `version`（令牌）；`batch-category`/`batch-status` 回 `{ updated, skipped: [{ id, reason: 'already'|'missing' }] }`；并发证据 `pnpm probe:crud-product`。
- **容量上限（2026-10-26 zod 收口）**：数组入参不设上限 = 允许单请求塞任意长列表，服务端在**一个事务里逐行 insert + 逐商品取库存行锁**，最终撞 `statement_timeout(30s)`（30s 被 PG 取消整单回滚）——用户看到"系统繁忙"而不是"行数太多"，是最难归因的失败形态。上限常量（`api-contracts/src/sales/constants.ts` 单源，前后端禁散写）：`ORDER_ITEMS_MAX = 500`（销售/退货的 `items`）。上限值取"业务实录量 × 两个数量级余量"，千行级已属导入场景（走 Excel 导入端点，预检 `ImportValidateRequestSchema.rows` 单次上限 2000、提交 `ImportCommitRequestSchema.rows` 单片 200，前端自动分批）。**已设上限的既有先例**：`ImportValidateRequestSchema.rows.max(PRODUCT_IMPORT_ROWS_MAX=2000)`、`ImportCommitRequestSchema.rows.max(PRODUCT_IMPORT_COMMIT_CHUNK=200)`、`ProductBatchIdsSchema.max(200)`、`SaleLastPriceQuerySchema.productIds.max(50)`。兜底仍是 `BODY_LIMIT = 2mb`（`main.ts`，超限转 413），但它是防线不是规格。
- **端到端类型安全（契约模式）**：`packages/api-contracts` 定义每个端点的 `{ path, body/query 的 zod schema, response 类型, 可能的业务错误码 }`，为前后端唯一事实源——后端 controller 消费同 schema 校验并按契约约束返回类型，前端类型化 apiClient 按契约推导入参/出参类型并对接 TanStack Query；schema 变更时前后端不一致处直接编译报错。**不用 tRPC**（需换/适配 NestJS，得不偿失）、**不用 OpenAPI codegen**（与 zod 双份定义）；dev 模式下 apiClient 对响应做 zod 运行时校验（后端违约即暴露），生产关闭（见上段 DEV 门控）。**`InferBody` 推导的是 z.input（调用方视角）**：带 `.default()` 的字段在 output 类型里必填、在 input 里可选，请求体类型必须用 input——用错方向会在每个带默认值的端点上出现必填性假阳性（2026-10-26 e2e 契约化时实证）。**e2e 是契约的第三类消费方（2026-10-26）**：API 级护栏族（write-paths/brand-rules/sale-search/return-flow）经 `e2e/helpers/api.ts` 调接口——path 取契约端点常量、body 按 `InferBody` 类型推导，契约字段改名在 `pnpm typecheck`（已并入 `e2e/tsconfig.json`）直接红，根治坑 102 的"e2e 手拼 body 漂移成假失败"；响应侧刻意不 parse（宽形 `{code, data: any}`）——护栏断言业务数字，wire 形状校验是 defineApi 的职责。**端点形状的类型面（2026-12-10 收口）**：`Endpoint` 的 `method` 携带方法字面量（`Endpoint<M, B, R>`，`defineEndpoint` 逐调用保留）、`path` 是 `` `/${string}` `` 形态门（漏前导斜杠编译红）；`defineApi` 参数类型为 `Endpoint<'POST', …>`——client 执行器只会 POST，GET 端点（唯一例外 /health，不走 defineApi）过不了门，这是铁律 1 的类型面。护栏钉在两处：`packages/api-contracts/src/tests/endpoint.test.ts`（path 形态门 / InferBody z.input 与 InferResponse z.output 双向 / 无 body 恰为 undefined、无 response 恰为 unknown）与 `client/src/api/define-api.test.ts`（POST 门 @ts-expect-error，放宽门必 TS2578 红）。**契约↔Nest 路由双射（2026-12-10，probe:validation）**：起真 app 后枚举两侧路由（契约侧走全部 `*Contracts` 组的 method+path，Nest 侧走 container 模块→controller 类的 PATH/METHOD 元数据），断言 `method /api<route>` 集合双向全等——server 路由串存两份（契约对象 + controller 装饰器）这一维度自此前有编译期形态门（本段）、后有集合级双射（漏注册/黑户路由/方法漂移全收），变异实证两侧改名均红。
- **schema 命名收尾词表（2026-11-22 封闭化）**：**收尾词定方向**——请求家族：动词（开集，与端点动作同名，如 `SalesCreateSchema`/`BrandSaveSchema`）、`Query`（读请求体，如 `BrandListQuerySchema`）、`Input`（可复用输入子件/行项目）、`Request`（协议级请求）、`Id`/`Ids`（id 定位命令体，2026-11-25 钉死方向：`XxxIdSchema`={id} 详情读体、`XxxBatchIdsSchema`=批量 id 集合；{id, version} 删除令牌一律动词收尾 `XxxDeleteSchema`——brand/unit 旧口径 `BrandIdSchema` 带 version、`XxxDetailQuerySchema` 裸 id 属既有遗留，动到再迁）；响应家族**封闭 4 token**：`Dto`（实体/详情/嵌套子件）、`ListRow`（列表行，可与 Dto 同形别名）、`Option`（下拉/联想选项）、`Result`（命令/批量/导入结果）。新增响应收尾词必须登记本表。端点定义里 `body:`/`response:` 的位置仍是真值，命名只是索引
- **命名配套三条**：① 字段校验器单独一层（小驼峰如 `newPasswordSchema`、`moneyInputSchema()`，及导出的枚举 schema 如 `ImportRowStatusSchema`），字段级无方向、不进词表；② 豁免登记：`JwtPayloadSchema`（token 内嵌 payload，非 wire 形）；③ 类型层的 `Dto` 后缀**不背方向语义**（`BrandSaveDto` 是请求类型），方向只看 schema 的收尾词
- **契约包组织**：按**业务子域**组织——承载多个子实体或超约 300 行的域升级为文件夹（子域一文件 + 聚合 index，如 `dictionaries/{brand,unit,category,index}.ts`、`product/{product,import,index}.ts`、`system/{user,log,index}.ts`），单实体域保持单文件（auth/health…）；**禁止按技术类型横切**（schemas/constants/endpoints 目录会把一个域的变更散射到 N 个文件）。**`src/core/` 是唯一的例外，且它不是横切**：放的是**跨域公共原语**——被 4 个以上域引用、且不含任何业务实体的文件（`endpoint/pagination/date-field/errors/validation/text-clean/text-field/number-field/money-field/text-limits/batch-result/field-list/normalize-dup/zod-locale/money-error-map`，共 15 个；errors.ts 只收跨域四件 `ApiResponse`/`FieldError`/`ERR`/`ErrorCode`——域专属 details 形状随域文件，先例 `ProductNotFoundDetails`/`ProductDisabledDetails` 在 product/dto.ts）。判据是"这个文件改了会不会牵动所有域"：会，进 core；只牵动自己的域，留在域文件里。**字段级校验器与端点定义分家**（2026-10-27）：`endpoint.ts` 只放端点契约公共形状（`Endpoint`/`defineEndpoint`/`InferBody`/`InferResponse`），分页入参/出参/刻度在 `core/pagination.ts`（`PageQuerySchema`/`PageResultSchema`/`PAGE_SIZE_*`/`PAGE_MAX`），字段校验器各自成族——`text-clean.ts`（清洗原语/归一件/身份门，判重与检索的跨包单源）与 `text-field.ts`（名称/可空文本/搜索词 schema 工厂）、`money-field.ts`（金额/数量/税率）、`date-field.ts`（`dateStringSchema`/`optionalDateField`/`refineDateWindow`，字形+日历双门先后单源于 `calendarDayIssue`，server `date.ts` 断言同出口复用）。新校验器加进对应族的文件，不要塞回 `endpoint.ts`（历史上日期校验混在那里纯粹是最早只有那个文件）。**文本限长单源规则（2026-11-22）**：跨域共用字段进 `core/text-limits.ts` 的 `TEXT_LIMITS`，域内 schema 直接引用，client/server 消费跨域族键也直接引 `TEXT_LIMITS.*`（不起域别名）；域内独有上限走域文件常量（先例 `INVENTORY_ADJUST_REMARK_MAX`，可派生）；`*_NAME_MAX` 类域别名仅用于单实体字段有外部消费者时。TEXT_LIMITS ↔ DB VarChar 宽度由 `server/src/common/prisma/text-width-guard.test.ts` 双向钉死，改限长必须同改两侧；契约枚举与 prisma 枚举的集合相等、金额值域与 Decimal(12,2)/(5,2) 精度，由 `server/src/common/prisma/db-alignment-guard.test.ts` 双向钉死。core 内部依赖极少（type 边仅 `validation → errors` 一条；值级边 `text-field → text-clean`、`text-field → text-limits`、`normalize-dup → text-clean`、`validation → zod-locale`、`field-list → number-field`，2026-12-10 field-list 原语化登记现状），也**故意不建 index.ts**——里面没有需要合并的契约对象，根 barrel 一行一个文件更直白。测试一律放 `src/tests/`（见 testing.md「测试文件放哪」）。包内导入铁律：**任何文件禁止从任何 index 导入**（包根与子文件夹皆是），一律从具体文件导入（坑 ③ 防循环）；子文件夹 index 只做再导出与契约对象合并（`dictionariesContracts = {...brandContracts, ...}`，保持既有消费名与键）。**文件内固定段序**：常量 → DTO（读）→ 查询 → 批量 → 保存 → 命令体（详情/删除）→ 端点，注释分隔——打开任何契约文件都知道去哪段找什么（域没有的段直接跳过，如分类无查询/批量段、客户多随手建段、商品导入子域多「请求」段）。批量结果（BatchStatusResult/BatchDeleteResult）不设域别名——端点 response 与消费方直引 core/batch-result 形状；批量启停入参 = XxxBatchIdsSchema.extend({ status })（idListField 配置同文件单实例）；域内纯转发别名不导出（ListRow 除外：列表行分化缝），无包外消费方的 schema/类型不导出（Option 与 Update 中间体等文件内私有）；例外登记：客户域 `CUSTOMER_SAVE_FIELDS` 有包外消费方（client `customer-patch` 的差量白名单单源）故保留导出——brand 的 `BRAND_SAVE_FIELDS` 删的是零消费死导出，二者性质不同勿混淆；商品批删结果 `ProductBatchDeleteResultSchema` 保留域内导出——reasonCode 四值 `missing/referenced/has_stock/has_records` 是商品真实域形状（core 仅 `missing/referenced` 两值），非纯转发别名，批量启停/改分类无域形状、端点直引 core；形状骨架由 core `makeBatchDeleteResult(reasonCodes)`/`makeBatchStatusResult(reasonCodes)` 参数化单源（2026-12-09 收口，两域同工厂只差词表、各域 schema 退化为薄壳，坑 94 同构；域文件手写结果壳由 `src/tests/batch-result.test.ts` 源码扫描钉拦截）。**超 300 行就升级为文件夹，拆分点照服务端**（2026-10-27）：`sales/`（`sales.ts` 销售开单 + `sale-return.ts` 销售退货，原 612 行按半切开，跨文件只有 `SalesIdSchema` 一条边）、`inventory/`（`biz-types.ts` 流水类型 + `adjust.ts` 报损报溢 + `stock.ts` 实时库存 + `records.ts` 出入库流水）。**为什么是文件夹而不是平铺**：平铺会把 src 根重新堆满（拆分目的就是让根清爽），且文件夹形态已有 `dictionaries/`、`product/` 两个先例与聚合 index 惯例。**拆出的子文件同样要吃"禁止从 index 导入"铁律**——跨子文件复用走具体文件（`sales/sale-return.ts` 从 `./sales.js` 取 `SalesIdSchema`），不经过 `sales/index.js`。契约与服务的文件边界保持一致，"改退货流程"在两端都落在同名文件里
- **契约包风格债复盘（2026-12-07，三立此存照项收口）**：①聚合导出两惯例实为同一形态——client 每个 `api/<域>.ts` 恰消费一个页面域契约对象（多实体域合并、单实体平铺、分页面域双对象如 sales/inventory），现状即一致不改码；②文本上限三形态均无死实例——`TEXT_LIMITS` 总表（跨域与集中登记键如 categoryName/username）、`CUSTOMER_TEXT_LIMITS` 域内表（宽度守卫+客户表单两消费方）、`*_NAME_MAX` 别名（maxlength/import-rules 消费）皆为「有消费者即许可」的规则实例，不强行归一；③批删 `skipped[].reason`（人读句）+`reasonCode`（结构化码）双字段是对「message 给人看/details 给程序用」协议哲学的有意复刻，core 档案域两值与 product 商品域四值是两个真实域形状非重复——唯一真债是同义叶子双名，core `in_use` 统一为 `referenced` 使 core 词表成为商品域词表真子集（2026-12-07 wire 迁移）
- **库存域契约语义（2026-12-10 注释退役随迁，原 inventory/adjust.ts、stock.ts 行内注释知识）**：adjust 的 changeQty 带符号——负=报损/正=报溢（负库存照记不拦截，§A C2），不设调整单表（REQUIREMENTS 5.3）；零值双门：L1 契约 `nonZeroQuantityInputSchema`（字段级定位）+ L2 服务层 `isZeroDecimal` 拒并不开事务（双层并存合法形态）。reason 为封闭五值且值即中文标签、额外说明走 remark——「方向（原因）：备注」拼装单源 = 契约 `composeAdjustRecordRemark`（方向词契约常量 `INVENTORY_ADJUST_DIRECTIONS`，server `buildAdjustRecordRemark` 只做取向 + 超宽拒），`INVENTORY_ADJUST_REMARK_MAX` 由方向×原因闭集派生前缀上限——加长原因自动收紧 client maxlength，派生与拼装形态钉在契约包 `tests/inventory.test.ts`。stock 的 warningType 行级三态（negative=负库存/low=低于下限/high=高于上限/null=正常或未设阈值）与 warning 筛选五值（warned=三态并集、normal=其余含无库存行按 0 计）判定单源在 server `classifyStockWarning`/`stockWarningConditionSql`，行级三态集合契约侧一份（`STOCK_WARNING_TYPES`）；hideZero 只藏 qty=0（负库存恒显示），status 缺省不过滤（停用残货仍需可见可清）。
- **主键 / 版本号原语（2026-11-24，`api-contracts/src/core/number-field.ts`）**：id 与 version 的唯一来源——`idField`/`optionalIdField`/`nullableIdField`/`idListField` 全部是**规范十进制字符串**（无符号、无前导零、1~19 位、≤ `9223372036854775807`），`versionField`/`countField` 仍是 number。全仓 id 入参/出参与 version 一律走这些原语，禁止再散写 `z.number().int()`；**wire 上 id 是 string 不是 number**：DB 的 BigInt 可达 2^63，JS number 超 2^53-1 会丢精度，拿错 id 去改/删会指向另一条记录（真·生产事故点）。DTO 出参同样按 DB 列宽兜底（name/remark 补 max），全部带中文文案；新增域复用同一原语，勿复制。
- **id 全链路：wire string / 内部与 DB bigint（2026-11-24，wire-id 边界守卫）**：wire（API JSON、客户端状态、路由参数）一律十进制字符串，客户端当不透明串，不 `Number`/`parseInt`、不参与算术与大小比较；服务端内部与 DB（Map key、方法入参、跨服务调用、库存流水 `bizId/operatorId`、`operation_logs.target_id`）一律 `bigint`。**唯一编解码** `server/src/common/utils/wire-id.ts`：入库 `toDbId(string | bigint)`（规范校验，非法抛 `VALIDATION_FAILED` 而非 `SyntaxError`；内部已是 bigint 时原样返回）、出参 `toWireId(bigint | number): string` / `toWireIdOrNull`（number 位收 jsonb 聚合数值 id，2026-12-06）；**禁止散写 `BigInt(...)` 与 `Number(x.id)`**（`scripts/check-wire-id.mjs` 已入 lint 钉死；P 码水位 `product-code.ts` 是唯一豁免）。JWT 是唯一保留的 string→bigint 边界：token 的 `sub` 仍是 string（登录/改密签发点走 `toWireId`），守卫解码后 `toDbId(payload.sub)` 一次，`req.user` 用 `AuthUser.id: bigint`；业务层不再出现 `operator.sub`。审计 `detail` 里的 id 必须 `toWireIdOrNull`；`product_code_counters.seq` 保持 BigInt。
- **时间字段序列化**：API 时间字段由后端直接输出格式化字符串——datetime `YYYY-MM-DD HH:mm:ss`、date `YYYY-MM-DD`，前端纯展示、不解析不转换（彻底规避 Prisma ISO 序列化的时区错位）；输入同步接受 `YYYY-MM-DD` 字符串；契约 schema 中日期入参一律用 `dateStringSchema`（**同时校验字形与日历存在性**：`2026-02-31`、非闰年 `2026-02-29` 在此拒绝——放过去会在服务端 `new Date` 里宽松进位成 3 月 3 日，静默改日），时间戳出参为 string 不做格式校验。**日期窗口（dateFrom/dateTo、startDate/endDate）一律包 `refineDateWindow`（date-field.ts，2026-10-26）**：零填充形态下字典序即时间序，反区间在契约层拒绝（挂 to 端"开始日期不能晚于结束日期"）——此前 8 处窗口反区间静默空结果；`.extend` 保留基座 refine。**对象级 refine 只许落在"终端 schema"**（2026-10-29）：zod 4 把 `.refine`/`.superRefine`/`.check` 过的对象标记为"含 refinement"，之后 `pick/omit/partial/merge` 与**覆盖已有键**的 `extend` 一调就抛（`.pick() cannot be used on object schemas containing refinements`），而 **`tsc` 完全不拦**（实测 `--noEmit` exit 0，五个调用全绿）——这是导入期炸栈、`git blame` 指不到真凶的形态。故口径：跨字段校验放"端点直接消费、不再被拼装"的 body（日期窗 refineDateWindow、`ProductCreate/UpdateSchema` 的 min≤max），共享基座只许**字段级** transform（如 `idListField` 去重，pick 后加工仍跟着字段走）。要覆盖键用 `safeExtend`；要给封口 schema 加字段只能用 `extend({ 新键 })`。`src/tests/schema-tail-safety.test.ts` 把这条口径变成可执行清单：`SPLITTABLE`（可拆基座）混入对象级 refine 立刻红、`SEALED`（封口 schema）若变得可拆也红（强制一次决策），新增共享基座记得登记。。**渲染精度契约 = 秒**（毫秒在 `formatDateTime` 里被截掉，属展示约定不是缺陷）——故它的输出**只许展示**，禁止用于比较、相等判断或并发令牌（令牌用整型 `version`，坑 74）
- **导出**：列表导出由前端生成（xlsx 库，取当前筛选条件全量数据），单次导出上限 10000 条，超出提示缩窄条件
- **文件流接口**：Excel 导入的前端交互 = xlsx 库在浏览器端解析为 JSON rows 后走 JSON 契约上传（`POST /product/import/validate`（只读预览）/`POST /product/import/commit`（分片提交），前端预览行 + 后端逐行反馈成功/失败原因；模板下载同为前端 xlsx 生成）。**导入的行校验不在管道层（2026-11-02）**：端点 body 只守信封（`rows` 必须是对象数组、≤单次上限（当前 300 行），`ZodValidationPipe` 照旧拦这些），行内字段由服务层逐行 `safeParse(ProductImportRowDtoSchema)`——一行名字空着只让那一行失败，不会整批 400（与编码/分类/品牌那些业务校验同一层，失败粒度只有一种）——**不走 multipart**（multipart 仅在需要服务端解析原始文件时才启用，v1 未用到）；下载/导出返回二进制流（`responseType: 'blob'`）不走 JSON 契约；文件流接口的业务错误仍是 JSON 响应体（code/message），前端按 content-type 区分处理
- **时区**：本项目仅服务东八区。时刻列为 **timestamptz（瞬间语义，类型强制）**——存储/DB 默认值/手工 SQL/raw 比较全链路不依赖任何约定；会话时区**双层钉死**：compose `command: -c timezone=Etc/UTC`（部署层）+ 连接参数 `options: '-c timezone=UTC'`（`PrismaService` 构造期，连接层，托管 PG/恢复库/手工实例都生效）+ 启动断言非 UTC 即拒绝启动（坑 73）。东八区只在三处边界显式参与——API 输出渲染（formatDateTime/formatDate 固定 +08，收口于 server `common/utils/date.ts`）、校验文案的 date 边界渲染（契约包 `zod-locale.ts` 的 `epochText`：epoch 毫秒固定 +08 加偏移后读 UTC 字段即得墙钟、floor 到分钟，进程 TZ 免疫，坑 72 同口径）与窗口入参折算（beijingDayStart：'YYYY-MM-DD' → 东八区零点瞬间，喂时刻列；parseDate：date-only → UTC 零点瞬间，喂 @db.Date 列，坑 ⑪；折算均**严格拒绝不存在的日历日**，不宽松进位）。raw SQL 比较时刻列：ISO 带 Z 串 + `::timestamptz` 收口，**禁 `::timestamp`**（裸 timestamp 字面量按会话时区解释，坑 73）；全链路不读进程时区；业务日期（@db.Date，单据日期）与创建时间分离，允许补录
- **并发控制（乐观锁）**：可编辑单据（销售/退货）各带 `version Int @default(0)` 并发令牌，DTO 下发 `version`、更新入参回传 `expectedVersion`。**令牌绝不用 `updatedAt`**——它是 `YYYY-MM-DD HH:mm:ss` 的秒级展示串，同秒两次编辑互相看不见（真库实测两次都"成功"，后写覆盖前写）。写路径一律 **CAS**：`update({ where: { id, version: expected }, data: { ..., version: { increment: 1 } } })`，谓词不命中 → P2025 → `guardDb` 翻成"单据已被他人修改，请刷新后重试"。**所有改状态的写路径都必须推进 version**（编辑、作废）——作废若只翻 status 不推进，编辑方的 CAS 就看不到作废，会把新内容写进已作废的单据。先读后比（含 `FOR UPDATE`）只作快路径文案，不得当作正确性保证（铁律 13）
- **档案域写语义（品牌/单位/分类，2026-10-29）**：「档案」是中文 ERP 术语（= 带 status/version/审计 的实体，品牌/单位/分类/客户/商品都属这一类）；英文标识符**不直译** archive（`archive` 留给将来的归档/软删），写骨架按命令形状命名为 `row-delete` / `batch-delete` / `batch-status`（`common/crud/`）。`version` 令牌给**有编辑弹窗/行内启停**的档案——品牌、单位；分类同样带 `version`（编辑与删除的「看到即删」令牌，删除必填），但其唯一性按同级兄弟判，与名称全局唯一不同构。新建一律**不收 status**（新建恒启用；契约拆 `XxxCreateSchema`，否则传了停用会被服务层静默丢弃）；编辑回传的 `version` 必填，CAS 不命中 → 先回查区分 `NOT_FOUND` 与 `XXX_VERSION_CONFLICT`。单删**不存在即 NOT_FOUND**（三个域同口径，没有例外）：并发已删也报 `NOT_FOUND`，不拿 `success` 假装自己删了。三域列表/下拉关键字一律过 `escapeLikePattern`（品牌走 `parseKeywordQuery` 纯 `brands.search_text`，单位 `name ILIKE`，分类按同级名；漏写则搜 `%` 命中全表——不是搜不到，UI 上看不出）。**与品牌对齐的第二批（2026-10-29，单位已落地）**：列表状态筛选 + 服务端分页（`PageQuerySchema`，行内不带聚合列——2026-11-05 起 `productCount` 与引用明细端点下线）、单条详情端点（`brand/detail`、`unit/detail`，按 id 实取单行供编辑回填/冲突恢复，行不存在报 `NOT_FOUND`）、批量启停/删除（启停的 `updated` 只计**真实变化行**，重复提交不漂 `version`；回报 `{ updated, skipped: [{ id, reason: 'already' | 'missing' }] }`——「本来就是目标状态」与「行已被删」不再混成一句「更新 0 个」，前端按原因分别提示；审计 `detail.ids` 也只用 `updateManyAndReturn` 回来的**变更行**——勾了 3 个只改 2 个时，未变的那个进日志会让事后追责/回放算错人，而直接把入参 `dto.ids` 记下去正是这个错；批量删除**部分成功**，被引用与不存在的行进 `skipped` 并只写一条批量日志——批量口径允许重放，单删仍是非幂等 `NOT_FOUND`；被引用行的 `reason` 是中性句 `已被商品引用`（2026-11-05 起不再带引用数，也不再指向任何计数抽屉）；**批删的「锁定即真相」（2026-11-04 与商品域对齐）**：事务内 `SELECT id, name FROM xxx WHERE id IN (…) ORDER BY id FOR UPDATE` 锁读，**只有锁住的行才进 `deleteMany`**；锁不到的行（并发双删时已由另一路删净）逐行补进 `skipped`（`不存在或已被删除`），因此 `deleted + skipped.length === attempted` 恒成立——`{deleted:0, skipped:[]}` 这个组合不可能出现，它正是「普通读 + `deleteMany`」那版在并发删光时给出的假回答（预检看得见、写入时已不存在，用户点一次什么都没发生）。锁读顺带把名字带回来：`candidates` 只记**本次真正删掉的行**（这个名字此刻只能从锁读里拿，行删掉后就再也查不到，坑 134），`deleted` 只认 `deleteMany` 的 **count**（Prisma 7 没有 `deleteManyAndReturn`，count 是唯一真值），审计 `detail` 固定为 `{ attempted, deleted, candidates, skipped }`，四个数能互相对账；批量入参 `ids` 是**集合**语义，`idListField` 末尾按集合去重，重复 id 会让 `skipped` 与审计把同一行说两遍，`max` 仍按去重前的长度判——它是单次请求的体量护栏，不是集合大小）。批量回报的**形状单源在 `common/crud/` 的 `row-delete` / `batch-delete` / `batch-status`**（品牌与单位共用，域相关的错误码/上限文案仍留各域，坑 94）。**删除被拒的两种话（2026-10-29）**：`version` 过期**优先于**「被引用」——两条都成立时说 `XXX_VERSION_CONFLICT`（用户该刷新看当下状态，而不是先去改一堆商品的档案），实现上复用删除前那次读取里已经带回来的 `version` 比对，零额外查询；被引用时文案是中性句「该X已被商品引用，无法删除」（不带引用数、也不指向计数抽屉；成功路径仍是「命中即停」的 `findFirst`）；FK 竞态（预检之后、删除瞬间挂上引用）此刻拿不到引用数，文案与批量删除的 `fk` 兜底同一句式「删除瞬间有商品挂上了该X，本次未删除，请刷新后重试」。**撞到停用档的两种话（2026-11-14 简化）**：引用路径（商品建档/导入）仍用 `disabledMessage` 短句「已停用，请先启用后再使用」；**新建/改名撞名**不再回查、不再判定是哪条停用档，直接把「若属已停用档则在管理页取消勾选『隐藏停用X』后启用，否则换名」写进静态 `unique.message`（错误码不变、不带 details）；客户域 2026-11-24 起再收一版——文案改「（含已停用客户）…到客户管理启用/核对同名客户」，不再提『隐藏停用』（客户管理默认显示停用档，引导取消隐藏是多余步骤，见「客户域撞名口径」条）。代价是提示变成通句、需用户自行去管理页核实，换来删掉 create/update 上的 `.catch(refineNameConflict)`、`refineArchiveNameConflict`、`disabledNameConflictMessage` 三处代码。客户域**随手建（`ensure`）撞到同名停用客户**仍保留 `details: { reason: 'archive_disabled_conflict', existing }`，判定内联在 `customer.service.ts` 的 `assertEnabled`（2026-11-25 起只剩这一个消费者，原公共件 `archive-name.ts`（曾属 master-data 子域）已删；引用路径走 `lockBrandRow` / `lockUnitRow`（2026-11-25 起在 `dictionaries/reference-lock.ts`，与 customer 域 `customer-lock.ts` 形态对称）的锁内断言，与它无关）。**下拉端点（options）的口径（2026-10-30）**：两域都**返回全量含停用**（item 带 `status`），停用项由前端灰显禁选、标「（已停用）」、排在末尾——不能只返回启用项，否则编辑「已挂停用品牌/单位」的历史商品时选项缺失、表单引用会被静默清空。`brandOptions` 另收 `keyword`，按 `brands.search_text`（名称 + 全拼 + 首字母）过滤（`e2e/brand-rules` b6 锁住，别当死参数删掉）；`unitOptions` 没有 keyword——单位只有中文名、量级十几条，NSelect 的 label 本地 filter 够用。前端所有下拉一律本地 filter（`client/src/utils/brand-option-filter.ts`），服务端 keyword 是保留能力，不代表调用方必须用。新增/改名输入框的 `maxlength` 必须取契约导出的 `UNIT_NAME_MAX`/`BRAND_NAME_MAX`（新增弹窗的 `maxlength`），别再写字面量——写死 50 而契约是 20 时，界面放行、提交才报错，用户白敲一遍。**仍明确不对齐**：remark、creatorId、search_text 内容面（列名 2026-11-26 已统一，内容仍异——品牌仅名称、客户含联系人/电话、单位无检索列）。**分类域对齐（2026-11-06）**：`category/update` 改差量——`name` 与 `parentId` 都可缺省，`parentId` 三态（`undefined`=不改 / `null`=移到一级 / 数字=换父，服务层禁 `?? null`），审计只记真变维度（`nameFrom/nameTo` 仅改名时出现，`parentMoved/parentIdFrom/parentIdTo` 仅移动时出现）；`category/create`、`category/update` 与其他档案同口径；结构写全在 `pg_advisory_xact_lock` 内，删除与更新同形态（锁内 `casExpect` 比对 version，`deleteMany` 的 WHERE 同带 `{ id, version }`）、冲突 details 与 `version_conflict_total{domain:'category'}` 与其他档案同口径。
- **名称归一唯一（2026-11-11，A 方案 name_norm 列）**：品牌/单位/客户名唯一**以 DB 为唯一事实来源**——每表加 `name_norm`（`@unique`，`*_name_norm_key`），写入时应用算 `normalizeForDup(name)`；口径与商品一致：`foldFullwidth(stripInvisible(s)).replace(/\s+/g,'').toLowerCase()`（**去全部内部空白**，`正 泰`≡`正泰`）。`name` 仅展示保留单个内部空格，去重只看 `name_norm`。客户随手建走 `customer.service.ts findCustomerByName`（`WHERE name_norm = normalizeForDup(name)`，无 JS 兜底）；品牌/单位没有「按名查行」路径——重名只由 `*_name_norm_key` 唯一索引裁决，撞键经 `guardDb` 的静态 `unique` 映射翻成 `DICTIONARY_BRAND_EXISTS` / `DICTIONARY_UNIT_EXISTS`。迁移两阶段：M1 加可空列 → `backfill-name-norm.ts`（冲突探测，遇重名 exit1 打印 id/name 不写）→ M2 `SET NOT NULL` + 唯一索引 + 删冗余 `*_name_lower_key`。`probe:name-norm` 校验每行 `name_norm===normalizeForDup(name)` 且三索引在位。旁路 `prisma.create`（探针/seed）也须补 `nameNorm`。
- **商品删除语义（2026-11-04 审查收口）**：单删/批量删与档案域同构——`deleted` 只认 `deleteMany.count`、`skipped` 逐行给原因；`ids` 走 `idListField`（集合去重）。**引用/流水预检走聚合查询**（流水 `inventoryRecord.groupBy`、单据引用 `findReferencedProductIds` 一条 UNION 两表（销售/退货明细）；`findMany({distinct})` 是「全量取回 + 内存去重」，坑 172）：顺手拿到计数写进拒绝文案（`已被 4 条单据明细引用`）。单删的复核必须在 products/inventory 行锁之后执行（锁内 `assertProductNotInUse`），锁前预检不能再作为最终判定（坑 187）。**拒绝口径统一到 `server/src/modules/product/item/product-in-use.ts` 的 `classifyProductInUse(facts)`（2026-11-12 收口）**：按 `referenced → has_stock → has_records` 优先级给单一结论，单删、批删、换单位三处共用，不再各写一套；错误码三分——`PRODUCT.IN_USE`（被单据引用）/`PRODUCT.HAS_STOCK`（仍有库存）/新增 `PRODUCT.HAS_RECORDS`（零库存但有历史流水，可改停用），拒绝体 `bizDetails` 带 `{ qty, recordCount, refCount }` 供前端分场景引导；批删 `skipped` 增结构化 `reasonCode`（`missing | referenced | has_stock | has_records`，`reason` 仍保留人读句且与拦截文案同一事实短语：`productInUseFactText(reason, facts)` 单源出「已被 N 条单据明细引用（销售/退货）/仍有库存（qty）且有出入库流水/已有 N 条出入库流水」，单删/换单位拼场景尾巴，批删 skip 直接用不带出路句，2026-11-27 收口，换单位被引用句自此带「（销售/退货）」；`skipped` 全体按 id 升序——分类单遍直接遍历去重升序的 `targets`，MISSING 判定（`loadProductUsageFacts` 返回的 Map 无该键）并入同一循环，采集器只回事实不产 skipped，同日收口）。**可删集合完全不变**（仍是「无库存 ∧ 无流水 ∧ 无被引用」），只是把「一律报被引用」拆细。删除类事务一律走 `withWriteTx`，且 `guardDb` 包**整段事务**（只包内层语句时，事务级 P2028/P2034 直落全局兜底「操作繁忙」）。**三条入口（单删/批删/换单位）共用同一事实采集与判定**（`product-in-use.ts` 的 `loadProductUsageFacts` + `assertProductNotInUse(facts, action)` 纯判定壳，2026-12-04 收口，旧「采集散在三处 + helper 内嵌查询」退役）：去重升序 → `SELECT … FOR UPDATE` 锁读商品（带审计列+version，不是普通 `findMany`，且**先于库存锁**）→ `inventories` 行 `FOR UPDATE` 锁库存（无活行即跳过）→ 流水 `groupBy` → 引用 UNION，一次采齐 `{ row, stockQty, recordCount, refCount }`（锁不到的行不入 Map）；服务层只剩「采集 → 判定 → 清零库存 → `deleteMany` → 审计」编排，删除域直导 `inventory-stock.ts` 的写入口 `purgeZeroStockRows`（`lockExistingStockRows`/`findLockedStockQty` 随构退役）。锁不到的行即「已被另一路删掉」，逐行补进 `skipped`（`不存在或已被删除`），从而 `deleted + skipped = attempted`（`attempted` = 入参条数）。普通读看得见对方未提交的活行，等锁后 `deleteMany` 返回 0 而差集为空，就会给出 `{deleted:0, skipped:[]}`——与「少掉一行」是同一个洞的两面。**锁序全仓一个口径：products → inventories**（2026-11-11 由 `probe:deadlock` 修正：先锁商品行、再锁库存；旧口径 inventories→products + `FOR NO KEY UPDATE` 仍会与开单成环）；删除类商品行用 `FOR UPDATE`——先把并发开单挡在商品行处排队，再取库存锁，不成环（坑 173）。**编辑类路径（销售/退货 update）同一口径 P→I**：原先是先 `changeStock` 冲正旧明细（取库存 I 锁）再 `items.create`（才取商品 FK 锁）= I→P，与删除/建单反向；现改为在冲正之前对「旧明细 ∪ 新明细」的商品 id 去重升序 `SELECT id FROM products WHERE id IN (…) ORDER BY id FOR NO KEY UPDATE` 预锁（`modules/product/item/product-lock.ts` 的 `lockProductsForEdit`，NO KEY UPDATE 与建单 FK 的 KEY SHARE 兼容），使编辑也成 P→I；`withWriteTx` 内联的并发重试只作 40P01/40001 安全网（坑 177）。锁读顺带把快照列取回来，`detail` 形状为 `{ attempted, deleted, candidates, skipped }`，`candidates` = **本次真正删掉的行**（不是「尝试删的行」），每项是 `{ id, snapshot: productAuditSnapshot(row) }` 全业务字段审计基线，与单删 snapshot 同形（2026-11-27 由 7 字段紧凑快照扩成——硬删后别名/分类/品牌/上下限/状态/备注同样永久无痕，7 字段答得出「删了哪个、什么价」答不出「档案当时长什么样」；200 行最坏约 100KB，体量由列表侧 `LOG_DETAIL_PREVIEW_MAX` 裁剪兜住）。**审计与删除同一个事务**：`opLog.log(entry, { tx })` 走调用方事务且**不吞错**——日志写不进去就整笔回滚，不再出现「已删除、零留痕」（提交后才写日志，进程此刻被 kill 就一直查不到是谁删的）。单删的 `before` 快照因此取自事务内锁读的那一行（事务外读会被并发改名/改价污染），批删的 `candidates` 同源于锁读。**成本价进审计快照**：`productAuditSnapshot` 统一包含 `purchasePrice`（建档/编辑/删除同一形状），删除直接复用，不再有「成本只进删除快照」的例外；价格历史仍是价格的变更历史，二者不互替（坑 189）。**详情体量在列表侧裁剪，而不是拿入参上限兜**：200 行×长中文名/规格最坏约 100KB，而日志列表若逐行 `JSON.stringify(detail, null, 2)` 塞进响应，一次批量删除就能把列表拖垮 → 列表只回 `LOG_DETAIL_PREVIEW_MAX = 4000` 字符预览（尾部注明「完整内容存于该条日志的 detail」），全量仍留在 `operation_logs.detail`；`PRODUCT_BATCH_IDS_MAX = 200` 继续作为单请求体量护栏；**单删带 `version` 令牌、批删不带**：单删的 CAS 就在锁读行上判定（`assertCasVersion(facts.row, PRODUCT_CAS, dto.version)`，锁读 0 行单点抛 NOT_FOUND、陈旧即 `PRODUCT_VERSION_CONFLICT`；2026-12-04 起不再有锁读前 `findUnique` 快败预读——它让 NOT_FOUND 与版本冲突各有两条触发路径，换来的只是省一次毫秒级行锁等待，正确性与最终文案不变），批删 200 行逐个 CAS 只会把整批成功率压到最低——批删的真相由事务内锁读快照 + 同事务审计承担，锁读拿到的就是删掉的那一行，不存在「删了别人改过的那条」。
- **Prisma 约定**：schema 为表结构唯一事实源（与第 5 节一致）；开发用 `prisma migrate dev`，部署用 `prisma migrate deploy`——**已应用的迁移文件不再改动**（内容与线上 checksum 绑定，修正一律走新迁移），其注释里可能带当时生效的规则编号（如 `(F2)` = 现 D2 删除保护、`(D1)` = 现 C1 开单即出库），按当前第 6 节语义读；**外键一律 RESTRICT 不级联删除**（删除保护由应用层按规则 D2 校验）；复杂业务操作（出入库、冲正、退换货）必须包在 `$transaction` 中


---

## D. 金额设计（原 money.md）


> 金额口径的**实现层**在 `@butler/money-kernel`（纯函数内核：值函数层 values / 公式层 formula / 常量层 constants；wire 金额 schema 在 api-contracts `core/money-field.ts`，边界常量一跳再导出内核）。金额/数量/率前后端**全链路字符串**（canonical 两位文本），number 不进金额域。
> 范围：金额与价税口径。成本/毛利/均价未采用（进货价纯人工参考价，见 `backend.md`）。
> 目标：钱的正确性不依赖「写代码时小心」，靠**结构保证 + 主动校验**。

### 五条底线

1. **十进制运算，全程无浮点；wire 恒为字符串**——钱的算术只发生在 `@butler/money-kernel`（隔离的 decimal.js 实例 `MoneyDecimal`，precision 50 + half-up）。API 传输层金额/数量/费率**一律 canonical 十进制文本**（两位小数固定 `"12.30"`）。JS number 只允许出现在前端展示终点（图表可在组件内自行转换）。
2. **计算收口**——所有十进制算术收口在 money-kernel 的值文本函数与公式（string 进 canonical 两位文本出，Decimal 只在内核函数体内与 wire 边界适配点存活），业务代码禁止散写 `qty * price` 或任何 decimal.js 实例方法（`plus`/`minus`/`negated`/`isZero`/`isNegative`/`lt`/`gt` 全禁；`decimal.js` 值导入与 `plus`/`minus`/`times`/`div`/`toDecimalPlaces` 等 Decimal 专有方法由 `check-decimal-imports` 在 lint 拦，`isZero`/`lt` 这类通用名靠评审），server 直引内核：文本化 `exactMoney`/`exactQuantity`/`exactRate`，算术 `sumMoney`/`sumQuantity`/`subMoney`/`negateQuantity`，比较谓词族 `cmpDecimal`/`equalsDecimal`/`isNegDecimal`/`isZeroDecimal`，公式，无门面。业务侧传入 canonical 文本/Decimal，**禁止** `Number(decimal)` 后再算术。前端算术收口 `client/src/utils/money.ts`（同口径），页面禁止散写 `Math.round(v * 100) / 100`。
3. **舍入策略显式且唯一**——四舍五入（half-up）；行金额 = 数量 × 单价后**立即 round2**，单据总额 = 各行金额相加；同一链路绝不混用「先舍入再求和」与「先求和再舍入」。
4. **计算结果不落库**——金额合计/税额由服务层算，前端不传不存计算结果（不落库、不缓存派生值）。
5. **每笔钱可对账**——恒等式随时可验，不一致即 bug 停手排查（见「对账防线」）。

### wire 格式（string 模式）

- **canonical 形态**：金额/数量 = `^-?\d+\.\d{2}$` 固定两位，拒绝 `"12"`/`"-0.00"`/科学计数。金额字段恒非负；可为负的计量值（库存/流水）用 `quantityInputSchema`/`quantityDtoSchema`（允许负数、拒绝 `-0.00`）；**数量量纲但语义非负**（商品库存下限/上限、期初库存）用 `nonNegativeQuantityInputSchema(label)`（数量家族 + 拒负号文本，文案由 label 派生），响应侧仍是 `quantityDtoSchema`——`products.min_stock/max_stock` 在商品域与库存域必须同一家族，库存阈值不是金额（坑 212）。
- **输入输出均 strict string**：输入工厂 `moneyInputSchema`/`quantityInputSchema` 收 `label` 参数（默认 `'金额'`/`'数量'`），`discountRateInputSchema`/`taxRateInputSchema` 与四个响应 DTO 工厂均无参数；输入只接受字符串文本（最多两位小数），**number 一律拒绝不归一**，响应只接受 canonical 文本**绝不归一**——两侧任何一处漏改在 dev 运行时校验立即暴露。**文案由 label 派生（money-field.ts 单源，不立文案字典）**：类型门 `` `${label}必须为字符串文本（禁止 number）` ``、负号门 `` `${label}不能为负` ``、超位/量级门 `` `${label}必须是 ≤2 位小数且在范围内的十进制文本` ``、Dto 门 `` `${label}文本必须是规范的两位小数` `` + 域后缀（率 `（0–100）`、金额 `（如 "12.30"）`）；调用点一律传字段名词（如 `'售价'`/`'整单优惠'`），禁传完整句子——文案演化只改 money-field.ts 一处，模板钉在 `src/tests/money-field.test.ts`。
- **形态与值域单源**：schema 的 refine 直接调用内核值文本函数（`exactMoney`/`exactQuantity` 拒超位宽与超量级，`exactRate` 拒 0–100 之外），没有第二套字符串谓词；失败文案由契约层给出。
- **折扣率/税率**：wire 与页面状态均为百分比十进制文本（税率 0–100、折扣率 0–100，两位小数），**全链路不转 number**——DB 列 `Decimal(5,2)` 两侧直接文本/Decimal 精确存取；内核公式率入参恒 string（`discountPrice`/`taxOf`/`reconcileDiscountRate`），边界常量 = 内核 constants `DISCOUNT_RATE_MIN/MAX_TEXT`/`RATE_MIN/MAX_TEXT`（api-contracts core/money-field 一跳再导出，单源）。默认值 `TAX_RATE_DEFAULT_TEXT='0.00'`/`DISCOUNT_RATE_DEFAULT_TEXT='100.00'` 在 api-contracts `sales/sales-common.ts`。
- **序列化唯一出口**：内核值文本函数（`exactMoney`/`exactQuantity`/`exactRate`，canonical 两位、-0 归一）；响应组装禁止散写 `Number(x)`/`toFixed(x)`——改共用 DTO 字段后必须 grep 该 DTO 全部引用端点逐一核对（坑 ⑩）。

### 金额内核（@butler/money-kernel）防御契约

- **MoneyError 领域错误**：非法输入 fail-fast 抛 `MoneyError`，绝不产出 NaN/Infinity/超位宽值；**全局异常过滤器经 `mapMoneyError` 统一承接**——输入类码（非法数值/超位数/率越界/负值）→ HTTP 200 + `ERR.MONEY.INVALID`/`ERR.MONEY.OUT_OF_RANGE`，业务规则违规（`RULE_VIOLATION`，如折后价高于折前价）→ HTTP 200 + `ERR.VALIDATION.FAILED`，不变量破坏/未知码 → `ERR.SYSTEM.ERROR` + 500 通用文案且不透传 context（INTERNAL 判定 = 映射表出口描述的 internal 标志单源：user 出口类型面排除 SYSTEM 码、未知码兜底同走 internal 出口，坑 239），服务层无需散写 try/catch；`isMoneyError` 按全局品牌标记（`Symbol.for`）识别，同进程混载 ESM/CJS 两份构建产物也互认（`instanceof` 做不到，契约包测试有跨产物对拍用例）；率的位数与 0–100 值域只有 `exactRate` 一处实现（公式层经它归一，label 只决定报错文案）。
- **Decimal.clone 隔离配置**：`Decimal.clone({ precision: 50, rounding: HALF_UP })`（`decimal.ts` 的 `MoneyDecimal`），不用全局 `Decimal.set`（会污染进程内其他 decimal.js 使用方）；precision 50 保证中间乘除不被静默舍入。
- **外部 Decimal 实例必须归一（2026-10-22 审计）**：`dec()` 对 `Decimal.isDecimal(v)` 的入参**不能原样放行**——decimal.js 的 `times/div` 结果精度取接收者实例的构造器配置，而 Prisma 的 Decimal 是默认 precision 20 的另一个 clone。原样放行时 `mul(Prisma('9999999999.99'), '9999999999.99')` 得 `99999999999800000000`（丢 .0001），string 入参才是 `...0000.0001`。现在 `dec()` 用 `constructor === MoneyDecimal` 判定并 `new MoneyDecimal(v.toString())` 归一（**注意各 clone 共享 prototype，`instanceof` 恒真，无法区分**）；客户端 `utils/money.ts` 直接复用内核 `dec`，不再手抄。
- **前端适配层不是第二份公式**：`client/src/utils/money.ts` 的 `lineAmountText`/`taxText`/`discountPriceText`/`invoiceReference` 直接调用内核同名公式（`lineAmount`/`taxOf`/`discountPrice`/`invoiceReference`），只保留宽容入参（非法/空归 0）；展示取文本（`tryMoneyText`，`format.ts` 的 `money()` 与 `capital.ts` 的 `toCapitalAmount` 消费）与率的录入归一（`normalizeRateInput`/`clampRateText`）也只在该层；`MoneyDecimal`/`dec` 与 Decimal 算术在前端仅 `utils/money.ts`、`utils/money-input.ts` 可直用，页面一律走函数面；`money-equiv.test.ts` 仍用固定种子随机对拍，红了说明适配层与内核分叉。
- **页面禁止浮点金额算术（2026-10-22）**：金额/数量的一切乘除取整必须走 `utils/money`（`moneyText`/`lineAmountText`/`sumText`/`subText`，内核 half-up），**禁 `Number(x).toFixed(2)` 与 `Math.round(n*100)/100`**。`pnpm lint` 的 check-design-tokens 已加规则十一自动拦（豁免 `utils/money.ts` 与演示页；`format.ts`/`capital.ts` 已改走适配层，不再豁免）。起因：进货开单预览写浮点乘，`0.15 × 0.10` 预览 `0.01` 而服务端 `lineAmount` 落库 `0.02`——**落库一直对，但用户看到的预览与单据不一致**。
- **-0 归一**：所有输出出口统一归一，杜绝 `"-0"` 落库/外显。
- **值域护栏**：上界 = 登记册 `MONEY_MAX_TEXT`/`QUANTITY_MAX_TEXT`（decimal(12,2) → 9999999999.99）；`exactMoney` 严格校验（拒超 2 位/超量级，不静默舍入）、`roundMoney` half-up 量化，超限抛 `OUT_OF_RANGE`；canonical 文本永不输出指数形式。**率（÷100 后的比率）不设常量不设守卫**——百分数 ≤2 位则比率 ≤4 位是数学必然，死守卫防不了任何真实输入。
- **number 全域禁入**：`DecInput = string | Decimal`，率入参恒 string；`dec()` 用 `Decimal.isDecimal` 识别 Prisma 实例并按 constructor 归一，收到 number 一律 `INVALID_DECIMAL`。页面行状态的率也是 canonical 文本（`normRate`/`normTax` 于 trade-line 单源钳制）。
- **落库/外发点优先用严格函数**：`exactMoney` 拒绝超过 2 位小数的入参，不静默量化；`roundMoney` 只承接公式结果与派生差额的 half-up 量化（`subMoney`、行金额、行税额的出口），**输入侧一律 `exact*`**（整单优惠等单据级入参同样严格，不容错归一）——避免「内存值已取整、DB 列又静默四舍五入」的双口径。
- **比较/谓词族四件套全在 values.ts（2026-12-03 聚拢）**：序比较 `cmpDecimal`（原 `cmpMoney`，域中立故去 Money 前缀）、等值 `equalsDecimal`（原在 decimal.ts，与 cmpMoney 同构双胞胎，纯诞生时序分居，迁来聚族）、判负 `isNegDecimal`、判零 `isZeroDecimal`——均 `DecInput` 进布尔/序出、无域校验、数值比较与 scale 无关（`'3'`=`'3.00'`），金额/数量共用无域差异（域差异只在写入侧 `exactMoney`/`exactQuantity` 校验口径）；均拒 number 拒 null，**null 预检属业务层薄壳职责**（DB 列可空是 schema 事实非数值语义），变更检测（changed 数组）一律走等值原语而非文本 `===`（字典序会错）。
- **内核两层判据**：凡 `DecInput` 进、布尔/序/canonical 文本出的（文本化/算术/谓词）在 `values.ts`；`decimal.ts` 冻结为实例机制层（`MoneyDecimal`/`dec`/`normZero`/`DecInput`/`isDecimalText`/`describe`），只维护不扩编——业务问「怎么比较/怎么归一成域文本」进 values.ts，内核问「入参是不是安全实例」归 decimal.ts。

### 折扣率与行金额

- **折扣率为百分比语义**：`80 = 8 折`、`100 = 无折扣`、`0 = 全免/赠品`，合法范围 0–100；内核 `discountPrice(unitPrice, discountRate)`、`discountRateOf(unitPrice, discountedPrice)`、`reconcileDiscountRate(pre, final, clientRate)` 前后端共源（预览 = 落库）。行级价格以 `finalUnitPrice` 为唯一结算事实源，约束 `0 ≤ final ≤ pre`，正算等式成立保留客户端折扣率，直改折后价由服务端按共源反算收敛存档。折扣率是**有损派生值**（单价不足 100 元可精确往返，100 元起多数折前/折后组合无法经两位折扣率还原，见内核 README），只作存档与展示，任何场景都不得用存档折扣率重算成交价。
- **唯一取整点在折扣价**：`折扣价 = round2(单价 × 折扣率 / 100)`（`discountPrice`）；**行金额 = round2(折扣价 × 数量)**（`lineAmount`，数量支持两位小数如 0.5kg）。

### 价税计算链（价外税口径，应收 = 价税合计）

- **行链（前后端同源，金额内核 @butler/money-kernel）**：不含税单价 → 折扣价 → 行不含税金额 A（lineAmount）→ **行税额 T = round2(A × 税率/100)（taxOf，计入应收）** → 行价税合计 G = A + T（两位精确加法）。系统不判断税率合法性（0–100 自由输入，默认 0 = 不加收），填几客户多付几。
- **头链**：折前价税合计 = ΣG；**应收 = totalAmount = ΣG − 整单优惠**（内核 `splitOrderDiscount`，服务端直调、不另写一份；优惠超折前钳到折前，入参须 canonical 且非负）；`tax_total` = ΣT 表头快照。退回/换出/差价同为价税合计口径。
- **开票参考（纯展示派生不落库）**：金额内核 `invoiceReference(items, discount)`——无优惠 = 不含税/税额/价税直接取行快照；有优惠 = 优惠按行价税占比 allocate 分摊到行、行内 `inclusiveSplit` 倒挤（不含税 = round2(净价税 ÷ (1+税率))、税额 = 净价税 − 不含税），恒等 **net + tax ≡ 价税合计 ≡ 应收** 一分不差。开单页预览与 detail 服务端同一函数，预览 = 展示。
- **报表口径（已随 report 模块下线，2026-11-08）**：库存变动汇总/销售报表两页及 report 模块已整体删除；保留的恒等式 **net + tax ≡ 价税合计 ≡ 应收** 仍由开票参考 `invoiceReference` 保证（见上）。原报表特有的维度汇总规则（LEFT JOIN 自定义行、COUNT DISTINCT 单数、数值排序）随模块一并移除。

- **坑 ㊻**：订单级金额（total/tax_total）与明细 join 聚合时会按行数**扇出重复计数**——净额聚合必须用标量子查询与明细聚合分开。

### 分摊算法（最大余数法）

优惠分摊（开票参考按行价税占比摊）等场景统一走内核 `allocate`：按比例取理论值（高位小数）→ 全部向下取到分 → 尾差按小数部分降序逐份 +1 分。**保证 Σ分摊 ≡ 被分摊总额，一分不差**；仅接受非负总额与权重，负数场景显式报错。典型守恒用例：100 元分 3 份 = 33.34/33.33/33.33。

**内部实现 = BigInt 分币精确分**：权重即金额值（恒两位小数），×100 升为 BigInt 整数分（超两位小数直接 `INVALID_WEIGHT`），理论份额 `W_i×T/S` 的整除商与余数直接给出 floor 与「小数部分」，零 number、零 precision 近似；权重和须为正，余数恒在 `[0, n)` 并有断言兜底。

### 事务与并发

- 钱+库存写操作单事务（B1/B6），事务内顺序固定：锁库存行 → 改库存 → 写流水 → 写/改单据。
- 编辑已生效单据先过乐观锁（B3），「单据已被他人修改」优先于一切金额计算。
- **客户外键一律 RESTRICT（2026-10-22 审计）**：`sales_orders.customer_id` / `sale_return_orders.customer_id` 原为 `ON DELETE SET NULL`——删除客户会把赊账单据变成「散客 + 赊账」，应收从所有客户余额聚合里**静默消失**（只有对账⑥能事后发现）。删除入口另有应用层引用预检（`findInUseReasons` 一条 UNION 查销售/退货两单头）；客户的正确退出方式是**停用**。
- **退货单独立于原销售单（2026-11-13 起）**：`sale_return_orders.sales_order_id` 仅 nullable 软引用（带数/追溯），create/update/cancel 不读原单状态、不继承客户与结算；客户取本单 DTO，散客恒 cash；原单作废仍可退货，超退只由前端提示不阻断；退款金额与库存冲正只按本单明细。

### 对账防线（主动校验）

对账能力**两件套**：`server/scripts/money-reconcile.sql`（八式明细，psql 直跑看差异行）+ `server/scripts/money-reconcile.ts`（同八式只取 count，`pnpm reconcile`，有差异即非 0 退出码，已接入 `pnpm gate:full`）。现存八式：

1. 库存 = Σ该商品全部流水（A1）
2. 销售价税恒等：`tax_total = Σ明细 tax_amount` 且 `total_amount + discount_amount = Σ明细(line_amount + tax_amount)`——任一状态单据都必须满足
3. 退货退款恒等：`return_amount = Σ明细(line_amount + tax_amount)`
4. 流水结存链：每条 `inventory_records.after_qty` = 该商品按 id 升序的 change_qty 累计（① 只守端点）
5. 散客恒现结：`customer_id` 为空则 `settlement = cash`
6. **行级公式**（2026-10-22 补）：`line_amount = round2(qty×final_unit_price)`、`tax_amount = round2(line_amount×tax_rate/100)`（销售/退货明细；Postgres ROUND 与 HALF_UP 同口径）
7. **退货单完整性**（2026-11-13 起）：退货单必须至少一行明细；原销售单仅为 nullable 软引用，不参与客户/结算一致性校验
8. **表头符号**（2026-10-22 补）：应收/税额/优惠/退款均非负

任一不满足返回差异清单。

> **调度已落地（2026-10-22）**：`scripts/money-reconcile.sh`（Linux cron）/ `.ps1`（Windows 计划任务），每日 02:30，与备份同形态（宿主机 cron + `docker compose exec postgres psql`，不依赖 app 容器存活）。判定不靠 psql 退出码——SQL 文件末尾生成一个 DO 块逐式数差异行，非 0 即 `RAISE EXCEPTION`。恒等式只在 `server/scripts/money-reconcile.ts` 的 CHECKS 定义，`.sql` 是 `pnpm reconcile:emit` 的生成物，`pnpm reconcile:check` 防止两边漂移（漂移的后果是"永远绿"，比没有对账更危险）。

### 数据库层兜底（2026-10-22 审计补）

应用层护栏之外，DB 现在也挡（迁移 `20261022160000_money_check_constraints`）：

- 金额/税额/优惠/退款/进货金额 `>= 0`；单据明细数量 `> 0`；税率与折扣率在 0–100。
- **`inventories.qty` / `inventory_records.change_qty` 刻意不加非负约束**——负库存是合法台账状态（C2：实物已出、账未入）。


### 契约与前端边界

- 金额/数量校验统一走 api-contracts `core/money-field.ts`：输入 `moneyInputSchema`/`quantityInputSchema`/`nonNegativeQuantityInputSchema`/`discountRateInputSchema`/`taxRateInputSchema`，响应 DTO `moneyDtoSchema`/`quantityDtoSchema`/`discountRateDtoSchema`/`taxRateDtoSchema`；各模块禁止散写 `z.number()` 金额字段或 `multipleOf(0.01)`。
- **形态/值域规则单一事实源**：schema refine 直接调用内核值文本函数（`exactMoney`/`exactQuantity`/`exactRate`），不做第二套正则/位数判断；折扣率与税率的边界常量 = 内核登记册 `DISCOUNT_RATE_MIN/MAX_TEXT`、`RATE_MIN/MAX_TEXT`（core/money-field 一跳再导出内核 constants，单源）。
- **公共校验面用扁平具名导出**（与 `ERR`/`xxxContracts` 的对象聚合分工：领域契约用对象、公共校验物用具名导出）——不引入命名空间双轨（同一事物两种写法即歧义）。契约消费面显著扩大（多端/多人）时再评估。
- 前端金额预览统一走 `client/src/utils/money.ts`（`moneyText`/`tryMoneyText`/`lineAmountText`/`sumText`/`subText`/`taxText`/`discountPriceText`/`discountRateOf`/`splitOrderDiscountText`/`invoiceReference`/`cmpMoney`/`normalizeRateInput`/`clampRateText`，公式直调内核、只包一层宽容入参），保证「预览 = 落库」；金额/数量输入一律 `MoneyInput` 或 ProTable entry 形态的 decimal 列（字符串受控、出参恒为 string——`n-input-number` 的 number 值违反 strict string 契约禁用，min/max 用字符串字面量）；金额比较只用 `cmpMoney`，禁止文本直接 `<` 比较（字典序会错）或 `Number()` 后算术。计算结果不提交，落库仍以服务端为准。
- 大写金额转换（送货单打印）收口 `client/src/utils/capital.ts`，输入 canonical 文本、按字符串位取角分，与展示共用同一舍入口径。
- **时间窗口参数形态配列类型**：`@db.Date` 列传 `'YYYY-MM-DD'` 字符串并显式 `::date` 收口；时刻列（timestamptz）raw SQL 传 beijingDayStart 折算的 ISO 带 Z 串 + `::timestamptz` 收口，**禁 `::timestamp`**（裸文本按会话时区解释，坑 ⑪/73）。两类都禁止把 JS Date 直接交给 raw SQL——东八区零点的 Date 经驱动序列化后日期退回一天，「今日」会静默变成「昨日」（坑 ⑪）。
- **raw SQL 文本出口纪律（坑 ⑬）**：`::text` 输出直接喂 money 链路的，乘法聚合一律 `ROUND(..., 2)` 收口——Postgres numeric 乘法 scale 相加（12,2 × 12,4 = 6 位小数），裸文本会被 `dec()` 形态预检拒绝；Postgres `ROUND(numeric)` 半远离零与 HALF_UP 同口径。

### 改动纪律

- money-kernel 与 api-contracts `core/money-field.ts` 属「改必须带测试」核心服务：单测必含尾差用例（分摊除不尽、边界钳制）；改金额口径必须带测试。
- **派生值选舍入函数的两条判据**（2026-10-21 审计）：① 落库/外显的**金额**才用 `roundMoney`（含位宽护栏）；② **比率/百分数/偏差**类派生值用 Decimal 自身 `toDecimalPlaces(2)`，不套金额位宽。用错会把正常业务值误判成「金额超范围」而 500。
- **校验先于分支**：同一函数的多个分支读同一入参时，校验必须前置到分支之前——`invoiceReference` 在入口一次校验完金额与税率，无优惠/有优惠两条分支对非法入参同判（反例教训：分支内各自校验，必有一处漏）。
- **内核校验口径分三类**：①落库/外发的值函数（`exact*`）严格，非 canonical 一律抛错；②录入联动公式（`lineAmount`/`taxOf`/`discountPrice`/`discountRateOf`/`reconcileDiscountRate`）对位数容错——前端打字中间态依赖它，率越界与结构非法仍抛错；③单据级派生（`splitOrderDiscount`/`invoiceReference`）严格，入参必须 canonical 且非负。适配层负责宽容、内核负责严格：前端包装函数先量化归一再调内核。

---

## E. 文本清洗与搜索归一（原 text.md）


> 范围：人能填、能搜、能比的全部文字——名称、编码、规格、别名、备注、客户资料、单号快照、搜索关键词。
> 目标：**规则只有一页**。看任何代码之前先看这页；这页没写的规则，代码里也不许有。

### 一条原则

**除"宽度形态"这一类归一外，原始数据要么原样存，要么明确拒绝。**

| 数据 | 规则 | 例 |
|---|---|---|
| 原始数据 · 身份（编码等） | 空白形态统一 + **全角段转半角** → 白名单拒（禁空白 / 越界字符 / 纯符号） | `Ａ－１` → `A-1` 收；`ＡＢＣ` → `ABC` 收；`Ａ B` 与 `!!!` 拒 |
| 原始数据 · 名称（品牌/单位/分类/商品/客户…） | L0 转半角后**原样存** | `ＴＣＬ` → 落库 `TCL`；`可乐（大瓶）` 原样（全角标点不动） |
| 原始数据 · 自由文本（备注/客户资料/规格） | L0 转半角后**原样存** | 备注里的 `１２Ｖ` → `12V`，其余全角标点照存 |
| 派生数据（`search_text`、判重键） | 随便洗 | `ＴＣＬ` 进索引时换成 `tcl`；判重时 `ＴＣＬ` 与 `TCL` 算同一个名字 |

白名单天然闭合：没枚举到的一律拒，不需要预想零宽、组合字符、同形希腊字母；自由文本不洗，也就不存在"漏掉某种形态"。规则总量因此是**减少**的方向。

**宽度形态的归一分两档**（2026-11-01）：
- **所有字段**在 L0 把全角字母数字转半角（`ＴＣＬ`→`TCL`、`１２Ｖ`→`12V`）——它们是打字机/终端等宽对齐与老输入法的遗留，今天只来自误触 `Shift+空格` 或从 Word/PDF/旧 ERP 黏贴；不转的话 `ＴＣＬ` 与 `TCL` 会各存一条、`lower(name)` 唯一索引覆盖不到宽度变体。
- **编码**在这一步之外再把整段 `U+FF01–FF5E` 折半角（`Ａ－１`→`A-1`、`（`→`(`）——编码的规范形式是 ASCII，只转字母数字会留下"字母转了、标点没转"的分裂（同一意图两种下场）。名称等自由文本**不折标点**，全角标点是中文书写习惯。

**其余自动处理只有三类（不改变可见内容，且拒绝无法操作）**：首尾空白 `trim`、剥零宽/控制符、连续空白压成单个半角空格；多行文本另把 CRLF/CR 统一成 LF。除此之外**一律不静默改写**——全角标点（名称里）、全角空格、希腊字母、兼容字符（`①`、`㎏`）都不动。

术语统一（**不说"折叠"**，三个动作分开叫）：

| 说法 | 动作 | 例 |
|---|---|---|
| 空白压缩 | 连续空白压成 1 个半角空格 | `正　　泰` → `正 泰` |
| 全角换半角 | 逐字符换成半角同形 | 字母数字在 L0 就换（`ＴＣＬ` → `TCL`）；标点在编码与派生数据上换，名称里不换 |
| 符号换空格 | 符号替换成空格来切词 | `A/B-1001` → `A B 1001`（只在搜索侧） |

### 一、归一件与两道门（改之前先读）

| 件 | 层 | 位置 | 做什么 | 谁用 |
|---|---|---|---|---|
| `cleanPipeline`（私有） | L0/L1 基座 | `packages/api-contracts/src/core/text-clean.ts` | NFC → 断行归一（CR/CRLF→LF 或空格）→ 剥不可见（登记表派生全剥/保 LF 双正则）→ 折全角字母数字 | `toSingleLine`/`toMultiLine`/`textPrelude` 三出口共用；L0 概念（NFC + 剥不可见 + 折全角字母数字 + trim）由它承载 |
| `toSingleLine` | L1 | 同上 | NFC → 换行/制表变空格 → 剥不可见 → **全角字母数字转半角** → 空白压成 1 个 → `trim` | 单行字段（含名称入库）、查询关键词 |
| `toMultiLine` | L1 | 同上 | NFC、CRLF/CR→LF、制表变空格、剥其余不可见、**全角字母数字转半角**、`trim`（**不压内部空白、不合并空行**） | 备注等 textarea |
| `hasSearchableChar` | L2 门 | 同上 | 是否含词内容字符（`\p{L}\p{N}`，2026-11-29 单源化：与搜索分词白名单共用同一类源，判定线从「枚举内四族」改为「是不是字母或数字」） | 商品编码的 `codeIssue`（名称已不用——见下条注）；charset 门先拦，宽出部分（希腊/西里尔/全角数字/①）在编码宇宙内不可达，换源对编码门零行为变化 |
| `isIdentifierCharset` | L2 门 | 同上 | 半角 ASCII 可打印（**不含空格**）+ 汉字（U+4E00–9FFF）的白名单判定 | 商品编码（表单与导入行内） |
| `stripInvisible` | L0 内核 | 同上 | 剥控制符与零宽族（保留 ZWJ/ZWNJ） | 只被 L0/L1 调用，**业务代码别直接用** |
| `textPrelude` | 归一前奏 | 同上 | NFC 合成 → 断行变空格 → 剥不可见 → 全角换半角（含标点与全角空格） | 判重/检索/编码身份三路共同底座：`normalizeForDup`、`forms.ts`（server `common/search`，检索 `toRawForm`/`toWordForm`/`toCompactForm`）、`normalizeCodeInput`（编码，product/code.ts）共用 |
| `toWordForm` | L3 | `server/src/common/search/forms.ts`（连同 `toRawForm`/`toCompactForm` 三档归一件同文件，共用 `textPrelude` 前奏，查询侧同目录 `keyword-query.ts` 经它们洗切） | `toRawForm`（前奏 + 空白压成单空格 + `trim` + 小写）+ **词内容白名单外替换成空格**（`\p{L}\p{N}`，单源 text-clean `NON_WORD_RUN_RE`——任何文字的字母与数字是词，其余整段成墙）+ `trim` | 查询分词（`splitKeywords`）、拼音展开清洗（`expandPinyinCompact` 经 `toCompactForm` 间接） |
| `expandPinyinCompact` / `buildFieldTokens` / `dedupeSubsumed` | L3 | `server/src/common/search/forms.ts` | 商品四形态机器：拼音档收口紧排（查询词永不含空格，紧排唯一可达），拼音输出 ü→v 收口（2026-12-09：键盘 v 惯例，lv/nv 必须可命中）/ 单字段 raw+compact+双紧排（展开串 <2 字符丢弃）/ 子串裁剪（被任一 token 包含即删，命中行为恒等） | 商品专用拼装 `product-search-text.ts`（客户/品牌/行项目不用） |
| `splitMixedWord` | L3 | `server/src/common/search/keyword-query.ts` | 2b 兜底切分：汉字/字母/数字三类边界切开混排连打词；单字母段与相邻数字粘住（`p1001` 不切）；汉字部件 <2 字符丢弃、切剩 <2 部件返回 null | 商品回退零命中后的第三段（`common/search/engine.ts` looseWords） |
| `normalizeForDup` | L3 | `packages/api-contracts/src/core/normalize-dup.ts`（经 `@butler/api-contracts` 统一导出） | `textPrelude`（断行变空格 + NFC + 剥不可见 + 全角换半角含标点）+ **删掉全部空白**（`WHITESPACE_RUN_RE`）+ 小写；**保符号**（与弃符号的 `toCompactForm` 区分） | 档案 `name_norm`（品牌/单位/客户/分类）与商品 `dup_key` **共用**（名+规格+品牌） |
| `foldFullwidth` | L3 工具 | `text-clean.ts` | 逐字符全角→半角（含标点，不做 NFKC 兼容替换） | 派生数据；`foldFullwidthAlnum`（L0）是它的"只字母数字"版 |

规矩：
- **宽度归一只发生在 L0，且只转字母数字**（2026-11-01 定稿，用户拍板"从源头掐烂"）：`Ａ-Ｚ`/`ａ-ｚ`/`０-９` 对任何字段都没有正面价值，`ＴＣＬ` 一进来就变 `TCL`，`name_norm`/`dup_key` 派生键因此覆盖全部宽度变体。全角标点、全角空格、希腊字母、兼容字符都不转。
- **判定一律在归一之后**：保留段与字符集白名单看到的都是转完的值——`Ｐ1001` → `P1001` → 撞保留段被拒（不会被静默建成"系统号"），`Ω`/`é`/`①`/`㎏` 仍被白名单拒。
- **这是唯一会改变用户可见字符的处理**：其余自动处理（trim、剥不可见、空白压缩、CRLF→LF）都不改可见内容。
- **不许在调用点复制规则**（历史上商品防重归一自己写了一遍全角换半角，改成调用公共函数才收口）。
- **不可见字符集单源登记表（2026-12-09）**：剥不可见的两个正则（全剥 / 保 LF）从同一份码点登记表程序化派生（`text-clean.ts`），禁手抄副本——此前多行版 `MULTILINE_KEEP_LF_RE` 是 `INVISIBLE_RE` 手抄减 `\n`，改一处忘一处即单行/多行清洗口径静默分叉；护栏是 `text-field.test.ts` 的登记表单源钉（登记表删一字符，单行/多行用例同场双红，变异已实证）。
- 新增归一件要先在本页加一行并给单测，别在调用点写 `.replace(...)`。
- **判重键已收敛为一条 `normalizeForDup`（2026-11-12 定稿，用户裁决"正 泰 与 正泰 本质一样"）**：档案名（品牌/单位/客户/分类）落 `name_norm` 列、商品落 `dup_key`，都由 `@butler/api-contracts`（`packages/api-contracts/src/core/normalize-dup.ts`）的 `normalizeForDup`（`textPrelude` + **删掉全部空白** + 小写，保符号）生成，同一条 `正 泰` 与 `正泰` 归一后都是 `正泰`（视为同一）。旧 `toCompareKey`（保留内部空格）**已弃用**，2026-12-09 随 text-field 拆分从代码删除（git 历史可考）；旧"两档刻意不同、不要合并"表述作废，`server/src/modules/product/item/__tests__/compare-key-contract.test.ts` 现锁的正是"两档共用 `normalizeForDup`、正 泰 = 正泰"。

### 二、字段归类（照这张表给新字段挑工厂）

| 类别 | 字段（现有） | 工厂 | 入库动作 | 空值 |
|---|---|---|---|---|
| 名称（唯一/按名匹配） | 品牌/单位/分类/商品/客户/用户的 `name` | `requiredTextField('X名称', max)` | L1 单行（L0 全角字母数字转半角 + 剥不可见 + 空白压缩 + `trim`）；**不再要求"至少一个可检索字符"**（2026-11-01 删除，见下方注） | 拒 |
> 名称为什么没有"至少一个可检索字符"这道门（2026-11-01 删除）：三形态索引的 `raw` **保留符号**，
> `★★★`、`🐛`、`！！！` 这类名字照样进 `search_text`、照样能被精确阶段搜到（实测命中），门守的
> "建档成功但永远搜不到"已不存在；剩下的"名字难看/难口头核对"是业务与界面的事，不该让建档失败。
> 同一判定还留在商品编码上（`codeIssue`）——编码是身份值，`!!!` 与 `???` 在单据上手抄会混。

| 标识（身份，唯一） | 商品 `code`；`username` | `codeText`（空白形态统一 + 全角段转半角 → 禁空白 → 字符集 → 至少一个字符；保留段门不在 `codeText`——create 走 `createCodeField` 的 refine，update「改成保留段」是 L2 状态规则归 `resolveProductCode`）/ `tightTextField` | 编码：`Ａ－１`→`A-1` 收，`A B`/`!!!`/`Ω1` 拒；用户名走 `tightTextField`（去全部空白） | 拒（编辑必填） |
| 可空短文本 | 规格、销售行快照名 | `nullableTextField(label, max)` | L1 单行（L0 全角转半角 + 换行/制表变空格，保留内部空格） | 空 → null |
| 可空"机器值" | 客户电话/税号/微信/银行账号/邮箱 | `nullableTightTextField(label, max)` | L1 单行后**去全部空白**（机器值不该内含空格） | 空 → null |
| 可空多行（控件能换行） | 商品 500、销售单 500、退货单 500、品牌 200、客户 200、用户 200 | `nullableTextAreaField(label, max)` | L1 多行（L0 全角转半角、CRLF→LF、制表变空格、剥不可见、`trim`，不压内部空白） | 空 → null |
| 可空单行备注（控件不换行） | 采购 500、收款 200、期初 200、报损报溢 200、销售行 200、退货行 200 | `nullableTextField(label, max)` | L1 单行（换行/制表变空格后压空白——多行粘贴会被压平） | 空 → null |
| 导入列 | 编码/别名/分类路径/品牌名/规格/单位名 | `importColumn(label, max)` | L1 单行（含 L0 转半角，与名称入库同一个函数）；**允许空串**（空=该列没提供）；**行内字段校验全部在服务层逐行执行**（2026-11-02）：端点 body 只守信封（对象数组 + ≤单次上限 300 行），`ProductImportRowDtoSchema` 由服务层逐行 `safeParse`——编码白名单/保留段也在其中，一行脏值只让那一行失败 | 允许空串 |
| 查询关键词 | 各列表 `keywords` | `searchKeyword(max?)` | L1 单行（L0 转半角 + 换行/制表变空格，**粘贴多列不粘词**） | 空 = 不过滤 |
| 金额 / 数量 | `salePrice`、`qty` 等 | `moneyInputSchema` / `quantityInputSchema` | 只认半角数字；全角数字直接拒（**不经 L0**，金额不是文本域） | 按字段定 |
| 枚举 / 状态 | `status`、`type` 等 | `z.enum` | 只认契约值 | 拒 |

补充几条：
- **输出 DTO 不洗**：`toXxxDto` 里的裸 `z.string()` 只描述形状；清洗发生在写入侧。
- **文本快照不建档**：销售/采购行的 `productName`/`supplierName` 是"当时看到的样子"，不归一、不参与匹配；但快照字段本身仍走 L1（脏值会原样印到单据）。
- **工厂 = 控件**：一个字段选单行还是多行工厂，判据只有一条——前端那个控件是不是 `type="textarea"`。想升级成多行必须契约与控件同一个 PR 改；只改一边等于多行清洗白做、或者用户永远打不出换行。
- **文本列宽度单源 = `TEXT_LIMITS`（2026-11-11）**：各文本字段字符上限只在 `packages/api-contracts/src/core/text-limits.ts` 定义，契约工厂（`requiredTextField`/`nullableTextField`/`importColumn` 的 max）与 DB 列宽都以它为准。`scripts/check-text-width.mjs`（已挂入 `pnpm lint`）解析 `TEXT_LIMITS` + `server/prisma/schema/*.prisma` 的 `@db.VarChar(n)`，断言 SOURCE（units/brands/products/categories.name 等）与 SNAPSHOT（`sales_order_items`/`sale_return_items` 的 `unit_name`/`brand_name`/`product_name`/`spec`/`product_code`）列宽 >= 对应上限，漂移即 exit1——防「单位名上限 50、明细快照列 20」这类写入即 22001→P2000→500 的静默漂移。改宽文本字段的顺序：先改 `TEXT_LIMITS` → 改契约 → 改 prisma 列 → 需放宽既有列则手写 `ALTER … SET DATA TYPE`。

### 三、分层管线（改清洗先看这张表）

| 层 | 范围 | 动作 | 例 |
|---|---|---|---|
| **L0 通用** | 所有文本，无一例外 | NFC 合成 + 剥不可见 + `trim` | `内容\u200B` → `内容`；`e` + U+0301 → `é` |
| **L1 形态** | 按字段能不能换行 | 单行（`toSingleLine`）：换行/制表→空格，连续空白压成 1 个<br>多行（`toMultiLine`）：保留 `\n`、CRLF→LF、制表→空格、**不压内部空白** | `公牛\n插座` → `公牛 插座`（不粘成一个词） |
| **L2 角色** | 按字段角色 | 身份：白名单拒 / 名称：只走 L1（不设检索门） / 自由文本：只判长度 / 关键词：L1 | 编码 `ＡＢＣ` **拒**；名称 `!!!` **照存** |
| **L3 派生** | 服务端生成，单向不回写 | `buildSearchText` 逐词 `normalize` + 拼音；判重键 `normalizeForDup` 折宽度；商品唯一性键 `products.dup_key` 由 `normalizeForDup` 生成后**落库**（唯一索引按它判重，SQL 里不许复刻这套归一） | `可乐` → `可乐 kele kl` |
| **L4 输出** | DTO | 裸 `z.string()`，不二次清洗 | 落库什么就吐什么 |

顺序不许换：NFC 最先（先合成再看码点）；L0 剥零宽在 L1 压空白之前（零宽若先变空格会把一个词拆成两个，坑 106）；长度在最后判（按最终值算）。

拼音只在**建索引侧**生成，查询侧不做反查；查询侧的唯一动作是"洗 + 切"。行项目快照与全站各域共用同一台四形态机器（`buildFieldTokens` + 子串裁剪），initials 省体积档已退役（2026-11-29）。

两条不变量（改清洗必须保持）：**幂等**（`f(f(x)) === f(x)`，洗两遍不许再变）；**可见性不变**（除 NFC 与空白数量，用户看到的字不许变）。

### 四、唯一分叉：编码是身份，搜索是词袋

| | 编码（身份） | 搜索词袋 |
|---|---|---|
| 字符 | **白名单**（半角 ASCII + 汉字），越界拒 | 白名单外**替换成空格**（`A/B` → `a`、`b` 两个词） |
| 符号 | **保留**（`A/B-1001` 原样落库） | **变空格** |
| 为什么 | 要印在单据上、要唯一、要精确 | 搜索是"按词命中"，符号不是词 |

**判据**：这个字符串是"某个东西的名字"还是"用来找东西的线索"？前者原样/拒绝，后者变词。

**搜索侧具体怎么做（2026-11-29：商品四形态 + 子串裁剪 + 查询三段；客户/品牌/行项目沿用三形态）**

商品（`products.search_text`，拼装件 `product-search-text.ts`，机器 `buildFieldTokens`/`dedupeSubsumed`）：
| 形态 | 例（`K-1型开关`） | 用途 |
|---|---|---|
| `raw` 保符号 | `k-1型开关` | 含符号的输入整段命中，不被拆成 `k` 和 `1` |
| `compact` 连写 | `k1型开关` | 搜 `k1` 也能找到 `K-1`（`【】`/`（）` 符号变体同此兜住） |
| 全拼紧排 | `k1xingkaiguan` | `kekoukele330ml` 式全拼连打 |
| 首字母紧排 | `k1xkg` | `kkkl330ml` 式首字母连打 |

拼装 = code/name/别名/spec 逐字段四形态 → 全局子串裁剪（被任一 token 包含即删，LIKE 子串匹配下命中行为恒等：别名 `可乐` ⊂ `可口可乐` 时整组消失）。**紧排-only（2026-11-29）**：查询词按空格切段、永不含空格，带空界的展开串结构性不可达——2026-11-28 的「展开串带紧排变体」双形态作废，只留紧排；分词词袋同理退役（query 词是 raw/compact token 的子串，无需独立词 token）。**compact 档同步词内容单源（2026-11-29 二次换源）**：`toCompactForm` 删除集从 `[a-z0-9汉字]` 换 `\p{L}\p{N}` 并自足折叠/小写——é/韩文/① 不再被删（非本族文字连打可命中），旧删除造成的假连写焊接（`한A글B`→`ab`）消失；**不做重音折叠**（`café` 的 compact 是 `café` 不是 `cafe`——那需要 NFD 剥音符，明确不做）。**全站同一台机器（2026-11-29）**：客户（name/contact/phone）、品牌（name）、行项目（快照 code/name/别名/spec/**brand_name**；**unit 出场**——属性非身份，单字词洪泛）都是同一套 `buildFieldTokens` + `dedupeSubsumed`，拼装件只差字段清单；旧 `buildSearchBag`/`buildSearchForms` 三形态机器与 `search-conditions.ts`（keywordTextConds/nameRankSql）已整体删除。

**全站 blob 的唯一检索消费契约是子串语义**（`LIKE %词%` / `contains` / `includes`）：禁止对 `search_text` 做等值、前缀或逐 token 解析——裁剪后它不是「全形态清单」，任何 token 级语义都会被裁剪改变行为；需要精确/前缀/打分语义时挂独立列（`code` 全等/前缀、`name_norm`/`spec_norm` 即既有模式）。全仓现状核查（2026-11-29）：排序里碰 blob 的仅 raw/compact 两档 `LIKE %..%`，品牌解析用 `contains`/`includes`，其余档位与词级信号全在行字段上，零违例；写侧「存量 == 重算」的一致性比较不受此限（它本来就要求逐字节确定）。

查询三段（**全站六处列表统一**：商品列表 / suggest / 库存列表 / 销售单 / 销售退货 / 客户、品牌单列）：**先精确**——每段输入整段匹配 `raw` / `compact`（`k-1` 只认 `%k-1%` 或 `%k1%`），品牌词按同两形态在 `brands.search_text` 解析后走 `brand_id` 面（仅商品/销售/退货有此面）；**精确零命中才回退**分词逐词 AND（召回高但会把 `k-1` 拆成 k 和 1）；**回退仍零命中且有混排词才 2b 兜底切分**——`splitMixedWord` 把词在汉字/字母/数字三类边界切开（`可乐330ml`→`可乐`+`330`+`ml`，名规分列时的跨字段连打唯此可达），单字母段与相邻数字粘住（`p1001` 不切，编码词精确阶段就该命中），汉字部件 <2 字符丢弃、切剩 <2 部件维持零命中。共用件两处按表能力可选：`buildSearchWhere` 的 `brandSurface`（客户/品牌无 brand_id 面）、`relevanceOrderSql` 的 `specSurface`（客户/品牌无 spec_norm/spec 列，词级信号退化为 `lower(name)`）。

**零命中就是零命中**：输入里没有任何能进词袋的字符（`@@@`、`%`）时，精确阶段是最终答案，**不再回退成"不过滤"**——否则搜 `@` 会把全表当结果返回（2026-11-01 起五处列表统一如此）。

**列表检索口径（2026-11-29 全站三段统一）**：六处列表全部走三段检索（精确 = `parseKeywordQuery` 双形态词元，回退 = `splitKeywords` 降级分词，回退零命中且有混排词时 2b = `splitMixedWord` 兜底切分；相位由各调用点按 phase 取用），SQL 支共用 `phraseMatchSql`、品牌词共用 `resolveKeywordBrandIds`；行项目命中行的定位走 `detailMatchNeedles`（详情带 keyword 时逐行 `searchMatched`，底窗高亮）。排序：商品/库存排命中形态档（编码相等/前缀）+ relevance 词级信号（`specSurface:false` 时退化为 name 维度），销售/退货排序落在单号/日期（行命中不参与分档）。

判据：`pnpm --filter @butler/server probe:search`（含客户单列检索与销售面）——`k1` 命中 `K-1型开关`、`k-1` **不**命中 `K2-1`/`SKU-1`、`可乐【大瓶】` 命中 `可乐（大瓶）`、纯符号关键词不 500、库存/客户两处列表同样不退化、销售/退货的条目表精确支真能命中（不是恒走回退）、客户电话/联系人全拼命中且备注不参与、`张三13900001111` 跨字段连打命中客户（2b 客户面）、`可乐330ml` 恰中 1 单销售夹具（2b 销售面）、`kekoukele330ml`/`kkkl330ml` 连打命中 `可口可乐 330ml`（紧排）、`肥宅水330ml`/`feizhaishui330ml`/`fzs330ml` 跨字段连打命中（2b）、纯汉字负例 `插座肥宅水` 零命中。改**任一域拼装**（`*-search-text.ts`）只重跑该域回填（二跑"更新 0 行"即幂等证据）；改**共用形态机器**（`buildFieldTokens`/`expandPinyinCompact`/`toWordForm`/`NON_WORD_RUN_RE`）需全量回填（product/brand/customer/item/return-item 五连），否则存量行只有旧形态、精确阶段命中不到。

### 五、输入 → 落库 → 搜得到吗

| 你填/输 | 落库值 | 搜索能命中吗 |
|---|---|---|
| `ＴＣＬ 电视`（品牌/商品名） | 落库 `TCL 电视`（L0 把全角字母转成半角，不拒） | 输 `tcl` / `TCL` / `ｔｃｌ` 都命中 |
| `可乐（大瓶）` | 原样（全角括号保留） | 能，输 `可乐` |
| `ＡＢＣ` / `Ａ－１` 当编码 | `ABC` / `A-1`（全角段归一） | 能，输 `abc` |
| `Ｐ1001` / `P１００１` 当编码 | — 归一后撞保留段被拒 | — |
| `P1001` 当编码 | — 被拒（系统保留段） | — |
| `货架A-01` / `红色款` 当编码 | 原样 | 能，输 `货架` / `a` / `01` 任一（多词则 AND） |
| `A/B-1001` 当编码 | `A/B-1001` 原样 | 能，输 `A`、`B`、`1001`，也能整段输 `a/b-1001` |
| `K-1型开关` / 编码 `K-1` | 原样 | 输 `K-1`、`k-1`、`k1` 都命中；`k-1` 不会命中 `K2-1`/`SKU-1` |
| `!!!` / `🍺` 当名称 | `!!!` / `🍺` 原样 | 能，整段照输即命中（`raw` 形态保符号）；单字符 `!` 也命中 |
| `!!!` 当编码 | — 拒（至少要有一个字母、数字或汉字） | — |
| `可乐` | `可乐` | 能，输 `可乐` / `kele` / `kl` |
| `可口可乐 330ml` | 原样 | 能，输 `kekoukele 330ml` / `kekoukele330ml`（拼音连打）/ `kkkl330ml` 任一 |
| 名称`可口可乐` + 规格`330ml`（名规分列） | 原样 | 能，输 `可乐330ml` / `kkkl330ml`（跨字段连打走 2b 兜底切分） |
| `正　　泰` | `正 泰`（空白压缩） | 能，且与 `正 泰` 视为同名 |

### 六、边界情形（这一版只有这些）

| 情形 | 处置 | 为什么 |
|---|---|---|
| 零宽字符、BOM、方向控制（U+202A–202E）、C0/C1 控制符 | 一律剥 | 粘贴的真实产物；不可见 → 用户看不到也改不了，拒绝等于无从操作（坑 106） |
| ZWJ / ZWNJ（U+200D / U+200C） | **保留** | emoji 家族与波斯/印度文字连接符，剥了会拆字 |
| 全角字母 / 全角数字 | **L0 一律转半角**（所有字段）；编码再把全角标点也折半角，名称原样存 | 这类字符对任何字段都没有正面价值；转掉后 `lower(name)` 唯一索引覆盖全部宽度变体，搜 `tcl` 也能命中存成 `ＴＣＬ` 之前写入的行 |
| 全角标点（`（）`、`，`） | 名称原样；搜索侧折后再变空格；判重键折 | 中文书写习惯，入库不改 |
| 全角空格 U+3000、不换行空格 U+00A0 等空白 | 名称压成单个半角空格；搜索侧同 | 空白只承担"分隔"，数量不承载语义 |
| 制表 / 换行 | **单行域一律先变空格再压空白**（名称/规格/关键词等，`公牛\n插座`→`公牛 插座`，不粘词）；多行域保留 `\n`、制表变空格 | 换行/制表在单行字段里是"分隔"不是"换行"，删掉会改词边界（2026-11-01 修粘贴粘词） |
| emoji、其它文字（希腊/西里尔/阿拉伯/韩文…） | 入库保留；名称无检索门（纯 emoji 名照存，raw 精确可搜）；搜索词内容 `\p{L}\p{N}` 收编一切字母数字——阿拉伯/韩文/假名**进词袋可回退命中**（2026-11-29 前：非四族文字整词消失）→ emoji（符号类 `\p{So}`）仍是墙 | 词内容=字母数字的定义天然覆盖新文字，零枚举维护；与编码门单源（`hasSearchableChar` 同类源） |
| 组合字符（`é` = `e` + U+0301） | **L0 一律 NFC 合成**（2026-11-01）：两种写法归一成一个值 | NFC 可逆、不改可见字形，与"折全角"（改字符）不同类 |
| 大小写 | 名称与标识一律按 `lower()` 比对（品牌/单位/分类/客户/角色/用户名/商品编码都有表达式唯一索引）→ 大小写变体建不了第二条；查重与查找同口径，**存值原样不折大小写** | 见第七节 |
| 长度计数 | zod `length` 按 UTF-16 单元（emoji 记 2），比 PG 码点更严 | 契约先拒，永远撞不到 PG 22001 |
| LIKE 通配符 `%` `_` `\` | 所有 `LIKE` 模式走 `escapeLikePattern`（`server/src/common/utils/like-escape.ts`） | 搜 `50%` 不该变成通配 |
| 金额/数量里的全角数字 | 直接拒并报中文 | 校验失败用户可见 |
| 纯符号文本（`===`、`!!!`） | **名称与编码都拒**（无检索字符）；备注可存，但搜索不命中 | 名称是"要能被找到的东西"，纯符号在词袋里为空 |
| 超长字符串 | 各字段契约里有 `max`（品牌 50 / 商品名 100 / 备注 500 / 编码 32 …） | DB 列宽与契约同源 |
| SQL / HTML / JSON 注入 | **不做字符串级转义** | 参数化查询 + Vue 模板转义 + 打印走文本节点；再转义会把 `O'Brien` 写成 `O\'Brien` |

### 七、已知边界（够用但不完美）

| 边界 | 现状 | 影响 | 要改的话 |
|---|---|---|---|
| 商品名无唯一约束 | 重复靠 strong/weak 弹窗 + `confirmed` 放行 | 同名不同规格合法 | 有意设计（商品靠编码区分） |
| 存量组合字符未迁移 | 新写入一律 NFC；早于 2026-11-01 的存量可能是分解式 | 极少数旧档按 `café` 搜不到 | 需要时一次性 `UPDATE ... SET name = normalize(name, NFC)` |
| 纯符号内容不可检索 | `normalize` 后为空，不入词袋 | 输 `!!!` 等于没输关键词 | 真要精确找：给编码加精确/前缀入口（等于承认编码不是搜索词） |

> 全角曾是这张表里的一行（`ＴＣＬ` 与 `TCL` 并存、并发建档能漏）——2026-11-01 起 L0 把所有全角字母数字转成半角（真库实测存量 0 条，无需迁移），宽度变体从源头不再产生，`lower(name)` 唯一索引覆盖全部形态，这一行随之消失。

> 大小写曾是这张表里的一行（客户/角色/用户名裸 `@unique`）——2026-11-01 已补 `lower()` 唯一索引 + 登录按大小写不敏感比对（迁移 `20261101000024_name_lower_keys`），现在全仓名称与标识的查重、查找都是同一口径。

### 八、明确不做（省得下次重新讨论）

- **写入期的字符替换只有宽度归一，两档**：所有字段折全角字母数字（L0），编码额外折全角标点（`Ａ－１`→`A-1`）。全角空格在编码里当空格拒、在名称里当空白压；希腊字母、兼容字符（`①`、`㎏`）一律不换，编码拒、名称原样存。
- **不做 NFKC 兼容字符替换**（`①`→`1`、`㎏`→`kg`）：那是改内容。NFC（合成式）做，NFKC（兼容式）不做——后者会改字符。词内容白名单 `\p{N}` 收编 `①`/`Ⅷ` **不是 NFKC 替换**：`①` 仍是 `①`（不换字），只是不再当噪声——`①`→`1` 的替换仍然不做（2026-11-29 精化）。
- **拼音档不做 ü 本字形态**（2026-12-09）：拼音输出 ü→v 收口（`expandPinyinCompact` 出口一处），blob 只收 `v` 键位形态（`绿色`→`lvseping`）；用户真输 `ü` 字符不命中——键盘上没有 ü 键，`lv`/`nv` 是唯一现实输入路径，双形态收会让 blob 无谓膨胀。
- **不做繁简/日韩统一、不做音译**：超出口径且会误合并。
- **不清洗密码/令牌**：按原样比较与哈希。
- **不在文本层做 HTML/URL/SQL 转义**：各层各管。
- **不做 CSV 公式注入前缀**：导出走前端生成、字段值不加 `'`。

### 九、改这块之前的三条规矩

1. **先改这一页，再改代码**（文档与代码不一致时以本页为准，改代码顺手改本页）。
2. **规则只许一处实现**：新形态在本页加一行 + 给单测，不在调用点写 `.replace(...)`。
3. **改契约/规则必须同时动测试**：`packages/api-contracts/src/tests/text-field.test.ts`（卫生与长度）、`packages/api-contracts/src/tests/product.test.ts`（编码白名单/保留段/留空自动）、`server/src/modules/product/item/__tests__/product-search-text.test.ts`（能搜到；形态机器本体含商品四形态原语在 `server/src/common/search/forms.test.ts`、查询侧切分在 `server/src/common/search/keyword-query.test.ts`）、`server/src/modules/product/item/__tests__/product-duplicate.test.ts`（防重）。

### 十、相关文档

- 搜索机制、品牌检索、规模上限与三条重审触发器：`docs/REQUIREMENTS.md` 5.4
- 踩坑全文：`docs/archive/pitfalls.md` 106（零宽拆词）/ 142（链式 transform 仍是必填）/ 143（编码复用）/ 144（全角绕过保留段、全角搜不到）/ 145（换行制表被删致粘词）
- 手写索引（`lower(name)` 唯一键等）：`docs/conventions/database.md`
- 对象级 refine 只许落在终端 schema：`docs/conventions/backend.md`

---

