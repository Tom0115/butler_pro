# 执行方案：登录极简化（删 mustChangePassword 全链路 / 弱口令名单 / 角色表，密码策略收窄）

> 交给执行 AI 的作业书。2026-11-22 用户拍板「多账号极简」：登录 = 账号 + 密码 + 7 天 token，其余外围全删。
> 设计定案：**删** must_change_password 全链路（DB 列 / seed 标记 / 重置标记 / 登录弱口令标记 / 登录重定向 / 改密页提示）、WEAK_PASSWORDS 名单与登录侧检查、roles 表 + users.role_id、新密码的最小长度与非纯数字规则；**留** tokenVersion（改密/停用即踢下线）、账号兜底两条（不能停用自己 / 不能停用最后一个启用账号）、JWT 7 天、LOGIN 日志、seed 初始密码 admin123456；**新密码策略只剩** 非空 + ≤72 字节（bcrypt 物理上限）。
> 改密执行（第 5 节）：admin 密码 123456 → 12345678，用户 2026-11-22 明确授权，仅此一次。

## 0. 硬约束

1. **写代码不写注释**（用户铁律）；既有注释随删除对象一并删，唯 `password-policy.ts` 的 72 字节说明注释**原样保留**（防后人误删上限）。
2. 只改本方案列出的内容；行号允许漂移，判据以第 6 节 grep 清零为准。
3. 迁移走 `docs/conventions/database.md` 全流程（create-only → 改名 → 删 5 条 trgm 误报 → deploy → 三条验收）；本迁移全部语句 Prisma schema 可表达，**登记册零改动**。
4. 禁止 `as any`、禁止绕过类型兜底；typecheck 报漏改即改。
5. 两个 commit（第 4 节）；提交前跑绿命令并贴关键输出，"没跑 / 没输出"不算过。
6. 顺序不可乱：**代码+迁移先落地 → 再执行改密 → 再跑 e2e**（e2e 密码改为 12345678 后、实际改密前跑必红）。
7. GUI/接口自检的破坏性操作只碰本次自建数据（用户约束）。

## 1. api-contracts（`packages/api-contracts/src/`）

### 1.1 `core/password-policy.ts` 重写

- 删：`PASSWORD_MIN_LENGTH`、`WEAK_PASSWORDS`、文件头旧策略注释、WEAK 注释、新密码规则注释。
- 留：`PASSWORD_MAX_BYTES = 72`、`byteLength`、其上方 bcrypt 72 字节注释（原样）。
- `newPasswordSchema` 收窄为：`z.string().min(1, '请输入密码').refine((v) => byteLength(v) <= PASSWORD_MAX_BYTES, '密码最长 72 字节（1 个汉字占 3 字节）')`。

### 1.2 `auth.ts`

- `UserInfoSchema` 删 `role`、`mustChangePassword` 两字段（剩 id/username/name）。
- `ChangePasswordSchema` 内 newPassword 上方旧策略注释行删除。

### 1.3 `system.ts`

- `UserDtoSchema` 删 `roleId`、`roleName`、`mustChangePassword`。
- `UserCreateSchema` / `UserUpdateSchema` 各删 `roleId`。
- 删 `RoleOptionSchema` + `RoleOption` 类型 + `systemContracts.roleOptions` 端点项。

### 1.4 测试

- `tests/password-policy.test.ts` 重写：空串拒绝；`'123456'`、`'12345678'`、`'abc'`（短混合）接受；72/73 字节边界、汉字 3 字节折算、超长中文报错文案（沿用原断言口径）。
- `tests/validation-messages.test.ts`：`UserCreateSchema.safeParse` 用例删 `roleId: 1,`。
- `tests/field-primitive-guard.test.ts`：负向守护正则里删 `roleId` 项（schema 已无此字段）。

## 2. 数据库

### 2.1 `server/prisma/schema/system.prisma`

- 删 `model Role` 整段。
- `model User` 删 `roleId`、`role`、`mustChangePassword` 三行与 `@@index([roleId])`。

### 2.2 迁移（下一个序号 `20261122000070_auth_simplify`）

```bash
cd server
pnpm exec prisma migrate dev --create-only --name auth_simplify
# 改名到 prisma/migrations/20261122000070_auth_simplify
# 人工审查 SQL：应为 DROP INDEX users_role_id_idx、DROP CONSTRAINT users_role_id_fkey、
#   DROP COLUMN role_id / must_change_password、DROP TABLE roles（FK 先于 DROP TABLE）
# 删掉头部恒有的 5 条 trgm DROP INDEX 误报，然后：
pnpm exec prisma migrate deploy
```

验收三条（`database.md` 第五节）：`migrate status` 绿；`vfy` 空库 deploy 成功；`db-snapshot.sql` diff 为空。`users_username_lower_key` 表达式索引不受影响。

## 3. server 与 client

### 3.1 `server/src/modules/auth/auth.service.ts`

- import 删 `WEAK_PASSWORDS`。
- `login()`：删 44-54 行弱口令块（`const weak = …` 起整段）；`findFirst` 的 `include: { role: true }` 删；72 行改 `user: this.toUserInfo(user)`。
- `changePassword()`：update data 删 `mustChangePassword: false`；`include: { role: true }` 删。
- `toUserInfo()`：参数收窄为 `{ id, username, name }`，删第二参，返回 `{ id, username, name }`。`tokenVersion` 自增逻辑**不动**。

### 3.2 `server/src/modules/system/user.service.ts`

- `UserStatusRow` / `UserListRow` 删 `roleId` / `roleName` / `mustChangePassword`。
- `list()` SQL：删 `JOIN roles`、role 相关 SELECT 列；`toDto` 调用同步瘦。
- 删 `roleOptions()` 方法。
- `create()` / `update()`：删 `roleId` 读写与 `include: { role: true }`；operation_logs detail 删 `role` 键（before/after 都删）。
- `resetPassword()`：删 `mustChangePassword: true`。
- `toggleStatus()`：RETURNING 删 role 子查询与 `must_change_password` 列。
- `toDto()`：参数与返回同步瘦（id/username/name/status/lastLoginAt/remark/createdAt）。

### 3.3 `server/src/modules/system/system.controller.ts`

删 `roleOptions()` handler。

### 3.4 `server/prisma/seed.ts`

删两个 role upsert、`adminRole` 查询、`roleId`、`mustChangePassword: true`；console.log 改为不含"首登须改密"的等义文案。**admin 初始密码 `admin123456` 不动**（用户约束：仅全新建库 seed 生效）。

### 3.5 client（`client/src/`）

- `pages/Login.vue:27` → `void router.replace('/');`
- `pages/ChangePassword.vue`：删 74-80 行 `v-if="user?.mustChangePassword"` 的警告 `<p>` 块。
- `pages/system/User.vue`：删 `roleQuery` / `roleOptions` computed、角色列 `{ key: 'roleName', … }`、editing 初始化与编辑回填里的 `roleId`。
- `pages/system/UserEditModal.vue`：删 `roleId`（模型类型/初始值/编辑同步/create+update 提交）、`roleQuery` / `roleOptions` / `roleRule`、角色表单项整块。
- `api/system.ts`：删 `roleOptions` 行。

### 3.6 e2e（8 个 `e2e/*/auth.setup.ts` + pro-table）

- 8 个 setup（brand-rules / category-rules / pos-tax / return-flow / sale-search / unit-rules / visual / write-paths）：密码 fill `'123456'` → `'12345678'`；删"弱口令强制改密（坑 99）"注释行；`waitForURL` 判据**保留**（防抖动）。
- `e2e/pro-table.spec.ts:33`：mock user 删 `mustChangePassword: false,`。

## 4. 文档回写（并入 commit 1）

- `docs/conventions/backend.md:20` 密码策略 bullet 重写：唯一事实源 `password-policy.ts`——新设密码非空 + ≤72 字节（bcrypt 上限）；登录侧只校验非空。
- `docs/REQUIREMENTS.md`：2.1 节重写（无角色表，兜底两条）；第 5 节 users 行删 `role_id` / `must_change_password`、删 roles 表行（177）；决策记录新增 2026-11-22 条目（历史条目不动）。
- `AGENTS.md` 铁律 12 重写：无权限码——登录即用全部功能（无角色表）；不可逆动作靠 operation_logs 留痕；账号侧两条兜底——不能停用自己、不能停用最后一个启用账号。
- `docs/pitfalls-index.md`：删 99 行（弱口令强制改密特性已删，全文已在 archive）。

## 5. 改密执行（commit 1 验证通过后，运行时动作）

1. dev PG（docker `butler-postgres`）+ `pnpm dev` 起服务（端口 3300）。
2. `POST /api/auth/login` `{"username":"admin","password":"123456"}` → 取 `data.token`。
3. `POST /api/auth/change-password`（Bearer token）`{"oldPassword":"123456","newPassword":"12345678"}` → 断言 `success: true`。
4. 用新密码重登一次 + `/auth/me` 验 token 有效（旧 token 应已失效，tokenVersion 自增）。
5. `AGENTS.md` 用户约束里密码记录更新为 `12345678`（注明 2026-11-22 用户授权改）→ **commit 2**（仅此一行文档）。
6. `pnpm e2e:unit-rules` 全绿（验证 setup 新密码链路）。

## 6. 验收

1. 残留清零 grep（generated / dist / docs/archive 除外，应为空）：
   `WEAK_PASSWORDS`、`PASSWORD_MIN_LENGTH`、`mustChangePassword`、`must_change_password`、`RoleOption`、`roleOptions`、`roleName`、用户域 `roleId`。
2. `pnpm gate:full` 全绿（含 contracts build / prisma generate / lint / typecheck / test:packages / 全 probe——probe:schema 兜登记册与真库一致），贴关键输出。
3. 迁移三条验收全绿（2.2 节）。
4. GUI 自检：登录 admin 无重定向直达首页；用户管理页无角色列；新建账号表单无岗位下拉；重置密码后无强制改密提示；个人中心改密可用。
5. `git show --stat`：commit 1 覆盖 1-4 节全部文件，commit 2 仅 AGENTS.md 一行。

## 7. 风险

- **迁移不可逆**：drop 列/表数据不恢复；gate:full 含 `drill:backup` 兜底。用户已拍板删角色与强制改密。
- **e2e 时序**：改密前跑 e2e 必红（新密码未生效）——严格按第 5 节顺序。
- **tokenVersion 保留**：改密瞬间所有已登录端（含 e2e storageState）失效；playwright setup 每次重登，无残留。
- 最易错点：①user.service 的 SQL 列与 TS 类型两处要同步瘦，漏一处 runtime 才炸（typecheck 不兜 SQL 字符串）——靠 GUI 自检第 4 条兜；②seed console.log 别带"首登须改密"旧话；③迁移里 FK 删除必须先于 DROP TABLE（人工审查点）。
