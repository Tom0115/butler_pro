# 执行方案：customer update 守护钉死 + 增量审计三域单源

> 交给执行 AI（flash）的作业书，4 个 commit，风险低→中。来源：2026-11-24 生产级评审——update 的逻辑与并发**无 bug**（真库 32 项补充验证全过、`probe:crud-customer` PASS、单测 33/33、gate 0），但内存变异实测三处守护钉不住：①删「改名重算 `nameNorm`」行 → 33/33 假绿；②审计 `before` 记成 `after` 的值 → 假绿；③`contact !== undefined` 三目折平成 `??` → 假绿。另有三条 Nit：`changedFields` 经事务闭包外 `let` 传递（brand/unit 都从事务结果推导）、审计增量循环三域各一份、`BigInt(dto.id)` 算三次 + 三态合并两种写法。
> **本方案不改任何行为**：全部是行为等价重构 + 测试/探针新增，无迁移、无契约变更、无锁序/事务形状改动。

## 0. 硬约束

1. **写代码不写注释**（`//`、`/** */` 皆不写；仅 `@butler/money-kernel` 与 `search-text.ts` 的既有函数注释不动，本方案不涉）。
2. 一步一 commit，提交前该 commit 的验证命令全绿并**贴关键输出**；`pnpm lint && pnpm typecheck` 每个 commit 都跑。
3. **变异验证强制**（REVIEW.md §0）：C3 新增的断言必须「临时弄坏源码 → 变红 → 恢复 → 变绿」，红不了的断言不许合入。变异用临时改源码的方式（改完立即恢复），不许留在工作区。
4. 不动 `withWriteTx` / `updateWithCas` / 审计同事务 / `check-crud` 在册结构（`updateWithCas(`、`{ tx }`、WRITE_TX 全保留）。

## 1. 现状锚点（改前先核对行号）

| 位置 | 现状 |
|---|---|
| `server/src/modules/customer/customer.service.ts:253-318` | update：外层 `let changedFields`（254）、`BigInt(dto.id)` ×3（261/263/291）、`next.nameNorm = normalizeForDup(dto.name ?? b.name)`（274）、三态合并两种写法（278-280）、审计快照循环（296-301） |
| `server/src/modules/product/master-data/master-data-brand.service.ts:168-176` | 同款循环：`changedFields = BRAND_UPDATE_FIELDS.filter((k) => k in patch)` + beforeSnap/afterSnap |
| `server/src/modules/product/master-data/master-data-unit.service.ts:142-149` | 同款循环（UNIT 版） |
| `server/src/common/crud/cas.ts` | CAS 内核，本方案在此新增 `casAuditDetail` 导出 |
| `server/src/modules/customer/customer.advanced.test.ts:547-565` | 「name 变更」用例，已捕获 `captured.data`，只断言了 searchToken/changed |
| `server/scripts/crud-customer-probe.ts` | 并发改名段 select 只有 `{ name, version }`；无改名撞名用例 |

## 2. 修复设计（最佳实践口径）

**D1 `changedFields` 从事务结果推导（对齐 brand/unit）**：正确性不该依赖「回调先赋值、审计后读取」的调用顺序，而应从返回值推导——`updateWithCas` 的 `outcome.patch` 就是本次真写入的键集。buildPatch 内的比对列表降为局部变量，只负责构造 patch；审计处的 changed 用 `CUSTOMER_UPDATE_FIELDS.filter((key) => key in patch)`（patch 里的业务键 ⇔ 真变字段，派生键 nameNorm/searchToken 不在 CUSTOMER_UPDATE_FIELDS 内，过滤结果与现状逐键相等，顺序同源）。

**D2 终态三变量 + 统一 `!== undefined` 风格**：nameNorm/searchToken 共用一次算好的终态（`name/contact/phone`），消除「name 用 `??`、contact/phone 用三目」的双写法。`??` 对 name 恰好等价（name 非 null），但三目是三态语义的显式形式，统一成它；顺带 `Object.assign(next, { [key]: dto[key] })` 简化为 `next[key] = dto[key]`（`next` 是 `Record<string, unknown>`，直接赋值合法）。`BigInt(dto.id)` 方法开头取一次。

**D3 `casAuditDetail` 抽取到 CAS 内核**：增量审计 `{changed,before,after}` 的组装循环三域逐字符相同（坑 94「第二份实现 = 加字段必漏一处」的现役风险），收口 `common/crud/cas.ts`——它消费的就是 `updateWithCas` 的 outcome，与 CAS 同域。签名收 `object`，内部一次 cast，调用侧不再出现 `(before as unknown as Record<string, unknown>)` 长转译。三域调用处改为 `detail: casAuditDetail(before, row, changedFields)`，detail 形状不变（仍是三类两形规范的 `{changed,before,after}`，历史日志不受影响）。

**D4 测试钉死三处守护 + 补 NOT_FOUND**：变异红不了的根因是断言缺口，不是守护弱。四条断言一一对应：
- nameNorm：改名用例补 `captured.data.nameNorm === normalizeForDup('新名')`；
- 审计 before：多字段变更用例 `deepEqual` 整个 `detail`（changed/before/after 三件套，键序无关）；
- 三态：`contact: null` 清空用例断言 `data.contact === null` 且 searchToken 去旧联系人、留未变电话；
- NOT_FOUND：`findUnique → null` → `CUSTOMER_NOT_FOUND`（loadBefore 与 reload 共用 stub，首个断言在 assertCasVersion 处触发）。

**D5 探针补真库断言**：并发改名段 `after` select 加 `nameNorm: true`，断言 `after.nameNorm === normalizeForDup(winner)`（`normalizeForDup` 探针已 import）；新增「改名撞名」段——临时客户 B 存在时，A 以当前 version 改成 B 名 → `CUSTOMER_EXISTS`、A 行不变，清理 `operation_logs` + 客户（沿用探针既有清理式）。

## 3. 目标代码形状

`customer.service.ts` update（C1 后；C2 仅改 detail 一行）：

```ts
async update(dto: CustomerUpdateDto, operator: JwtUserPayload): Promise<CustomerDto> {
  const id = BigInt(dto.id);
  return withWriteTx(
    this.prisma,
    { unique: { code: ERR.CUSTOMER.EXISTS, message: CUSTOMER_DUP_UPDATE_MESSAGE }, context: 'customerUpdate' },
    async (tx) => {
      const outcome = await updateWithCas({
        domain: CUSTOMER_CAS,
        id,
        expectedVersion: dto.version,
        loadBefore: () => tx.customer.findUnique({ where: { id }, select: CUSTOMER_SELECT }),
        buildPatch: (b) => {
          const changedFields = CUSTOMER_UPDATE_FIELDS.filter(
            (key) => dto[key] !== undefined && dto[key] !== b[key],
          );
          if (changedFields.length === 0) return {};
          const next: Record<string, unknown> = {};
          for (const key of changedFields) {
            next[key] = dto[key];
          }
          if (changedFields.includes('name') || changedFields.includes('contact') || changedFields.includes('phone')) {
            const name = dto.name !== undefined ? dto.name : b.name;
            const contact = dto.contact !== undefined ? dto.contact : b.contact;
            const phone = dto.phone !== undefined ? dto.phone : b.phone;
            if (changedFields.includes('name')) next.nameNorm = normalizeForDup(name);
            next.searchToken = buildCustomerSearchText({ name, contact, phone });
          }
          return next;
        },
        update: (where, data) =>
          tx.customer.updateManyAndReturn({
            where,
            data: data as Prisma.CustomerUpdateManyMutationInput,
            select: CUSTOMER_SELECT,
          }),
        reload: () => tx.customer.findUnique({ where: { id }, select: { version: true } }),
      });
      if (!outcome.changed) return this.toDto(outcome.before);
      const { before, row, patch } = outcome;
      const changedFields = CUSTOMER_UPDATE_FIELDS.filter((key) => key in patch);
      await this.opLog.log(
        {
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.CUSTOMER,
          action: LOG_ACTIONS.CUSTOMER_UPDATE,
          targetId: row.id,
          targetDesc: `客户 ${row.name}`,
          detail: casAuditDetail(before, row, changedFields),
        },
        { tx },
      );
      return this.toDto(row);
    },
  );
}
```

`common/crud/cas.ts` 新增导出（C2）：

```ts
export function casAuditDetail(
  before: object,
  row: object,
  changed: readonly string[],
): { changed: string[]; before: Record<string, unknown>; after: Record<string, unknown> } {
  const beforeSnap: Record<string, unknown> = {};
  const afterSnap: Record<string, unknown> = {};
  const beforeRow = before as Record<string, unknown>;
  const afterRow = row as Record<string, unknown>;
  for (const key of changed) {
    beforeSnap[key] = beforeRow[key];
    afterSnap[key] = afterRow[key];
  }
  return { changed: [...changed], before: beforeSnap, after: afterSnap };
}
```

brand/unit 调用处（C2，各自 service 的 update 审计段）：删各自的 beforeSnap/afterSnap 循环，`detail: casAuditDetail(before, row, changedFields)`；import 从 `../../../../common/crud/cas.js` 补 `casAuditDetail`（与既有 `updateWithCas` 同一导入语句合并）。

## 4. Commit 划分与验证

**C1 `refactor(customer): update 增量收口——changedFields 从事务结果推导、id 单取、三态合并统一`**
- 只动 `customer.service.ts` 的 update（D1+D2）。行为等价：`key in patch` ⇔ 旧比对结果逐键相等。
- 验证：`pnpm lint && pnpm typecheck`；`pnpm --filter @butler/server test`（588 全绿，含 customer 33）；`pnpm probe:crud-customer` PASS。贴 gate 尾部与探针末行。

**C2 `refactor(crud,product): 抽 casAuditDetail，客户/品牌/单位审计增量共用一份`**
- `cas.ts` 加导出；三个 service 调用处替换；`docs/conventions/backend.md` §B.5「简单编辑骨架统一走 updateWithCas」条目末尾补一句：增量审计 `{changed,before,after}` 组装单源 `casAuditDetail`（cas.ts），三域共用（修订即重写，不留下追加链）。
- 验证：`pnpm lint && pnpm typecheck`；`pnpm --filter @butler/server test`；`pnpm probe:crud-customer && pnpm probe:crud-brand && pnpm probe:crud-unit` 全 PASS（brand/unit 被触及，两个探针必跑）；`node scripts/check-crud.mjs` clean。

**C3 `test(customer): update 补 nameNorm/审计 before-after/null 清空/NOT_FOUND 断言`**
- `customer.advanced.test.ts`：name 变更用例补 nameNorm 断言（import `normalizeForDup`，from `'../../common/utils/name-dup.js'`）；新增三条用例（多字段审计三件套 deepEqual、`contact: null` 清空、NOT_FOUND），放「update 乐观锁」describe 内，stub 风格沿用文件既有 `makeService`/`row()`。
- **变异验证（三循环，每循环贴 3 段输出：红的原因行 / 恢复 / 全绿）**：
  1. 临时删 `next.nameNorm = normalizeForDup(name)` 行 → nameNorm 断言红；
  2. 临时把 `beforeSnap[key] = beforeRow[key]` 改 `afterRow[key]`（改 cas.ts 的 casAuditDetail，C2 后的唯一实现点）→ 三件套用例红；
  3. 临时把 `const contact = dto.contact !== undefined ? dto.contact : b.contact` 改 `dto.contact ?? b.contact` → null 清空用例红。
  每次改完跑 `node --import tsx --test src/modules/customer/customer.advanced.test.ts`，确认 fail 数 > 0 且指向新用例，**立即恢复**，最终 33+新增全绿 + `pnpm --filter @butler/server test` 全绿。
- 变异验证后 `git status` 必须只剩本 commit 的测试文件改动。

**C4 `probe(customer): 改名竞速后断言 name_norm；补改名撞名用例`**
- D5 两处。撞名段放「差量」段之后、ensure 段之前；临时行命名 `__probe_` 前缀沿用，finally 前显式清理（operation_logs + customer），段末 `check` 断言 `CUSTOMER_EXISTS` 且 A 行 `version`/`name` 不变。
- 验证：`pnpm probe:crud-customer` PASS（贴末行汇总），库行数回基线。

## 5. 验收清单（全绿才算完）

- [ ] 四个 commit 逐个落地，各自验证输出已贴对话
- [ ] 变异三循环：红 → 恢复 → 绿，输出在案；工作区无残留变异
- [ ] `pnpm lint && pnpm typecheck` 退出 0
- [ ] `pnpm --filter @butler/server test` 全绿
- [ ] `pnpm probe:crud-customer / probe:crud-brand / probe:crud-unit` 全 PASS
- [ ] `node scripts/check-crud.mjs` clean（40 写方法骨架完整）
- [ ] 审计 detail 形状不变：新日志仍是 `{changed,before,after}`，probe 的 auditCount 断言不破
- [ ] `git status` 除 `docs/plans/` 外干净；`health.controller.ts` 的既有未提交改动不归本方案，不碰不提交

## 6. 风险与回滚

全部行为等价 + 纯测试新增，最大风险是 C2 波及 brand/unit（已被两个探针与各自 service test 盯住）。逐 commit 可独立回滚；C1/C2 若探针红，先核对是否 diff 意外改变 detail 键集（唯一可能的行为差异点），不带病合入。
