# REVIEW.md — 代码审查基准（审查器专用）

> 读者：任何被指派审查本仓库代码的 AI 审查器（Claude Code `/code-review`、本 Agent 等）。
> 回答四个问题：**在本仓库什么算错？跑什么才能证明没坏？一条意见长什么样？什么时候停？**
> 项目背景、13 条铁律见 `AGENTS.md`；坑索引（一行式）见 `docs/pitfalls-index.md`、全文见 `docs/archive/pitfalls.md`；专题口径见 `docs/conventions/*.md`。
> **命令以 `docs/conventions/structure.md`「命令速查」为准，本文件不复述全表。**

## 0. 硬规则：先跑，再评；没有输出就没有结论

- 审查结论**必须附带实际执行的命令与关键输出行**——不是"应该没问题""理论上通过"。
- 判"测过了"的口径见 `docs/conventions/testing.md`「验收证据标准」：分层 L1 静态 → L2 单测 → L3 真库/真进程 → L4 e2e → L5 探针/视觉；**跳层必须写明理由**。
- 桩测证明不了"这条 SQL 跑得通"，只有真库探针能证明（坑 139）。凡改动落在 SQL/事务/锁/序列化/错误映射上，必须跑对应 `probe:*`。
- **变异验证（强制）**：新增任何守护（校验/锁/Guard/错误映射/缓存失效/管道），临时弄坏 → 对应用例必须变红 → 恢复；红不了 = 用例没覆盖，重写用例，不许删守护。
- **禁止**：用"上次绿过"代替本轮实跑；被 `| tail` / `head` 吃掉退出码判绿（坑 105/152）；只跑一次就下结论；空 `catch {}` 把"没实现"伪装成"没问题"（坑 124）。

## 1. 本仓库的"失败"长什么样（把 176+ 坑归纳成检查项）

审查时逐条自问"这次改动会不会踩到它"。每条给**信号 → 该查什么**。

### A. 假绿 / 守护失效（最高频，先查）
- 信号：门禁退出 0 却看不到本应出现的测试/探针日志；`pnpm ci` 只重装依赖（坑 105）；`tsconfig.include` 只扫 `src`，而脚本/探针在 `server/scripts`、`e2e`（坑 132/152）；扫描型测试搬目录后扫到空集仍通过；新 e2e 族没登记进主 config 的 `testIgnore`（坑 103）。
- 查：这条守护能不能真的变红？断言的目录/阈值还在吗？改动有没有落在 lint/typecheck/`gate` 的扫描面之外？

### B. check-then-act / 并发与锁序
- 信号：事务外"先查再写"当正确性保证；多资源加锁顺序不一致（ABBA，坑 173）；行锁保护不了"不存在的行"（先 `INSERT ... ON CONFLICT DO NOTHING` 再 `FOR UPDATE`，坑 92/91）；批量逐行发 SQL 撞 5s 事务默认超时（坑 125）。
- 查：正确性是否全压在事务内锁读上？锁序是否全仓一个口径？`$transaction(fn)` 有没有传 `businessTxOptions()`（坑 169）？乐观锁是否用 `version` CAS 而非 `updated_at`（坑 74）？

### C. "改了没生效"家族
- 信号：契约字段改名漏改 e2e 手拼 body（坑 102）；域改名有日志 module / queryKey / localStorage cacheName 多份副本（坑 126）；写操作缓存失效前缀没按"谁读了这份数据"列全（坑 135）；`dist` 新旧混杂 / watch 缓存咬旧路径（坑 111/58）。
- 查：改名/改签名 grep 覆盖了 `e2e/`、`server/scripts/`、契约包吗？缓存失效面列全了吗？

### D. 语义被折平（静默的数据错误）
- 信号：`?? null` 把"省略=不改"折成"清空"（坑 163）；`Number('')===0` 吞掉 `0.00`；金额用字符串 `'12' !== '12.00'` 判"变了"；`.optional()` 当成"可置空"（应为 `.nullable().optional()` 三态，坑 109/156/169）；"某值为空就跳过"把一次真实变更变成无痕（坑 147）。
- 查：每个"空/缺省/未设置"是否被有意区分成三态？变更按数值语义还是字符串语义判定？

### E. 时间与时区
- 信号：本地时区 getter / `toLocale*` 渲染（ESLint 已禁）；raw SQL 裸 `::timestamp`（应 ISO 带 Z + `::timestamptz`）；`@db.Date` 列传了时刻形态（坑 ⑪/73/76）；同一事务多列取时点不同源。
- 查：日界/时刻形态是否与列类型匹配？是否走 `common/utils/date.ts`？

### F. 金额与精度
- 信号：页面浮点算术 `toFixed`/`Math.round`（坑 95）；`dec()` 放行外部 Decimal 继承 precision、用 `instanceof` 判 clone（恒真，坑 84/85）；聚合把折前税与折后净额混基（坑 88）。
- 查：金额是否全走 `@butler/money-core` / `utils/money`？比较是否数值比较？

### G. 幂等 / 重复提交 / 限流
- 信号：前端置灰当防重保证（坑 82）；限流/计数放内存（多实例各算各的）；幂等 pending 是"墓碑"不是"租约"（坑 155/86）；scope 漏 userId（坑 86）；同键改内容被静默回放旧响应（缺 `request_hash`，坑 156）。
- 查：幂等键 scope 含 userId 吗？租约 > 请求+事务上界吗？回填在业务事务内吗（坑 174）？

### H. 契约断层（编译过、单测绿、上线才炸）
- 信号：`ZodValidationPipe` 被删照样编译过测（需 `probe:validation`，坑 117）；`z.array` 无 `.max()`（坑 116）；refine 里裸抛错把 VALIDATION_FAILED 炸成 500（坑 104/121）；全角字母数字没在 L0 转半角（坑 144）；含 refine 的 object 做 `omit/pick/partial/merge`（坑 ⑧）。
- 查：改契约端点就跑 `pnpm probe:validation` + `pnpm typecheck`（e2e 段会红在字段漂移）。

### I. 删除 / 引用一致性 / 只增表
- 信号：可空外键默认 SET NULL 抹掉余额/库存推导（坑 90/165）；单删与批删引用口径不一致；`findMany({distinct})` 不是 SQL DISTINCT（坑 172）；`deleteMany` 的 `deleted` 用了 findMany 行数而非 count（坑 134/170）；只增表被 superuser/属主绕过 ACL（坑 79）。
- 查：余额/库存由他表推导的实体外键是否 RESTRICT？`deleted` 是否只认写语句 count？

### J. 前端状态过期
- 信号：选择不随筛选剪枝、批量超契约上限（坑 131/168）；写后漏失效联表列；末页删空不 clamp；`keep-alive` 换单不清提交意图（坑 158）；乐观锁冲突只提示刷新不换令牌（坑 164）。
- 查：选择态/分页/缓存失效面/dirty 是否都随数据与筛选更新？

### K. 测试与护栏自身
- 信号：`afterAll` 清理不看返回码（假绿，坑 140）；`evaluate` 合成事件掩盖"真鼠标点不动"（坑 136/㊷）；视觉基线有附和性假阳性（坑 52）；storageState 是整份 localStorage 快照（坑 100）。
- 查：清理失败会不会红？验收口径是不是"跑完库里回到基线行数"？

## 2. 按风险决定审查深度（Quick / Standard / Deep）

| 级别 | 触发路径（示例） | 审查强度 |
| :--- | :--- | :--- |
| **Low** | `docs/**`、纯文案、注释、README | Quick：只看是否自相矛盾 / 过时引用 |
| **Medium** | 常规功能、`client/**`、`server` 常规 CRUD、缓存 | Standard：跑对应单测 + 相关探针 |
| **High** | `packages/money-core/**`（金额）、库存/流水、幂等拦截、`auth`、`prisma/migrations/**`、CI/发布/安装脚本 | Deep：`pnpm gate:full`（需 dev PG）+ 迁移红线 + 人工复核验证凭据 |

- 风险由**改动内容**决定，不由提交人决定。High 路径永远要人工批准，AI 结论不能顶人工名额。
- **改表/迁移**：先读 `docs/conventions/database.md`，守六条红线 + 5 条 trgm `DROP INDEX` 误报（坑 61/61b/61c/61d）；验收 = 对象快照 diff 为空。

## 3. 一条审查意见的格式（可定位、可回应、分级）

- **必须给证据**：`文件:行号` + 关键代码片段或命令输出（EXPLAIN 出现预期索引名、断言输出行）。**禁止凭函数/变量名字猜**。
- **标级别**：`重要`（会出错/数据错/安全）/ `细微 Nit`（可改可不改）/ `既有遗留`（本次未引入的历史问题——不归咎本 PR）。
- **限制噪音**：一次最多 3 条 `Nit`；纯风格/诊断日志/微小清理**不报**（已有 lint/prettier 覆盖的也不报）。
- **总结格式**：以**问题计数**开头（`重要 N / Nit M / 既有 K`）；无问题时直白写"无需修改"。每条意见必须能被"修复"或"给出理由关闭"二者之一收口。

## 4. 可跳过 / 不必报

- 纯格式、纯风格、命名口味（prettier/ESLint 已覆盖）。
- 生成物：`dist/**`、`**/generated/**`、`pnpm-lock.yaml`（除非确有其事的影响）。
- 已知误报：`prisma migrate diff` 生成物头部的 5 条 trgm `DROP INDEX`（坑 61）。
- 与本次 diff 无关的既有历史问题——记为 `既有遗留`，不阻断合并。

## 5. 收敛规则（防止 Agent 之间无限拉扯）

- **轮数硬上限**：对同一 PR 审查 3 轮后，不再逐行挑，改为要求作者"跳出局部、重审方案"。
- **后续只看增量 diff**，不重复扫全量。
- **同类通病一次指出**：说清"这一类"并要求一次性修完，而非逐行反复提。
- **禁止重复已发布的意见**。（参考：反复意见里约 59% 的代码首轮就存在——审查器常在挖旧账而非发现新 bug。）

## 6. 审查前必跑命令（按改动类型）

> 需 dev PG 在线的命令标 ⛁。全表见 `docs/conventions/structure.md`。

| 改动域 | 必跑 |
| :--- | :--- |
| 任意代码 | `pnpm lint && pnpm typecheck` |
| server 业务逻辑 | `pnpm test`（或目标包）+ 对应 `probe:crud-*` ⛁ |
| 库存 / 流水 / 盘点 | `pnpm probe:inventory` ⛁、`pnpm probe:stocktake` ⛁ |
| 金额 / 报表 | `pnpm test:packages`、`pnpm reconcile:check`、`pnpm reconcile` ⛁ |
| 契约 / 端点 / 校验 | `pnpm probe:validation` ⛁、`pnpm typecheck`（含 e2e 漂移段） |
| 迁移 / 表结构 | `pnpm probe:schema` ⛁、空库 `deploy` 演练、快照 diff 为空 |
| 幂等 / 超时 / 预算 | `pnpm probe:idempotency` ⛁、`pnpm probe:idempotency-timeout` ⛁、`pnpm probe:request-budget` ⛁ |
| 前端页面 | 对应 `pnpm e2e:<族>`（复用 dev 环境）、必要时 `pnpm e2e:visual` |
| 发布前 / High 路径 | `pnpm gate:full` ⛁（build → lint → typecheck → 单测 → 12 探针 → drill:backup → reconcile） |

## 7. 人类必须亲自看的（AI 只给 Findings，不给 Approvals）

- **该不该做这个需求**：方向、范围、产品品味。
- **高风险**：金额内核、库存、幂等、auth、迁移、CI/发布脚本。
- **架构演进**：会被其他模块效仿的模式。
- **审阅验证凭据**：命令输出、截图、探针日志、EXPLAIN。**说不出"自动化可能漏什么"时，必须做一次完整人工深审，不许草率批准。**
- 每个合入变更都要有人类承担全责（You Land It, You Own It）。
