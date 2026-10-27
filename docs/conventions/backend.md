# 后端约定

> 铁律速查（AGENTS.md）是底线摘要，细则在此。


- 所有入参经 zod schema 校验（全局 ZodValidationPipe）：schema 同时是 DTO 的 TS 类型来源（z.infer）；校验失败返回 `code: 'VALIDATION_FAILED'` + `details: [{ field, message }]`（字段级，供前端表单定位）；**不用 class-validator**（维护长期停滞、嵌套校验依赖装饰器易静默失效）；前端 naive Form rules 与后端 schema 规则保持一致（双重校验）
- **库存扣减**：统一走库存服务，事务 + `SELECT ... FOR UPDATE` 行锁（并发同一商品串行化），**负库存照记不拦截**（台账如实，负数 = 待补录入库信号，见规则 C2）；所有库存变动必须产生 inventory_records 流水；**其他代码禁止直接写 inventories 表**（规则 B1）
- **成本体系未采用**：无均价/成本快照/毛利计算；商品进货价为人工维护参考价（product.cost 权限守读写，开单低于进货价软警示用——采购单只记事实台账，不回写商品档案价）
- **权限**：接口层角色 Guard 按权限码校验（不信任前端）；敏感字段（商品进货价）按角色过滤输出
- **日志**：登录、作废、删除、修改已生效单据、库存调整、盘点确认、角色变更等关键操作写 operation_logs
- **模块依赖方向**：模块间只通过对方 service 调用、禁止循环依赖；跨模块常量放对方模块独立常量文件或契约包，禁止从对方 service 文件 import；**common 不反向依赖任何 module**（只允许 type-only import）。库存唯一入口 = inventory 服务的 `changeStock`（规则 B1），sale / purchase / inventory / 商品导入一律经它改库存
- **数据库入口（PrismaService）**：Prisma 7 经 driver adapter 连接（`@prisma/adapter-pg` + `pg`，连接串取自 ConfigService）；`PrismaModule` 为 `@Global()` 全局模块，PrismaService 是全系统唯一数据库入口，随优雅停机断连
- **认证体系**：`@nestjs/jwt` + `bcryptjs`（Windows 无原生编译风险）；JwtModule 有效期 7 天，payload 仅身份标识（userId/username/name/tokenVersion），**权限不入 payload**——`JwtAuthGuard` 每请求从 DB 实时读取（角色调整即时生效，DB 是权限唯一真相源）并校验 `tokenVersion`（改密/重置密码递增，旧 token 立即失效；改密响应换发新 token 由前端替换）；**手写 Guard 不用 passport**——`JwtAuthGuard`（全局，`@Public()` 豁免 login/health）+ `PermissionsGuard`（消费 `@RequirePermissions()` 元数据，用 Guard 注入的 DB 实时权限）；`@CurrentUser()` 取请求用户
- **登录限流**：`common/security/login-rate-limiter.ts` + `db-rate-limit-store.ts`——同 IP 15 分钟内最多 10 次失败；**存储落库**（`login_attempts` 表），重启不清零、多实例共享。`increment` 用**单条原子 SQL**（`INSERT ... ON CONFLICT DO UPDATE` + 窗口过期判断写在 SQL 内），不是读-改-写（后者并发丢计数，等于悄悄放宽阈值）。过期行由 `AuthService` 每小时 unref 定时器清理
- **请求幂等**：`common/idempotency/`——`@Idempotent()` 装饰器 + `IdempotencyGuard`（APP_GUARD，排在鉴权之后，避免匿名请求刷表）。客户端为**每次"提交意图"**生成 `X-Idempotency-Key`，重试沿用同一个；服务端用 `(scope,key)` 主键 + `INSERT ... ON CONFLICT DO NOTHING` **原子占位**（不是先查后插），首次执行后回填响应，重复请求**原样回放首次响应**；首次仍 pending 则回"处理中"而非双写。未带键退化为旧行为（向后兼容）。已接入销售/退货/进货/收款/库存调整 6 个创建端点
  - **为什么是 Guard 而非 Interceptor**：Guard 在业务执行前运行，能在重复请求进入 service 前拦下；Interceptor 的 map 在业务之后，届时单已建、库存已扣
- **密码策略**：`api-contracts/password-policy.ts` 是唯一事实源——新设密码 **≥8 位且非纯数字**；**登录侧只校验非空**（迁移窗口：存量短密码照常登录，不被锁死）；登录成功时若明文命中 `WEAK_PASSWORDS`（含 seed 初始密码）则置 `mustChangePassword` 强制改密——这是唯一能精确判断"是否为已知弱口令"的时机
- **安全响应头（helmet）**：`create-app.ts` 的 `createApp()` 启用（`main.ts` 只管 listen/退出码，装配只允许这一处，探针复用同一份）——`nosniff` / `frame-ancestors 'none'` / 自定义 CSP。**HSTS 与 CSP 的 `upgrade-insecure-requests` 由 `HTTPS_ENABLED` 控制**：默认「内网 IP + 80 纯 HTTP」部署下发这两项会让浏览器把同源子资源升级到 https:// 而服务端无 TLS → 整站加载失败。生产环境页面由 nginx 直接返回、不经 NestJS，故 nginx 侧另配同一套头（两侧分工见 deployment.md）
- **中间件顺序**：`requestIdMiddleware` → `httpMetricsMiddleware` → `useBodyParser`（json/urlencoded）。Express 严格按注册顺序执行，而 bodyParser 自己会抛 413/400，这两类失败发生在路由与 Guard **之前**——追踪与指标挂在它后面就等于对"提交大包失败"整段失明（无 rid、无指标，坑 122）。跨横切关注点（追踪/指标/限流）一律挂最早位置
- **请求体上限**：`app.useBodyParser('json'|'urlencoded', { limit: '2mb' })` 显式设置（默认 100KB 会让商品导入 480 行以上必然失败）。body-parser 的 `PayloadTooLargeError` 源自 http-errors、是**纯 Error 子类（不继承 HttpException）**，全局过滤器按 `status === 413` 单独识别并回可操作文案
- **校验错误详情截断**：`ZodValidationPipe` 只回前 20 条 issue（数组入参校验失败逐行报错，3000 行可产 6000+ 条、响应体 470KB），message 附"另有 N 处未列出"
- **竞态兜底（guardDb）**：Prisma 写操作一律包 `guardDb()`（见规则 B7）。当前各表均只有一个唯一索引，调用点传单一 unique message 即可；**升级触发点：当某表出现第二个唯一索引（首个将是商品表 barcode 唯一）时，须按 `e.meta.target` 解析冲突字段并细分 message**（guardDb.ts 注释已记此限制）
- **CORS 关闭**：dev 走 Vite 代理、prod 走 nginx 反代均为同源，不开 CORS
- **健康检查**：`GET /api/health` 真实探 DB（`SELECT 1`），不可达返回 **503** + `db:"down"`；compose 的 server healthcheck 指向它、nginx 以 `service_healthy` 依赖 server——避免"进程活着但 DB 断了却报健康"
- **优雅停机**：`enableShutdownHooks()`，PrismaService `onModuleDestroy` 断开连接
- **日志**：统一 `common/logger`（零依赖自实现 JSON Lines，非 ConsoleLogger 子类）注入 requestId context（AsyncLocalStorage 贯穿请求），禁止业务代码散用 console；关键操作照旧写 operation_logs。`logger.error(msg, err)` 第二参传 `Error` 会被结构化成 `err: {name,message,stack}`（`LogContext = Record<string, unknown>`，勿把 Error 塞进 ctx 里——会序列化成 `{}`）。**输出走 console、由容器 json-file 驱动收集**——compose 已配轮转（`max-size 10m` / `max-file 3`），无轮转会写满磁盘
- **配置读取**：@nestjs/config 全局 ConfigModule 统一注入，业务代码禁止散读 process.env；configuration.ts 启动期 fail-fast 校验（JWT_SECRET ≥16 字符、DATABASE_URL 合法、`PORT` 1~65535 整数、`DB_POOL_MAX` 1~100 整数，任一非法**带字段名**抛错拒绝启动——`parseInt('abc')` 得 NaN 要等到 `listen()` 才炸 `ERR_SOCKET_BAD_PORT`，报错不指向 PORT）；生产反代时设 TRUST_PROXY=true 使 req.ip 还原真实客户端（限流/日志依赖）；`HTTPS_ENABLED=true` 才发 HSTS 与 upgrade-insecure-requests
- **数据库连接池**：`PrismaService` 自持 `pg.Pool`（`new Pool({connectionString, max: DB_POOL_MAX})` 传给 `PrismaPg`，`schema.prisma` 的 datasource 不自建池）——Prisma 7 没有 `$poolStats`，只有自持 Pool 才能读 `totalCount/idleCount/waitingCount` 出池指标；`PrismaPg` 第二参必须传 `disposeExternalPool: true`（否则 `$disconnect` 只 removeListener、连接不关）+ `onPoolError`/`onConnectionError`（否则 DB 重启/闪断**零日志**）。坑 119/121
- **索引约定**：所有外键列建索引；大表组合索引——`inventory_records(product_id, created_at)`、`sales_orders(customer_id, sale_date)`；products 的 search_text 不建索引（千级 LIKE 全表扫毫秒级）
- **2026-10-24 全量审计结论**（阶段 3 数据层，方法与结果落档）：
  - **写库存唯一入口（铁律 7）**：业务代码写 inventories/inventory_records 的仅 inventory.service 三处——changeStock（update+流水 create 同事务）、initStock（建档期初，内部走 changeStock）、purgeZeroStock（商品删除配套清零库存行）；消费方（sale/purchase/sale-return/import/stocktake）全走 service 调用，**零直写**。product 模块两处 prisma.inventory 是读判断（count/findUnique），非写。
  - **raw SQL 时区**：`raw-sql-time-sentinel.test.ts` 哨兵（禁 `::timestamp` 裸 cast 与 `CURRENT_DATE`/`LOCALTIMESTAMP`）随 `pnpm test` 在 CI 链，新增违规即红，无需人工重审。
  - **索引 × 查询对账**：高频查询逐条匹配索引形态——列表族（status+日期窗：sales/purchase/return 各有 `[status, 日期]`；payments/opening 各有 `[customerId, 日期]`）；明细（各明细表 `[单据Id]`）；报表 inventory-summary 的 `products LEFT JOIN records ON product_id` + created_at 窗口恰好吃 `[productId, createdAt]` 复合（等值+范围同索引）；dashboard 的 `status 等值 + sale_date 范围` 完美匹配 `[status, saleDate]`；全文检索吃 trgm GIN（raw SQL 迁移建）。**零缺口**。小库 EXPLAIN 走 Seq Scan 属 planner 对小表的正常决策，非缺陷；生产量级的慢查询防线 = Express 中间件 `httpMetricsMiddleware` 慢日志（>1s）+ P95>2s 告警，按 Alertmanager 数据逐个归因，不在 dev 库测性能。
- **列表日期窗公共件**：列表查询的日期窗一律 `common/utils/date-window.ts`——`dateColumnWindow`（@db.Date 纯日期列闭区间）与 `instantDayWindow`（timestamptz 时刻列东八区日界折算、dateTo 含全天）**刻意不合一**：形态选错即"今日变昨日/错 8 小时"（坑 ⑪/72），合一会让选择变隐式（2026-10-24 收口，此前 5 处手写同构）。分页 skip/take 与 keyword 字段映射**刻意不收口**（前者 Prisma/raw/内存三种语境形状各异，后者字段映射各页自持——与前端 P3 的克制同款）
- **大小写不敏感唯一（品牌/单位）**：DB 侧是 `LOWER(name)` **表达式唯一索引**（迁移 `20261025150000_catalog_name_ci_unique`），Prisma 的 `mode: 'insensitive'` 编译成 `ILIKE`，**走不到表达式索引**（EXPLAIN 实测 Seq Scan）——查重必须写 `lower(name) = lower($1)`（`catalog-name.ts` 的 `catalogNameQuery`，实测 Index Scan）。另保留 `@@unique([name])` 精确索引不删：删了会让手工迁移建的表达式索引变成 `migrate diff` 的待 DROP 对象（坑 61/98），代价是两索引并存时 P2002 无法分辨撞的是哪个——两路文案一致，可接受
- **派生搜索键的写侧一致性**：`products.search_text` 含品牌名成分，所以「读品牌名 → 写商品」必须与品牌改名互斥。商品写侧在**事务内** `SELECT ... FOR SHARE` 读品牌行（`brand-reference.ts`），品牌改名持 `FOR UPDATE`（`catalog-brand.service.ts`）——共享锁与排他锁冲突保证两种交错都不留窗口；在事务外读名会让「读旧名 → 改名提交 → 商品落旧名」的商品永久冻结旧搜索键（改名不幂等，不自愈）。改名后的批量重算用单条 `UPDATE ... FROM (VALUES ...)`（`brand-rescore.ts`），不是 `Promise.all(updateMany)`——交互式事务是单连接，Promise.all 只串行发 N 次往返，引用数大时先撞 Prisma 5s 事务超时
- **停用文案与重名错误码单源**：引用停用档案的提示统一由 `catalog-name.ts` 的 `disabledMessage(label, name)` 产出（此前品牌/单位/导入三处各说一套话）；重名错误码按域取（`PRODUCT_BRAND_EXISTS` / `PRODUCT_UNIT_EXISTS`），`PRODUCT_CODE_EXISTS` 只归商品编码，分类保留 `PRODUCT_NAME_DUPLICATED`（唯一性作用域是同级兄弟）
- **系统初始化**（首次部署自动执行）：管理员账号 admin（首登强制改密）、管理员/店员两角色及权限矩阵、预置常用单位 14 个

