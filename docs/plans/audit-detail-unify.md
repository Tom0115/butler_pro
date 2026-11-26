# 执行方案：审计 detail 全仓对齐——三类两形 + 基线快照单源

> 交给执行 AI 的作业书，4 个 commit，风险低→高。审计基线（2026-11-23 盘点）：**正确性维度已收口**（同事务、不吞错、check-crud AUDIT_TX 在册、坑 183/154 教训落地），本方案只对齐 **detail 的内容形状**——现状五处分叉：①brand/unit/customer/ensure 四处 create 无基线快照（建档后一旦改动/删除，增量链没有起点，坑 171 在 create 侧的对应物）；②档案类单删快照只有 `{name,status}` 两字段（客户 11 个业务字段硬删后审计是唯一残骸）；③update 增量两种键形并存（customer/user/product 是 `{changed,before,after}` 对象对；brand/unit 是 `before/after/statusBefore/statusAfter/remarkBefore/remarkAfter` 扁平键对）；④user create 只有 `{username,name}` 部分快照；⑤category create/delete detail 不含 name 自身（只在 targetDesc）。
> 前端已核实零键名耦合：Log.vue 把 detail 当服务端预览文本渲染（LOG_DETAIL_PREVIEW_MAX=4000 裁剪），键名收编不碎前端。历史日志**不回填**（operation_logs 只增不改铁律），仅新日志走新形。

## 0. 硬约束

1. **写代码不写注释**；不动事务形状/锁序/审计同事务（那些刚收口完），只动 detail 的内容与快照来源。
2. 一步一 commit，提交前 `pnpm gate` 绿；涉域跑对应 `probe:crud-*`。
3. **口令红线**：任何 detail 永不落口令明文/哈希/token（user/auth 域快照字段白名单制）。
4. 历史日志形状不迁移、不回填。

## 1. 最佳实践：审计 detail「三类两形」（将写入 backend.md，修订即重写）

按**对象生命周期**分三类，每类固定 detail 形态：

**R1 档案类（brand/unit/customer/category——硬删除）＝基线快照形**
- create：`detail: { snapshot: xAuditSnapshot(row) }`——全业务字段基线，回溯链的起点；
- 单删：`detail: { snapshot: xAuditSnapshot(before) }`（锁读行直接喂同一 helper）；
- update：`detail: { changed, before, after }`——changed 为字段名数组，before/after 为对象（**全仓唯一键形**）；
- 批删 candidates 保持紧凑 `{id,name}`（坑 171 先例：200 行不扛全量）。
- 理由：删除后表里没了，审计是唯一残骸；create/delete 共用同一 helper，快照形状变更一处改。

**R2 单据类（sale/sale-return/adjust/import——软状态机、明细长存）＝摘要迁移形**
- create：摘要（金额/行数/业务键），**永不复制明细**——单据本体就是记录；
- update/cancel/invoice：`before/after` 状态摘要 + 冲正计数（reversedLines 等）。
- **现状已合规，本方案零改动。**

**R3 账号类（user/auth——敏感）＝脱敏快照形**
- create/update：业务字段快照（username/name/remark/status），**字段白名单**、永不含 passwordHash/tokenVersion；
- 改密类（resetPassword/changePassword）：**detail 留空是合法形状**（动作本身就是记录，凭据材料零落盘）——不是遗漏，规范点名。

**R4 键名封闭**：detail 顶层键只许 `snapshot / changed / before / after / count / ids / skipped / reason` + 域内业务摘要键（totalAmount 等）；新键须先登记规范。

**R5 大小护栏**：行级快照 = helper 固定字段集；批量 detail 随行数线性可接受（列表侧已有 4000 字符预览裁剪，写入侧不加字节硬上限）。

**R6 不变量（已有，重申不动）**：同事务、不吞错、bigint 先 `String()`（坑 154）、异常明细进 ctx 不进 msg；豁免 = login/login_failed（事务外尽力而为）+ 纯读。

## 2. 现状盘点 → 动作映射

| 域.动作 | 现状 | 动作 |
|---|---|---|
| product 全部 / sale / return / adjust / import | 快照/增量/摘要/candidates | ✅ 金标准，零改动 |
| customer create / ensure | 无 detail | 补 `{snapshot: customerAuditSnapshot(row)}`（ensure 同形，随手建也是建档基线） |
| customer 单删 | `{name,status}`（archive-write） | spec 增 snapshot 回调，传 11 字段快照 |
| customer update / batch×2 | `{changed,before,after}` / 批量形 | ✅ 不动 |
| brand create | 无 detail | 补 `{snapshot: brandAuditSnapshot(row)}` |
| brand 单删 | `{name,status}` | 接 snapshot 回调（name/remark/status 3 字段） |
| brand update | 扁平键对 | **收编**为 `{changed,before,after}` |
| unit（create/单删/update） | 同 brand | 同 brand 三步 |
| category create / 单删 | 无 name 键 | create 补 `name`；delete 补 `name`（sortOrder 已在 create 侧，delete 锁读行已含） |
| user create | `{username,name}` | 补全为 `{username,name,remark}`（status 建档恒 enabled，不记） |
| user resetPassword / auth changePassword | 无 detail | ✅ R3 合法空，规范点名即收案 |
| login / login_failed | 空 / `{reason}` | ✅ 豁免不动 |

## 3. Commit 划分

**C1 refactor(customer)+test**：新增 `modules/customer/customer-audit.ts` 的 `customerAuditSnapshot`（11 业务字段：name/status/contact/phone/address/email/wechat/taxNo/bankName/bankAccount/remark——id 不进快照，targetId 已有）；create/ensure 补 `{snapshot}`；单删经 archive-write（见 C2 机制，本 commit 先给 archive-write 加**可选** `snapshot?: (before) => detail` 回调、默认回落 `{name,status}`，customer 侧启用并扩 `loadBefore` select 全列）；`customer.advanced.test.ts` 补 create/ensure/delete 三条 detail 断言。

**C2 refactor(master-data)+test**：brand/unit 各自 `xAuditSnapshot`（name/status/remark）；两域 create 补 `{snapshot}`、单删接回调；**update 键形收编**为 `{changed,before,after}`（brand/unit service test 同步断言新形）。

**C3 refactor(system,category)+test**：user create detail 补 remark；category create/delete 补 name（delete 顺带 sortOrder）；对应 test 断言。

**C4 chore(docs,guard)**：backend.md 审计段（119 行段后）重写并入 R1-R6（「三类两形」替代现行散述）；`docs/pitfalls-index.md` 后端组顶部补 **202**；check-crud 给 brand/unit/customer 的 `create` 方法钉 `[/AuditSnapshot\(/, 'create 审计必须带基线快照']`，红转绿对照入验收。

## 4. 验收（C4 后一次跑全）

1. grep 三域 create 方法体均含 `AuditSnapshot(`；brand/unit update 方法体含 `changed`。
2. `pnpm --filter @butler/server test` 全绿（新增 detail 断言全过），贴关键输出。
3. `pnpm gate:full`（含 probe:crud-customer / probe:crud-product / reconcile——detail 只进日志不进业务表，恒等式不应有任何变化）。
4. check-crud 红转绿：临时删 customer create 的快照调用 → 必红，改回。
5. `git show --stat` 逐 commit 与第 3 节一致。
6. GUI 抽查（可选）：系统-操作日志列表，新建一个客户后看新日志 detail 含 11 字段快照、预览正常裁剪。

## 5. 风险与回滚

最易错点：①C1 的 archive-write 回调是**可选**参数，brand/unit 未接入前行为不变（默认回落旧形），两 commit 解耦；②键形收编后旧日志仍是旧形——前端只做预览渲染（已核实零键名耦合），日志列表新旧混排仅展示差异；③快照 helper 字段集漏列（customer 11 字段以 `toData` 的键集为准逐一核对，判据：与 CustomerSaveSchema 业务字段一一对应）；④category 在咨询锁事务内补键，零额外 SQL（before 锁读行已含字段）。回滚 = 逐步 `git revert`；C1/C2 依赖（回调机制先行），C3/C4 独立。

## 6. 明确不做

不改单据类（已合规）；不记口令任何形态；不回填历史日志；批删 candidates 不扩全量；不动事务/锁序/审计同事务（昨天刚收口）；不建审计中间表或异步化（operation_logs 只增不改铁律）。
