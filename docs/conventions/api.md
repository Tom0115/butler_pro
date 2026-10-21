# API 契约与端到端类型安全

> 铁律速查（AGENTS.md）是底线摘要，细则在此。


- **全 POST + RPC 风格路径**：所有请求统一 `POST /api/<模块>/<动作>`（如 `/api/product/list`、`/api/sale/create`），参数一律放 body——内部系统无缓存/第三方对接需求，统一格式换取最低出错率；**防重复提交**：提交类按钮点击后立即 loading 置灰，关键单据由单号唯一约束兜底。**GET 例外清单（协议端点，非业务端点）：仅 `GET /api/health`**（探活需被 compose healthcheck/浏览器直开/运维 curl 天然消费）；任何新增业务端点（含只读查询）一律 POST，不设其他例外
- **响应协议**：
  - 成功：`HTTP 200 { code: 'OK', message: '', data }`
  - 业务失败：`HTTP 200 { code: '错误码常量', message: '可直接展示的中文', data: null, details? }`——**message 给人看（默认 toast），details 给程序用（分支/定位字段）**：`details` 可选，仅在需程序化处理时返回；`VALIDATION_FAILED`（zod 校验失败）统一 `details: [{ field, message }]`（与 zod issues 一一对应，前端映射进 naive 表单定位字段）；其他错误码按需自定义 details 结构，需分支处理的在 api-contracts 可选声明 details schema（TS 类型默认宽泛，声明即收窄）
  - **401 / 403 / 500 保留真实状态码**（系统层错误不混入业务层）：401 未登录/token 过期 → 拦截器统一清登录态跳登录；403 无权限 → 统一提示；500 系统异常 → `{ code: 'SYSTEM_ERROR', message: '系统繁忙，请稍后重试' }`
  - **code 为常量字符串，按模块嵌套组织**：`ERR.AUTH.UNAUTHORIZED`、`ERR.PRODUCT.IN_USE` 这样的访问路径（IDE 按域补全），**叶子值保持扁平大写下划线**（`'AUTH_UNAUTHORIZED'`、`'PRODUCT_IN_USE'`——wire format / 日志 / grep 友好）；成功为 `'OK'`；定义于 api-contracts 并导出 `ErrorCode` 联合类型（递归压平叶子值），前端分支处理有完整类型提示（多数业务错误统一 message.error 即可，少数场景如库存不足、名称重复按 code 分支）
- **请求追踪**：后端全局中间件生成 requestId（短随机串），贯穿该请求全部日志并写入响应头 `X-Request-Id`；**响应体不加 requestId/path/timestamp**（响应体字段必须有前端消费方）；HTTP 500 的 toast 附带 requestId 后 8 位（如"系统繁忙，请稍后重试（编号 a1b2c3d4）"），报障时按编号检索日志
- **常量与枚举规范（防字面量漂移）**：一切跨端字符串常量（状态、模块名、动作名、错误码等）的**唯一事实源 = api-contracts**（constants.ts 等），前后端业务代码禁止散写字符串字面量；**封闭小集合**（如用户状态）在 DB 层用 Prisma enum 加约束，**开放增长集合**（如日志模块/动作，随里程碑扩充）DB 层用 varchar + 契约常量做类型层锁死；DB 存量数据映射回契约类型时用显式收窄（as LogModule 等）并给中文映射留 `?? 原值` 兜底
- **端到端类型安全（契约模式）**：`packages/api-contracts` 定义每个端点的 `{ path, body/query 的 zod schema, response 类型, 可能的业务错误码 }`，为前后端唯一事实源——后端 controller 消费同 schema 校验并按契约约束返回类型，前端类型化 apiClient 按契约推导入参/出参类型并对接 TanStack Query；schema 变更时前后端不一致处直接编译报错。**不用 tRPC**（需换/适配 NestJS，得不偿失）、**不用 OpenAPI codegen**（与 zod 双份定义）；dev 模式下 apiClient 对响应做 zod 运行时校验（后端违约即暴露），生产关闭
- **契约包组织**：按**业务子域**组织——承载多个子实体或超约 300 行的域升级为文件夹（子域一文件 + 聚合 index，如 `catalog/{brand,unit,category,index}.ts`、`product/{product,import,index}.ts`），单实体域保持单文件（auth/sale/fund/purchase/partner…）；**禁止按技术类型横切**（schemas/constants/endpoints 目录会把一个域的变更散射到 N 个文件）。包内导入铁律：**任何文件禁止从任何 index 导入**（包根与子文件夹皆是），一律从具体文件导入（坑 ③ 防循环）；子文件夹 index 只做再导出与契约对象合并（`catalogContracts = {...brandContracts, ...}`，保持既有消费名与键）。**文件内固定段序**：常量 → DTO（读）→ 查询 → 保存 → 端点，注释分隔——打开任何契约文件都知道去哪段找什么
- **时间字段序列化**：API 时间字段由后端直接输出格式化字符串——datetime `YYYY-MM-DD HH:mm:ss`、date `YYYY-MM-DD`，前端纯展示、不解析不转换（彻底规避 Prisma ISO 序列化的时区错位）；输入同步接受 `YYYY-MM-DD` 字符串；契约 schema 中日期入参一律用 `dateString`（**同时校验字形与日历存在性**：`2026-02-31`、非闰年 `2026-02-29` 在此拒绝——放过去会在服务端 `new Date` 里宽松进位成 3 月 3 日，静默改日），时间戳出参为 string 不做格式校验
- **导出**：列表/报表导出由前端生成（xlsx 库，取当前筛选条件全量数据），单次导出上限 10000 条，超出提示缩窄条件
- **文件流接口**：Excel 导入的前端交互 = xlsx 库在浏览器端解析为 JSON rows 后走 JSON 契约上传（`POST /product/import`，前端预览行 + 后端逐行反馈成功/失败原因；模板下载同为前端 xlsx 生成）——**不走 multipart**（multipart 仅在需要服务端解析原始文件时才启用，v1 未用到）；下载/导出返回二进制流（`responseType: 'blob'`）不走 JSON 契约；文件流接口的业务错误仍是 JSON 响应体（code/message），前端按 content-type 区分处理
- **时区**：本项目仅服务东八区。时刻列为 **timestamptz（瞬间语义，类型强制）**——存储/DB 默认值/手工 SQL/raw 比较全链路不依赖任何约定；会话时区**双层钉死**：compose `command: -c timezone=Etc/UTC`（部署层）+ 连接参数 `options: '-c timezone=UTC'`（`PrismaService` 构造期，连接层，托管 PG/恢复库/手工实例都生效）+ 启动断言非 UTC 即拒绝启动（坑 73）。东八区只在两处边界显式参与——API 输出渲染（formatDateTime/formatDate 固定 +08，收口于 server `common/utils/date.ts`）与窗口入参折算（beijingDayStart：'YYYY-MM-DD' → 东八区零点瞬间，喂时刻列；parseDate：date-only → UTC 零点瞬间，喂 @db.Date 列，坑 447）。两者均**严格拒绝不存在的日历日**（不宽松进位）。raw SQL 比较时刻列：ISO 带 Z 串 + `::timestamptz` 收口，**禁 `::timestamp`**（裸 timestamp 字面量按会话时区解释，坑 73）；全链路不读进程时区；业务日期（@db.Date，单据日期）与创建时间分离，允许补录
- **并发控制（乐观锁）**：可编辑单据（销售/退货/进货/收款）各带 `version Int @default(0)` 并发令牌，DTO 下发 `version`、更新入参回传 `expectedVersion`。**令牌绝不用 `updatedAt`**——它是 `YYYY-MM-DD HH:mm:ss` 的秒级展示串，同秒两次编辑互相看不见（真库实测两次都"成功"，后写覆盖前写）。写路径一律 **CAS**：`update({ where: { id, version: expected }, data: { ..., version: { increment: 1 } } })`，谓词不命中 → P2025 → `guardDb` 翻成"单据已被他人修改，请刷新后重试"。先读后比（含 `FOR UPDATE`）只作快路径文案，不得当作正确性保证（铁律 13）
- **Prisma 约定**：schema 为表结构唯一事实源（与第 5 节一致）；开发用 `prisma migrate dev`，部署用 `prisma migrate deploy`——**已应用的迁移文件不再改动**（内容与线上 checksum 绑定，修正一律走新迁移），其注释里可能带当时生效的规则编号（如 `(F2)` = 现 D2 删除保护、`(D1)` = 现 C1 开单即出库），按当前第 6 节语义读；**外键一律 RESTRICT 不级联删除**（删除保护由应用层按规则 D2 校验）；复杂业务操作（出入库、冲正、退换货）必须包在 `$transaction` 中

