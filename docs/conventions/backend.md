# 后端约定

> 原 AGENTS 9.5 迁入（2026-09-22 分层拆分）。


- 所有入参经 zod schema 校验（全局 ZodValidationPipe）：schema 同时是 DTO 的 TS 类型来源（z.infer）；校验失败返回 `code: 'VALIDATION_FAILED'` + `details: [{ field, message }]`（字段级，供前端表单定位）；**不用 class-validator**（维护长期停滞、嵌套校验依赖装饰器易静默失效）；前端 naive Form rules 与后端 schema 规则保持一致（双重校验）
- **库存扣减**：统一走库存服务，事务 + `SELECT ... FOR UPDATE` 行锁，杜绝并发负库存；所有库存变动必须产生 inventory_records 流水；**其他代码禁止直接写 inventories 表**（规则 B1）
- **成本计算**：移动加权平均，仅入库时重算（公式见规则 A3）；出库/退换按当时均价快照写入明细 cost_price（A4）
- **权限**：接口层角色 Guard 按权限码校验（不信任前端）；敏感字段（成本价、毛利、最近进价）按角色过滤输出
- **日志**：登录、作废、删除、修改已生效单据、库存调整、盘点确认、角色变更等关键操作写 operation_logs
- **模块依赖方向**：`sale / purchase / inventory → product → prisma`、`partner → fund`（客户列表余额推导），跨模块只通过对方 service 调用、禁止循环依赖；common 不反向依赖任何 module（inventory 服务是库存唯一入口，规则 B1）
- **数据库入口（PrismaService）**：Prisma 7 经 driver adapter 连接（`@prisma/adapter-pg` + `pg`，连接串取自 ConfigService）；`PrismaModule` 为 `@Global()` 全局模块，PrismaService 是全系统唯一数据库入口，随优雅停机断连
- **认证体系**：`@nestjs/jwt` + `bcryptjs`（Windows 无原生编译风险）；JwtModule 有效期 7 天，payload 仅身份标识（userId/username/name/tokenVersion），**权限不入 payload**——`JwtAuthGuard` 每请求从 DB 实时读取（角色调整即时生效，DB 是权限唯一真相源）并校验 `tokenVersion`（改密/重置密码递增，旧 token 立即失效；改密响应换发新 token 由前端替换）；**手写 Guard 不用 passport**——`JwtAuthGuard`（全局，`@Public()` 豁免 login/health）+ `PermissionsGuard`（消费 `@RequirePermissions()` 元数据，用 Guard 注入的 DB 实时权限）；`@CurrentUser()` 取请求用户
- **登录限流**：内存限流（单实例够用），同 IP 15 分钟内最多 10 次失败尝试
- **竞态兜底（guardDb）**：Prisma 写操作一律包 `guardDb()`（见规则 B7）。当前各表均只有一个唯一索引，调用点传单一 unique message 即可；**升级触发点：当某表出现第二个唯一索引（首个将是商品表 barcode 唯一）时，须按 `e.meta.target` 解析冲突字段并细分 message**（guardDb.ts 注释已记此限制）
- **CORS 关闭**：dev 走 Vite 代理、prod 走 nginx 反代均为同源，不开 CORS
- **优雅停机**：`enableShutdownHooks()`，PrismaService `onModuleDestroy` 断开连接
- **日志**：统一 Logger 封装（继承 NestJS ConsoleLogger）注入 requestId context（AsyncLocalStorage 贯穿请求），禁止业务代码散用 console；关键操作照旧写 operation_logs
- **配置读取**：@nestjs/config 全局 ConfigModule 统一注入，业务代码禁止散读 process.env；configuration.ts 启动期 fail-fast 校验（JWT_SECRET ≥16 字符、DATABASE_URL 合法，缺失拒绝启动）；生产反代时设 TRUST_PROXY=true 使 req.ip 还原真实客户端（限流/日志依赖）
- **索引约定**：所有外键列建索引；大表组合索引——`inventory_records(product_id, created_at)`、`sales_orders(customer_id, sale_date)`、`purchase_orders(supplier_id, order_date)`、`payment_records(customer_id, biz_date)`、`payment_records(supplier_id, biz_date)`；products 的 search_text 不建索引（千级 LIKE 全表扫毫秒级）
- **系统初始化**（首次部署自动执行）：管理员账号 admin（首登强制改密）、管理员/店员两角色及权限矩阵、预置常用单位 14 个

