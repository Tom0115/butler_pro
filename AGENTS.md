# butler-pro AI 协作开发手册

> 本文件由 ZCode **每次会话自动加载**，只放"没看就出错"的知识：文档维护规则、工作流、铁律、命令、用户约束、坑索引、文档地图。
> 专题约定在 `docs/conventions/*.md`、踩坑速览在 `docs/pitfalls-index.md`（全文归档 `docs/archive/pitfalls.md`）、组件文档就近在组件目录——按文档地图按需加载。
> 产品需求（功能、页面、表结构、业务规则公式、里程碑）见 `docs/REQUIREMENTS.md`。

## 文档维护规则（防膨胀）

1. **新知识先分层**：组件级设计决策 → 组件目录 README（canonical）；全局且"不先知会出错" → 本文件；全局但按需 → `docs/conventions/`；踩坑 → 在 `docs/pitfalls-index.md` 对应组**顶部补一行**（新坑只维护这一份现行清单；历史全文归档 `docs/archive/pitfalls.md`）。判断标准就一条：这条知识是否需要在看任何代码之前就存在于脑子里。
2. **修订即重写**：更新规则必须删掉被取代的旧文，禁止"（日期 改为…）"式内联修订链；历史进 commit message。
3. **行数预算**：本文件 ≤150 行，超出即审视哪条该毕业去 conventions（与 service 300 行软上限同构）。
4. **单段长度**：任何一段 ≤500 字符——保证可 diff、可引用、编辑工具可直接操作。

## 工作流（每个工作单元固定执行）

```
1. 开工：读本文件（自动加载）→ 按文档地图加载本任务相关章节
2. 编码：严格遵守铁律与各 conventions 文件
3. 完成：pnpm lint && pnpm typecheck 全绿 → 按 `REVIEW.md`「审查前必跑命令」对涉及域跑对应 `probe:*`（需 dev PG；High 路径跑 `pnpm gate:full`）**并贴出关键输出** → 按清单 GUI 自检 → git commit（提交前手动跑绿，无钩子兜底；"没跑 / 没输出"不算过）
4. 沉淀：踩到新坑 → 在 `docs/pitfalls-index.md` 对应组顶部补一行；新决策 → 回写对应层文档；两者都不许只留在对话里
```

## 铁律速查（违反 = bug；详细依据见 docs/conventions/backend.md 与 REQUIREMENTS.md 第 6 节）

1. **API 全 POST**：`POST /api/<模块>/<动作>`；GET 例外仅 `/api/health`（协议端点），不设其他例外
2. **响应协议四字段**：`{ code, message, data, details? }`；401/403/500 保留真实状态码
3. **错误码用 `ERR.*` 常量**（嵌套组织、叶子值扁平），禁止散写字符串
4. **跨端常量唯一来源 = api-contracts**（constants.ts 等），前后端禁止散写字面量；金额域唯一包 = `@butler/money-kernel`（纯函数：值函数层 values / 公式层 formula / 常量层 constants.ts），wire 金额 schema 在 api-contracts `core/money-field.ts`（边界常量一跳再导出内核）
5. **契约包内部禁止循环导入**：公共件下沉独立文件，一律从具体文件导入，不从 index 导入
6. **schema 只在 api-contracts**：前后端 import，禁止复制粘贴
7. **库存唯一入口**：改动库存必须走 inventory 服务（事务 + 行锁 + 流水），禁止直写 inventories 表
8. **只增不改表**：inventory_records / operation_logs 仅 INSERT/SELECT
9. **计算收口**：库存/金额合计由服务层计算，前端不传不存计算结果
10. **作废全员可用、必须留痕**：作废即反向冲正，operation_logs 记 who/before/after；未作废单据随时可编辑（系统自动冲正修正）
11. **时间序列化**：后端输出格式化字符串（`YYYY-MM-DD HH:mm:ss`），前端纯展示不转换
12. **无权限码**：登录即用全部功能（无角色表）；不可逆动作靠 operation_logs 留痕；账号侧两条兜底——不能停用自己、不能停用最后一个启用账号
13. **竞态防线（B7）**：check-then-act 不是正确性保证——Prisma 写操作包 guardDb() 兜 P2002/P2025，唯一性交给 DB 唯一索引，业务路径禁用 findUniqueOrThrow

## 命令速查

```bash
pnpm dev / lint / gate / gate:full   # 三包并行：dev 起全栈；lint 提交前必跑；gate=先 build 两个包再 lint+typecheck 快速门禁；gate:full=全量门禁（含真库探针与内核单测，需 dev PG；原名 ci 被 pnpm 11 内置命令遮蔽，坑 105）
```

**完整命令表（e2e 护栏族 / 四个真库探针 / tokens:build / db:up / prisma 迁移与 seed）见 `docs/conventions/structure.md` 的「命令速查」段（canonical）；改表先读 `docs/conventions/database.md`（canonical）：`--create-only` → 改名到 `<日期><序号>` 之后 → 删 4 条 trgm 误报 `DROP INDEX` → deploy。**

## 已知坑索引

> 现行有效坑的一行式速览（按域分组、组内新→旧，每条「编号 症状 → 处置」）见 **`docs/pitfalls-index.md`（canonical，唯一现行清单）**。
> **开工前先扫对应域**；新增坑 → 直接在 `docs/pitfalls-index.md` 对应组顶部补一行。历史全文（含已退役）在 `docs/archive/pitfalls.md`，仅供考古。

## 文档地图

| 要做什么 | 读哪里 |
|---|---|
| 产品功能范围 / 页面交互细节 | docs/REQUIREMENTS.md 第 3、4 节 |
| 表结构 / 字段设计 | docs/REQUIREMENTS.md 第 5 节 |
| 业务规则与公式（库存/采购/销售/并发/一致性） | docs/REQUIREMENTS.md 第 6 节（A~D 四组） |
| 里程碑与验收标准 | docs/REQUIREMENTS.md 第 7 节 |
| 里程碑 GUI 验收清单（自检用） | docs/archive/M7.md |
| 技术栈 / 工程结构 / monorepo 规则 / 模块与页面代码组织 / **完整命令表** | docs/conventions/structure.md |
| **写迁移**（执行序 / 身份选择 / 模板 / 验收三条 / 六条红线）；**哪些 SQL 是手写、schema 表达不了的**（逐项登记册） | docs/conventions/database.md（canonical） |
| API 协议 / 契约模式 / 错误码 / 常量与枚举 / **文案单源**（跟决策走三级判据，不立字典）；**文本清洗与搜索归一**（哪类字段用哪个归一件、编码为何保符号）；**校验三层防线**（L1 契约形态 / L2 共享原语不变量 / L3 物理底线，按「违反产生什么」归位） | docs/conventions/backend.md（canonical） |
| 前端通用约定（请求封装 / vue-query / 表单 / 页签 / toast / MoneyInput） | docs/conventions/frontend.md |
| Tailwind CSS v4 与设计 token（推导规则 + 例外表 tokens/registry.ts / 两个生成物 / naive 主题 / 刻度表 / 禁写清单） | docs/conventions/frontend.md |
| ProTable 统一表格（双形态 / TanStack v9 状态桥 / 列工程 / 生产接入；唯一表格物种，只读文书/mini 表走 display 最小配置） | legacy-client/src/components/ui/pro-table/README.md（历史参考；新前端 ProTable 待接） |
| 后端约定（Guard / 事务 / 库存入口 / 日志 / 配置 / 索引） | docs/conventions/backend.md |
| **新增/改造任何增删改查**（写命令九段执行序 / 读四形态 / 防重复提交（DB 唯一键+CAS）/ 锁序 / 新增域验收清单） | docs/conventions/backend.md（canonical） |
| 测试约定、验收证据标准（什么算"测过了"）与 e2e 护栏 | docs/conventions/testing.md |
| **代码审查基准**（审查器视角：什么算错 / 风险分级 / 必跑命令 / 意见格式 / 收敛；AI 审代码前必读） | REVIEW.md（canonical） |
| 前端重构结论 / 抽象层复用入口 / 遗留项（已结项，再动前端结构时先读） | docs/archive/refactor-backlog.md |
| 部署（compose / 备份 / 恢复 / 打印 / 针打坑 / 工程红线） | docs/DEPLOY.md |
| 金额域设计（口径 / wire 格式 / 分摊 / 对账） | docs/conventions/backend.md（内核 @butler/money-kernel / wire schema 在 api-contracts core/money-field.ts）；内核公共 API、公式、不变量与错误码 → `packages/money-kernel/README.md` |
| 踩坑速览（现行，一行式） | docs/pitfalls-index.md |
| 踩坑全文（历史归档，症状 / 根因 / 处置 / 教训） | docs/archive/pitfalls.md |

| Naive UI 组件 API/示例存疑 | 本地全量镜像 `docs/reference/naive-ui/`（docs/ 指南、components/<组件>.md，抓自官方 llms.txt，版本口径见其 VERSION.md）；写不熟的组件先查再写，注意 prop 名差异（allowClear→clearable、showSearch→filterable 等）；官网 SPA 路由直接抓是 404，更新镜像用 zh-CN 下的 `.md` 直链且禁连发（会被限流） |

> **旧前端已冻结**：`legacy-client/` 只读参考，禁止修改或 import；`docs/conventions/*` 中尚未迁移的 `client/src/*` 历史实现路径一律读作 `legacy-client/src/*`。新前端 `client/` 已重置为纯空壳；设计系统与 antdv-next 适配历史见 `legacy-client/` 与 git 历史。

## 用户直接约束（每次会话必守）

- **写代码不写注释**：不写行内注释、块注释与文档注释（`//`、`/** */` 皆不写），只靠命名与结构自解释。**唯二例外**：`@butler/money-kernel`（2026-11-20 用户裁决——金额域正确性关键层）与后端检索层（2026-11-21 用户裁决——检索档位语义层；原 `server/src/common/utils/search-text.ts`，现拆为 `common/utils/search-forms.ts`、`common/utils/keyword-query.ts` 与各域 `*-search-text.ts` 拼装件）每个函数名上方保留一句话用途注释，注释随函数走，禁止删。
- **每完成一次代码必须提交**：每个可运行、可验证的改动单元完成即 `git commit`，小步提交、保持可回滚，不把多次改动攒在一起。
- **admin 账号密码归用户管理，AI 禁止修改**（2026-11-22 用户授权 AI 改密一次，当前密码为 `12345678`）。GUI 自检需要登录时直接用已知密码；若任何场景必须改密，测完立即改回原密码并明确告知用户。seed 里的初始密码 `admin123456` 仅在全新建库 seed 时生效，seed 后不要重设。
- **GUI 自检里的破坏性操作只碰自己刚建的临时数据**（2026-09-10 起，起因：验证批量删除时凭列表外观假设"墙壁开关"有库存会被跳过，实际它无流水无库存被真删）：删除/作废/批量状态类验证，目标一律是本次会话创建的临时记录；需要"被拦截/跳过"分支时先用接口核实目标数据的流水/库存状态，或改用接口级验证，禁止对既有业务数据做假设。
