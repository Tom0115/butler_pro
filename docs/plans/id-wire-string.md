# 执行方案：id 的 wire 表示统一为十进制字符串（内部与 DB 保持 bigint）

> 交给执行 AI 的作业书。目标：彻底消除 id 在 `number` / `bigint` 之间长期存在的散点转换，同时**不做数据库迁移**。
> 核心结论：**wire（API JSON / 前端状态）一律 string；服务端内部与 DB 一律 bigint；`version` 与分页计数保持 number。**
> 基线：2026-11-24 的 `main`；开工前以当时 HEAD 为准。文中数量是基线快照，允许小幅漂移，但量级应一致。

---

## 0. 硬约束（来自 AGENTS.md，执行 AI 必须遵守）

1. **写代码不写注释**：不写行内注释、块注释、文档注释（`@butler/money-kernel` 与 `server/src/common/utils/search-text.ts` 的既有例外不涉及本任务）。
2. **每个可运行、可验证的单元完成即 commit**；提交前 `pnpm gate` 必须全绿，不允许“没跑 / 没输出”。
3. GUI 自检里的破坏性操作只碰本次会话新建的临时数据；不改 admin 密码。
4. **本方案不改 Prisma schema、不写迁移、不改 DB 列类型**。
5. 当前工作树可能有未提交改动与若干 `docs/plans/*.md`；开工前先确认干净基线，不要把无关改动混进本次提交。
6. 不要把本方案“优化”成 DB int4 或 zod transform；这两条已在第 7 节否决，理由要看完再动手。

---

## 1. 背景与根因

现状是两套 id 表示并存：

- DB / Prisma：39 个 id/FK 列是 `BigInt`（14 张表），另有 1 个非 id 的 `product_code_counters.seq` 也是 BigInt，必须保留。
- 契约 / wire：id 是 `z.number().int().positive().max(Number.MAX_SAFE_INTEGER)`，即 JS number，上限 2^53-1。
- 服务端内部：约定 bigint；入参处约 **166 处 `BigInt(...)`**，出参处约 **83 处 `toWireId/toWireIdOrNull`（21 个文件）**。

问题不在“哪一处又漏了转换”，而在两种表示长期并存：契约层门禁只能扫 schema，扫不到 service；每新增一个字段或接口，都要靠人记得在两端各转一次。number 方案还有一个更糟的属性——漏转换时可能**静默指向另一条记录**（2^53 以上丢精度），而不是报错。

字符串方案要拿到的性质：**漏转换最坏是 500（BigInt 进 JSON 会直接抛），永远不会静默改错行。**

---

## 2. 目标模型（三层，只有三件事）

| 层 | id 类型 | 规则 |
|---|---|---|
| Wire / 契约 / 客户端 | `string` | 规范十进制：无符号、无前导零、1~19 位、≤ `9223372036854775807`；客户端把它当不透明字符串，不解析、不运算 |
| 服务端内部 | `bigint` | Map key、方法入参、跨服务调用、Prisma 查询参数、审计 targetId |
| DB / Prisma | `BigInt` | 不动；容量上限 2^63 |

明确**不改**的东西：

- `version` 仍是 number（DB 是 `Int`，值很小）。
- 分页 `total` / `count` 仍是 number（不是 id，不会到 2^53）。
- 单据号、商品编码等业务码本来就是 string，不要和 id 混为一谈。
- `product_code_counters.seq` 仍是 BigInt（P 码水位来自最长 18 位数字串，可超 2^53，需要精确 BigInt 运算）。

整体形状：**wire string → 服务端入口 `toDbId` → 内部 bigint → DTO 组装 `toWireId` → wire string**。转换点只有两个方向各一个函数，外加 JWT 守卫一次。

---

## 3. 契约层改动（`packages/api-contracts/src/core/number-field.ts`）

把 id 原语从 number 改为 string，**只改这一个文件就能覆盖 101 处 id 字段**：

- `idField()`：规范十进制字符串。
- `optionalIdField()`：`idField().optional()`。
- `nullableIdField()`：`idField().nullable()`。
- `idListField()`：`z.array(idField())`，保留 `.min(1)`、`.max(opts.max)`、末尾按字符串去重；上限仍按去重前长度判。
- `versionField()` / `countField()`：**保持现状**，仍是 number。
- `ID_MAX` 不再用于 id；计数原语若需要上限，用自己的数字常量。
- 错误文案：`ID 须为数字` → `ID 格式不正确`；`ID 超出安全范围` → `ID 超出范围`。
- 去掉 `toWireId` 时代遗留的“id 必须 max(MAX_SAFE_INTEGER)”注释，改写为“wire 是十进制字符串、内部是 bigint”。

格式校验建议：

1. 先匹配规范形态：首位 `1-9`，后续 0-9，总长 1~19。
2. 再做上限比较（19 位可能超过 bigint 上限）：仅在长度 19 时需要比较，或统一用 BigInt 比较（输入已被限制为纯数字，解析安全）。
3. 拒绝 `""`、`"0"`、前导零、正负号、空白、小数、科学计数法。

需要同步改的契约测试：

- `packages/api-contracts/src/tests/number-field.test.ts`：合法/非法边界、前导零、19 位超限、数组去重、optional/nullable。
- `packages/api-contracts/src/tests/field-primitive-guard.test.ts`：该文件现在有一条“主键出参用裸 z.number()”的规则，理由写的是“出参也应有安全上限”。字符串方案下这条理由失效，规则与文案要重写为“id 必须是字符串原语”。
- `packages/api-contracts/src/tests/master-data-category.test.ts`：`parentId` 断言里 `number | null` 的临时类型改成 string。

---

## 4. 服务端改动

### 4.1 唯一编解码模块

保留 `server/src/common/utils/wire-id.ts`，改为：

- `toDbId(wire: string | bigint): bigint`：唯一 string→bigint 入口。再做一次规范校验；不合法抛业务异常（400 类，沿用 `ERR.VALIDATION.FAILED`），**不要抛原生 `SyntaxError`**（会变 500）；内部调用已持有 bigint 时原样返回，避免无意义往返。
- `toWireId(db: bigint): string`：唯一 bigint→string 出口。`String(db)`，不再有“超出安全范围”分支，也不再需要 `ERR.SYSTEM.DATA_CONFLICT`。
- `toWireIdOrNull(db: bigint | null | undefined): string | null`。
- 可选：加 `type WireId = string` / `type DbId = bigint` 两个类型别名，纯类型、零运行时；**不做 branded type**。

### 4.2 JWT：唯一保留的 string→bigint 边界

现状：

- token 的 `sub` 是 string（`user.id.toString()`），符合 JWT 规范，**不改**。
- 守卫把 payload 原样塞进 `req.user`，于是 48 处业务代码写 `BigInt(operator.sub)`。

改为：

- 拆分类型：`JwtClaims`（token 载荷，`sub: string`）与 `AuthUser`（请求用户，`id: bigint`）。
- `JwtAuthGuard` 解码后调用一次 `toDbId(payload.sub)`，把 `AuthUser` 放进 `req.user`。
- 48 处 `operator.sub` → `operator.id`；controller 的 `user.sub` → `user.id`。
- `AuthService.me(userId: bigint)`；登录/改密签发 token 仍用 `user.id.toString()`。

这样“字符串 id 从 token 进来”只在守卫发生一次，业务层不再出现 `sub` 的字符串形态。

### 4.3 入参

- 逐处把 `BigInt(dto.id)` / `BigInt(query.id)` / `BigInt(v)` / `BigInt(n)` 换成 `toDbId(...)`。
- `dto.ids.map(...)`、`Prisma.join(...)`、raw SQL 参数同理。
- 现有 controller 里 `detail(BigInt(dto.id))` 这类写法，原地换成 `toDbId(dto.id)`，不要顺手重构调用链。
- 列表查询里的 `selectedIds` 等字符串数组，先 map 成 bigint 再进 SQL/Prisma。
- Prisma 的 BigInt 列只接受 bigint/number，string 会 typecheck 失败——这就是入参不漏转的静态保障。

### 4.4 出参

- 现有 83 处 `toWireId` / `toWireIdOrNull` 保留，返回类型从 number 自动变 string。
- DTO 组装函数尽量标注返回类型（多数已标注，如 `toProductDto(...): ProductDto`）；这样漏了转换、把 bigint 赋给 string 字段会直接 typecheck 失败。
- 未标注的 mapper 若整条返回链也没有 DTO 类型标注，`tsc` 抓不到；靠服务方法返回类型、单测与 GUI 兜底。漏转的后果是 `JSON.stringify` 抛 TypeError → 500，不会是静默错行。

### 4.5 raw SQL

- `${id}::bigint` 参数 cast **保留**：string 绑定为 text 再显式 cast，语义清晰且安全。
- 查询结果里的 bigint 列（id/FK）照旧交给 `toWireId`。
- `count(*)::bigint` 属于计数，不是 id：保持现状并用 `Number(...)`；不要为了“消灭 bigint”把它改成 `::int`，那是另一件事。
- `product-code.ts` 的 BigInt 水位运算与 `product_code_counters.seq` **完全不动**。

### 4.6 审计与日志

- `operation_logs.target_id` 仍是 bigint（DB 列不变）。
- `detail` 里的 id 快照必须走 `toWireIdOrNull`（分类域已经这么写，保持）；`detail` 只能出现 JSON 原生标量。
- logger ctx 对 bigint 的 `String()` 保留（坑 154 仍有效：bigint 直接进 ctx 会让 `JSON.stringify` 抛，日志降级后明细全丢）。

### 4.7 Map key

- 内部统一 bigint key；现有 `String(r.id)` 的 Map key（`product-batch`、`archive-write`、`product-db`、`batch-delete-guarded` 等）可以改成 bigint key，减少一次字符串化再比。
- 不要改成 string key：字典序会引出 `"10" < "9"` 一类错误。

### 4.8 类型面清场

- 把所有“既收 number 又收 bigint”的 id 形参收窄成 bigint：如 `product-reference.ts` 的 `brandId/unitId/categoryId: number | bigint`、`inventory.service.ts` 的 `ReadonlyArray<number | bigint>`、`product-insert.ts` / `product-shared.ts` 的 `number | bigint`。
- id 相等比较直接 `===`（两边都是 bigint），删掉 `BigInt(a) === BigInt(b)` 这类往返（如 `product-update-patch.ts`）。
- 行类型、局部类型里的 `bigint` 保留；只有 wire 边界是 string。

---

## 5. 客户端改动

契约类型自动传播，剩余是显式标注与少数交互细节：

1. 约 **97 处** `id: number` / `id?: number` / `id: number | null` 标注改成 `string`（`MasterDataPage`、`CategoryCascader`、商品/分类/品牌/单位/销售页、`product-suggest` 等）。
2. **7 处 `id: 0` 新建哨兵**改成 `id: ''`（或 `null`）；对应判断 `values.id === 0` 改为 `!values.id`。不能保留 0，否则新增/编辑语义会混。
3. **8 处 `Number(route.params.id)`** 直接删掉 `Number()`：路由参数本身就是字符串。
4. `CategoryCascader`：路径类型 `number[]` → `string[]`；去掉 `Number(v)`；`===` 对字符串天然正确。
5. `ProTable`：`resolveKeyForm` 里“缓存找不到就把数字串还原成 number”的兜底**必须去掉**。否则跨页勾选后，选中值会从 string 变回 number 发给接口。ProTable 内部 rowKey 本来就是 `String(...)`，字符串 id 可直接使用。
6. Naive UI 的 Select / Cascader 的 value 支持字符串，无需额外适配；如遇只收 number 的第三方组件，优先换用法，不要转 number。
7. E2E：大量 `.id` 是透传，不受影响；需要改少量显式 `number[]`（如 `e2e/visual/visual-fixtures.ts` 的 `saleIds`）与 `Number(r.data.id)`（unit-rules）。

客户端护栏（人能记住的部分交给 tsc）：

- id 不做加减、排序、`Number()`、`parseInt()`。
- 不把 id 当数组下标。
- 不根据 id 大小做业务判断。

---

## 6. 门禁（防复发）

1. **契约门禁** `scripts/check-id-field.mjs`（已存在）：id/version 字段必须走原语；补一条禁止 `z.coerce.number()` 冒充 id。
2. **服务端门禁** 新增 `scripts/check-wire-id.mjs`：
   - `server/src/**`（排除 `generated`）里，`BigInt(` 只允许出现在 `wire-id.ts`；命中其他文件即红。
   - 禁止 `Number(` / `parseInt(` 作用在 `.id` 或 `*Id` 变量上；`Number(total)`、金额/数量转换不误伤。
   - allowlist：`product-code.ts`（P 码水位）、必要的计数器测试。
   - 接入根 `pnpm lint` 链（放在 `check-id-field.mjs` 之后）。
3. **客户端门禁**：禁止 `Number(route.params` 与 `parseInt(`；再对“含 id 的行里出现 `Number(`”做一条提示性规则。不做 AST，正则足够。
4. **类型门禁**：DTO 组装函数标注 DTO 返回类型；请求 DTO 是 string、Prisma 要 bigint，漏转会 typecheck 失败。这是零成本、最有效的一层。

---

## 7. 被否决的方案（执行 AI 不要自行改方向）

### 7.1 DB id 改成 int4

- 要改 39 个 id/FK 列 + 全部序列，写迁移、锁表、过 preflight。
- 上限 2^31：单店 ERP 眼下够用，但这是把“wire 上限 2^53”换成一个更小的硬上限，不是消除问题。
- 字符串方案不改 DB、无迁移、上限 2^63，且客户端从一开始就拿不到不安全数字。

### 7.2 在 zod schema 层直接 `transform(BigInt)`

入参方向技术上可行：`ZodValidationPipe` 返回 `result.data`（z.output），service 确实能直接拿 bigint。但本仓库有三处硬阻塞：

1. **同一份 id 原语同时服务入参与出参**（101 处）。一 transform，所有响应 DTO 的 `z.infer` 都变 bigint，客户端状态、表单模型、ProTable 行数据全变 bigint。必须拆 `wireIdField` / `requestIdField` 两套，并逐 schema 分类请求/响应/共享——比现在多一套原语和一次全量分类。
2. **客户端把同一份 schema 用于出参校验，并把 output 发出去**：`client/src/api/define-api.ts` 的 `parseBody` 是 `safeParse(body) → return result.data → axios`；transform 后 `result.data.id` 是 BigInt，axios `JSON.stringify` 直接抛 `Do not know how to serialize a BigInt`。要修就得改全局请求路径：发送原始 input（丢掉 `.default()` 归一，所有接口行为变化），或加全局 BigInt→string serializer（隐式魔法）。
3. **出参方向 zod 根本帮不上忙**：服务端没有任何 response schema parse；`JSON.stringify` 发生在 Nest/Express 序列化时，早于任何 zod。bigint 进 JSON 直接抛，zod 无法把它变成可序列化值。

附带问题：请求 DTO 变 bigint 后，任何把 DTO 塞进 `operation_logs.detail` / logger ctx 的代码都会踩坑 154；`InferBody = z.input` 与 `InferResponse = z.output` 的刻意区分也会被 transform 打乱语义。

结论：schema 层只负责“wire 形状 = 字符串”的校验；转换放在 service 入口与 DTO 组装两个真实边界。

### 7.3 全局 `BigInt.prototype.toJSON` / ResponseInterceptor 深扫

- 能减少 83 处出参转换，但把类型信息抹掉：DTO 声明 string、运行时却是 bigint，靠隐式序列化兜底。
- 全局改原型或逐响应深扫都是隐式契约；本仓库已有 `toWireId` 显式约定和门禁文化，继续用显式转换更可控。

---

## 8. 提交切片（每个 commit 都要能过 `pnpm gate`）

wire 格式是原子契约，契约一翻，服务端与客户端会同时 typecheck 失败，无法按域拆成多个绿 commit。建议三个提交：

1. **编解码准备（不翻契约，绿）**
   - `wire-id.ts` 增加 `toDbId`，补单测；`toWireId` **保持旧签名（返回 number）不动**。
   - JWT 守卫改为一次 `toDbId(payload.sub)`，`sub` → `id`（48 处），`AuthUser.id` 为 bigint。
   - 此步不碰契约、不碰出参，`pnpm gate` 应绿。

2. **原子切换（大 commit，必须全绿）**
   - 契约 id 原语 → 字符串 + 契约测试。
   - 服务端所有 `BigInt(...)` → `toDbId(...)`；出参继续 `toWireId`。
   - 客户端类型、哨兵、路由参数、Cascader、ProTable 兜底。
   - E2E 显式 number 断言。
   - 跑 `pnpm gate`、`pnpm test:packages`、`pnpm test:client`。

3. **门禁与文档（绿）**
   - 新增 `scripts/check-wire-id.mjs`，接入 `pnpm lint`。
   - 更新 `docs/conventions/backend.md` 第 265 条（整段重写：wire string / 内部 bigint / 唯一 codec / JWT 边界）。
   - `docs/conventions/frontend.md` 补“id 是不透明字符串”。
   - `docs/pitfalls-index.md` 补一行本坑。

如果执行环境允许短暂非绿的分支中间提交，也应在合并前 squash 成上述粒度；不要留下“契约已翻、服务端未改”的可发布状态。

---

## 9. 验收

### 9.1 命令

```bash
pnpm gate
pnpm test:packages
pnpm test:client
pnpm gate:full
```

### 9.2 真库大 id 探针（必做，推荐新增 `server/scripts/wire-id-probe.ts` 并挂 `probe:wire-id`）

1. 在 dev 库直接 SQL 插入一条临时客户，显式 id 设为 `9223372036854775800`（> 2^53）。
2. 通过接口分页/详情读回，断言 id 是**精确字符串**，不是 number、没有被舍入。
3. 用该 id 走一次 update 和 delete，断言命中的是同一条记录。
4. 清理这条临时记录（只碰本次新建的数据）。
5. 另外断言：正常自增 id 的响应也是字符串；`version` 仍是 number。

这一条同时证明：无精度丢失、入参能转、出参是 string。

### 9.3 反例

手工发一个 `id: 123`（number）的请求，应得 400 校验错误，而不是 500 或静默成功。

### 9.4 GUI 自检

登录、商品列表/详情/编辑、客户增改删、销售开单/退货、库存调整、分类级联选择、ProTable 跨页勾选后批量操作、操作日志翻页。重点看：

- 详情/编辑页从路由参数取 id 正常；
- 分类级联选中/回显正常；
- 批量勾选跨页后提交的 ids 数量与选中数一致；
- DevTools 里响应 id 是 JSON string（带引号），version 是 number。

---

## 10. 风险与回滚

| 风险 | 处置 |
|---|---|
| 破坏性 wire 变更 | 所有消费方都在仓内（client + e2e）；服务端与客户端必须同版本一起发布，不能只滚动一端 |
| 客户端漏 `Number()` 导致重新引入精度问题 | tsc + 客户端门禁 + 手工扫 `Number(route.params` / `parseInt`；大 id 探针覆盖 |
| ProTable 跨页选择把 string 变回 number | 删掉 `resolveKeyForm` 的数字兜底，GUI 验证跨页批量 |
| 第三方组件只接受 number value | 优先换用法；确需适配时在组件边界处理，不把 number 带进业务状态 |
| 请求 DTO 的 bigint 混进 JSON | 本方案请求 DTO 里没有 bigint；若未来加 transform，必须同时解决 audit/logger |
| 回滚 | 单 commit revert 即可；DB 未改，无数据回滚成本 |

---

## 11. 开工前核对清单（基线快照）

```bash
# 契约 id 原语
grep -rn "idField()" packages/api-contracts/src --include="*.ts" | grep -v tests | wc -l        # ≈ 62
grep -rn "nullableIdField()\|optionalIdField()\|idListField(" packages/api-contracts/src --include="*.ts" | grep -v tests | wc -l  # ≈ 39

# 服务端
grep -rn "toWireId" server/src --include="*.ts" | grep -v generated | grep -v "\.test\.ts" | grep -v "wire-id.ts" | wc -l  # ≈ 83
grep -rn "BigInt(" server/src --include="*.ts" | grep -v generated | grep -v "\.test\.ts" | wc -l                          # ≈ 166
grep -rn "operator.sub" server/src --include="*.ts" | grep -v generated | grep -v "\.test\.ts" | wc -l                    # ≈ 48

# 客户端
grep -rn "id: number\|id?: number\|id: number | null" client/src --include="*.ts" --include="*.vue" | wc -l  # ≈ 97
grep -rn "id: 0," client/src --include="*.ts" --include="*.vue" | wc -l                                      # ≈ 7
grep -rn "Number(route.params" client/src | wc -l                                                            # ≈ 8
```

DB 侧只读核对（不要改）：

```sql
SELECT table_name, column_name FROM information_schema.columns
WHERE table_schema = 'public' AND data_type = 'bigint'
ORDER BY table_name, ordinal_position;
-- 期望 40 列：39 个 id/FK + product_code_counters.seq
```

---

## 12. 一句话交接

**wire 用 string，内部用 bigint，DB 不动；string→bigint 只在 service 入口和 JWT 守卫，bigint→string 只在 DTO 组装；用 tsc + 两个 check 脚本把这两条边界钉死。**
