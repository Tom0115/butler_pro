# 执行方案：CAS 补丁泛型 + 派生列/三态单源 + 前端差量钉死 + 探针/单测补缺

> 交给执行 AI（flash）的作业书，6 个 commit（C0~C5），风险低→中。来源：2026-11-24 生产级评审——update 逻辑与并发无 bug，但有 3 条 Nit（补丁无编译期保护、派生列组合三处、三态过滤三处）+ 1 条遗留（前端 PATCH_FIELDS 无约束）+ 2 条补缺（探针缺 before 过期/七路混跑/审计回滚；缺 P2034 重试重算用例）。
> **行为等价声明**：C0~C4 不改任何运行时行为（类型收紧 + 等价重构 + 纯测试/探针新增）；C5 只加探针段。无迁移、无 wire 契约形状变更、无锁序/事务形状改动。
> 目标代码已在 2026-11-24 草稿试跑验证：候选代码 tsc 0 错误；4 个测试文件 96 跑 95 过（唯一红=C0 解决的文案断言）；类型反例 5 例拦 4（唯一漏拦项正是 D1 强制命令式写法的理由，见 §2）。

## 0. 硬约束

1. **写代码不写注释**（`//`、`/** */` 皆不写；既有函数注释不动）。
2. 一步一 commit，提交前该 commit 的验证命令全绿并**贴关键输出**；`pnpm lint && pnpm typecheck` 每个 commit 都跑（lint 含 check-crud/check-contract-drift 等全部结构扫描）。
3. **变异验证强制**（REVIEW.md §0）：每条新增守护「临时弄坏 → 对应用例红 → 恢复 → 绿」，红不了就重写用例。变异改完立即恢复，不许留在工作区。
4. `cas.ts` 是 check-crud 钉死文件：`assertCasVersion(`、`id: args.id, version: args.expectedVersion`、`version: { increment: 1 }`、`requireCasRow(` 四段字面量必须原样保留；三域 service 方法体里的 `updateWithCas(`、`{ tx }`、`withWriteTx(` 同样不动。
5. 工作区里 `health.controller.ts` 的既有未提交改动不归本方案，不碰不提交。
6. 錨点以字符串定位、行号为辅（行号按 e9bd699c + C0 后状态给出）。开工前先跑 §1 的锚点自检，任何一条命中数 ≠ 1 即停并回报。

## 1. 现状锚点（@ e9bd699c，2026-11-24 核对）

| 文件 | 锚点字符串 | 行号 |
|---|---|---|
| `server/src/common/crud/cas.ts` | `export interface CasUpdateArgs<TBefore extends { version: number }, TRow> {` | 90 |
| 同上 | `  buildPatch: (before: TBefore) => Record<string, unknown>;` | 95 |
| 同上 | `    data: Record<string, unknown>,`（update 签名内） | 98 |
| 同上 | `export type CasUpdateOutcome<TBefore, TRow> =` | 103 |
| 同上 | `export async function updateWithCas<TBefore extends { version: number }, TRow>(` | 107 |
| `server/src/modules/customer/customer.service.ts` | `import { type CasDomain, casAuditDetail, updateWithCas }` | 35 |
| 同上 | `const CUSTOMER_DUP_CREATE_MESSAGE =` | 73 |
| 同上 | `@Injectable()`（CustomerService 前） | 127 |
| 同上 | `            nameNorm: normalizeForDup(dto.name),`（create，后随多行 searchToken） | 230 |
| 同上 | `          buildPatch: (b) => {` | 267 |
| 同上 | `              data: data as Prisma.CustomerUpdateManyMutationInput,` | 288 |
| 同上 | `            searchToken: buildCustomerSearchText({ name: dto.name, contact: null, phone: null }),`（ensure） | 426 |
| `.../master-data-brand.service.ts` | `const BRAND_UPDATE_FIELDS = ['name', 'status', 'remark'] as const;` | 45 |
| 同上 | `          buildPatch: (b) => ({` | 149 |
| 同上 | `              data: data as Prisma.BrandUpdateManyMutationInput,` | 163 |
| `.../master-data-unit.service.ts` | `const UNIT_UPDATE_FIELDS = ['name', 'status'] as const;` | 37 |
| 同上 | `          buildPatch: (b) => ({` | 128 |
| 同上 | `              data: data as Prisma.UnitUpdateManyMutationInput,` | 137 |
| `server/src/common/crud/crud-kernel.test.ts` | `import { assertCasVersion, requireCasRow, throwVersionConflict } from './cas.js';` | 6 |
| 同上 | `describe('requireCasRow', () => {` | 110 |
| `server/src/modules/customer/customer.advanced.test.ts` | `    assert.equal(captured.args?.data?.creatorId, 1n);`（create 用例） | 251 |
| 同上 | `describe('update 契约一致性', () => {` | 714 |
| 同上 | `'客户名称已存在（停用档同样占用名称）；请换一个名称，或到客户管理核对同名档案',` | 705 |
| 同上 | `    assert.equal(r.created, true);`（ensure 用例） | 845 |
| `packages/api-contracts/src/customer.ts` | `export const CUSTOMER_UPDATE_FIELDS = [` | 141 |
| `client/src/pages/customer/use-customer-form.ts` | `const PATCH_FIELDS = [` | 34 |
| `server/scripts/crud-customer-probe.ts` | `    const dupName = \`${name}_dup\`;` | 273 |
| 同上 | `'probe:crud-customer PASS —` | 531 |

工作区注意：`customer.service.ts` 有**未提交**的文案 diff（CUSTOMER_CAS conflict 文案 + 两条 DUP 文案，9 行）——这是 C0 的提交对象之一，C0 之前锚点 705 行的测试是红的（server 591 跑 590 过 1 红，唯一红即此）。

## 2. 修复设计

**D1 `updateWithCas` 补丁泛型 `CasPatch` + `changedKeys` 单源（cas.ts，三域接入）**：`buildPatch` 返回类型从 `Record<string, unknown>` 收紧为 `TPatch extends object`，由调用方提供 `type XCasPatch = CasPatch<Prisma.XUpdateManyMutationInput>`（= `Omit<TMutation, 'version'>`），`update` 回调的 data 类型为 `TPatch & { version: { increment: number } }`，三处 `data as Prisma.X` 强转删除。`changedKeys(fields, dto, before): Set<TField>` 收口「undefined=不改 且 值变才入集」的差量判定，三域 buildPatch 共用（客户 267-270 的手写过滤、品牌/单位的 `!== undefined && !== b.x` 三连全部替换）。
**强制命令式写法（草稿试跑的实证结论）**：补丁必须写成「`const next: XCasPatch = {}` + 逐键 `next.x = ...`」，**禁止** `...(条件 ? { name, nameNorm } : {})` 条件展开——TS 的多余属性检查不覆盖条件展开里的对象字面量，键名拼错照样编译过（反例 `...(name !== undefined && has('name') ? { name, name_norm, searchToken } : {})` 静默通过）；命令式赋值则 TS2551/TS2339/TS2322 全拦。同理 `version` 键从类型上就被 `Omit` 排除（TS2353），cas.ts 里运行时的 `'version' in patch` 兜底保留不动。

**D2 派生列组合单源 `customerDerivedColumns`（customer.service.ts 内联，不建独立文件——431a7ac7 刚删过单函数文件）**：返回 `{ nameNorm, searchToken }`，create/update/ensure 三处共用；update 的价值在「nameNorm 与 searchToken 由同一个终态三元组算出」，现状是两行各算。探针与 backfill **不改**：它们直接调 `buildCustomerSearchText`（组合规则的真正单源），不属于重复。

**D3 三态语义落点**：判定入 `changedKeys`；客户 buildPatch 里的三个终态三元（`dto.x !== undefined ? dto.x : b.x`）**保留**——它们是三态语义的显式形式，且喂给 D2 的是客户域特有终态；品牌/单位接入 changedKeys 后 `has('name')` 蕴含 `dto.name !== undefined`，不再需要任何 undefined 判断。update 审计处 `CUSTOMER_UPDATE_FIELDS.filter((key) => key in patch)`（从事务结果推导，上一轮 D1 既定）保留不动。

**D4 前端差量钉死**：契约包导出 `CUSTOMER_SAVE_FIELDS`（由 `CustomerSaveSchema.shape` 派生），`CUSTOMER_UPDATE_FIELDS` 改为从它派生（修订即重写，值不变）；客户端删手抄 `PATCH_FIELDS`，把 `buildSave`/`buildPatch` 抽到页面同目录纯函数 `customer-patch.ts`（structure.md:172 落位，brand-patch 同构样板），字段面直接遍历 `CUSTOMER_SAVE_FIELDS`——表单加字段而契约没加 → 契约门拦；契约加了字段而映射没写 → 新增的「字段面=契约」单测红。

**D5 探针补三段（probe:crud-customer）**：① before 过期交错（事务内 `FOR UPDATE` 持行 → 发 update → 事务内改 version → 提交 → 断言 VERSION_CONFLICT、补丁未落库、details.currentVersion 正确、无审计）；② 七路混跑（updPhone/updStatus/updNoop/batchStatus 停/batchStatus 启/单删/批删 同版本并发，轮流先发 + 大间隔错峰；逐轮守恒：无 500、删除 ≤1、version=成功次数、审计数=update 成功数、批删恒等式）；③ 审计写失败回滚（实例替换 `opLog.log` 抛错，断言异常上抛 + 业务行原样 + 无审计）。三段全部自建 `__probe_` 临时行、段末清理，不影响末尾 options 基线断言。

**D6 P2034 重试重算单测（customer.advanced.test.ts）**：利用真实的 `runWithConcurrencyRetry` 路径——stub `$transaction` 内第一次 `updateManyAndReturn` 抛 P2034、第二次成功，两次的 before 内容不同；断言第二次补丁按新 before 重算（searchToken 换电话）、审计 before 取第二次读数，钉死「去掉外层 let 之后的无状态闭包」。

## 3. 目标代码形状

`cas.ts` 新增（插在 `export interface CasUpdateArgs` 之前）：

```ts
export type CasPatch<TMutation extends object> = Omit<TMutation, 'version'>;

export function changedKeys<TField extends PropertyKey>(
  fields: readonly TField[],
  dto: { [K in TField]?: unknown },
  before: { [K in TField]?: unknown },
): Set<TField> {
  return new Set(fields.filter((key) => dto[key] !== undefined && dto[key] !== before[key]));
}
```

`cas.ts` 签名改造（泛型序：TBefore, TPatch, TRow；函数体一行不动）：

```ts
export interface CasUpdateArgs<TBefore extends { version: number }, TPatch extends object, TRow> {
  ...
  buildPatch: (before: TBefore) => TPatch;
  update: (
    where: { id: bigint; version: number },
    data: TPatch & { version: { increment: number } },
  ) => Promise<TRow[]>;
  ...
}

export type CasUpdateOutcome<TBefore extends { version: number }, TPatch extends object, TRow> =
  | { changed: false; before: TBefore; patch: TPatch }
  | { changed: true; before: TBefore; row: TRow; patch: TPatch };

export async function updateWithCas<TBefore extends { version: number }, TPatch extends object, TRow>(
  args: CasUpdateArgs<TBefore, TPatch, TRow>,
): Promise<CasUpdateOutcome<TBefore, TPatch, TRow>> {
```

`customer.service.ts`（import 补 `type CasPatch, changedKeys`；`CUSTOMER_DUP_CREATE_MESSAGE` 前插 `type CustomerCasPatch = CasPatch<Prisma.CustomerUpdateManyMutationInput>;`；`@Injectable()` 前插）：

```ts
function customerDerivedColumns(parts: {
  name: string;
  contact: string | null;
  phone: string | null;
}): { nameNorm: string; searchToken: string } {
  return {
    nameNorm: normalizeForDup(parts.name),
    searchToken: buildCustomerSearchText(parts),
  };
}
```

create（230-235 改为）：

```ts
            ...this.toData(dto),
            ...customerDerivedColumns({
              name: dto.name,
              contact: dto.contact ?? null,
              phone: dto.phone ?? null,
            }),
            creatorId: BigInt(operator.sub),
```

update 的 buildPatch + update 回调（267-289 整块替换；终态三元保留）：

```ts
          buildPatch: (b): CustomerCasPatch => {
            const changedFields = changedKeys(CUSTOMER_UPDATE_FIELDS, dto, b);
            if (changedFields.size === 0) return {};
            const next: CustomerCasPatch = {};
            for (const key of changedFields) {
              Object.assign(next, { [key]: dto[key] });
            }
            if (changedFields.has('name') || changedFields.has('contact') || changedFields.has('phone')) {
              const name = dto.name !== undefined ? dto.name : b.name;
              const contact = dto.contact !== undefined ? dto.contact : b.contact;
              const phone = dto.phone !== undefined ? dto.phone : b.phone;
              const derived = customerDerivedColumns({ name, contact, phone });
              if (changedFields.has('name')) next.nameNorm = derived.nameNorm;
              next.searchToken = derived.searchToken;
            }
            return next;
          },
          update: (where, data) =>
            tx.customer.updateManyAndReturn({
              where,
              data,
              select: CUSTOMER_SELECT,
            }),
```

（循环里用 `Object.assign` 是有意的：键来自 changedFields 集合无拼错风险，且 TS 对联合键直接赋值不放开；手写的 nameNorm/searchToken 键是直接赋值、受类型检查。）

ensure（425-426 改为）：

```ts
            name: dto.name,
            ...customerDerivedColumns({ name: dto.name, contact: null, phone: null }),
            creatorId: BigInt(operator.sub),
```

brand（import 补同上；FIELDS 行后插 `type BrandCasPatch = CasPatch<Prisma.BrandUpdateManyMutationInput>;`；149-164 整块替换）：

```ts
          buildPatch: (b): BrandCasPatch => {
            const changedFields = changedKeys(BRAND_UPDATE_FIELDS, dto, b);
            const next: BrandCasPatch = {};
            const name = dto.name;
            if (name !== undefined && changedFields.has('name')) {
              next.name = name;
              next.nameNorm = normalizeForDup(name);
              next.searchToken = buildBrandSearchText(name);
            }
            if (changedFields.has('status')) next.status = dto.status;
            if (changedFields.has('remark')) next.remark = dto.remark;
            return next;
          },
          update: (where, data) => tx.brand.updateManyAndReturn({ where, data }),
```

unit（同构；FIELDS 行后插 `type UnitCasPatch = CasPatch<Prisma.UnitUpdateManyMutationInput>;`；128-138 替换）：

```ts
          buildPatch: (b): UnitCasPatch => {
            const changedFields = changedKeys(UNIT_UPDATE_FIELDS, dto, b);
            const next: UnitCasPatch = {};
            if (changedFields.has('name')) {
              next.name = dto.name;
              next.nameNorm = normalizeForDup(dto.name);
            }
            if (changedFields.has('status')) next.status = dto.status;
            return next;
          },
          update: (where, data) => tx.unit.updateManyAndReturn({ where, data }),
```

`crud-kernel.test.ts`：import 补 `changedKeys`；`describe('requireCasRow'` 前插 changedKeys 四用例——①undefined=不改不入集 ②null 对有值=清空入集 ③值相同（含 null 对 null）不入集 ④顺序跟随字段清单且 `has` 可判定（`const fields = ['name', 'contact', 'status'] as const`）。

`packages/api-contracts/src/customer.ts`（141-144 改为）：

```ts
export const CUSTOMER_SAVE_FIELDS = Object.keys(CustomerSaveSchema.shape) as Array<
  keyof typeof CustomerSaveSchema.shape
>;

export const CUSTOMER_UPDATE_FIELDS = [...CUSTOMER_SAVE_FIELDS, 'status'] as const;
```

`client/src/pages/customer/customer-patch.ts`（新建，纯函数零 vue 依赖；`CustomerFormValues` 接口从 use-customer-form 迁入并导出）：

```ts
import { CUSTOMER_SAVE_FIELDS, type CustomerDto, type CustomerSaveDto } from '@butler/api-contracts';

export interface CustomerFormValues { name: string; contact: string; phone: string; address: string; email: string; wechat: string; taxNo: string; bankName: string; bankAccount: string; remark: string; }

export function buildCustomerSave(values: CustomerFormValues): CustomerSaveDto { ...现 use-customer-form 108-121 的逐字段 trim/`|| null` 映射原样迁入... }

export function buildCustomerPatch(baseline: CustomerDto | null, values: CustomerFormValues): Partial<CustomerSaveDto> {
  const next = buildCustomerSave(values);
  if (!baseline) return next;
  const patch: Record<string, unknown> = {};
  for (const k of CUSTOMER_SAVE_FIELDS) {
    if (next[k] !== baseline[k]) patch[k] = next[k];
  }
  return patch as Partial<CustomerSaveDto>;
}
```

`use-customer-form.ts`：删 34-45（PATCH_FIELDS）、108-132（buildSave/buildPatch）；`import { buildCustomerPatch, buildCustomerSave, type CustomerFormValues } from './customer-patch';`；mutationFn 两处调用点换名（编辑 `...buildCustomerPatch(baseline.value, values)`、新建 `buildCustomerSave(values)`）；`formModel` 类型引用新来源。

`customer-patch.test.ts`（新建，node:test + assert/strict，8 用例）：①十字段全同 → `{ patch: {}, }` 空、changed 语义（直接断言 deepEqual `buildCustomerPatch(b, v), {}`）②只改 name → 只带 name ③contact `''` 且 baseline 有值 → `{ contact: null }` ④trim-only 不算改动 ⑤多字段全带 ⑥baseline null → 返回整份 save ⑦`Object.keys(buildCustomerSave(makeValues())).sort()` deepEqual `[...CUSTOMER_SAVE_FIELDS].sort()`（映射漏行即红）⑧`[...CUSTOMER_SAVE_FIELDS].sort()` deepEqual 十键字面量表（钉契约漂移）。

`probe:crud-customer` 三段（插在「删除撞陈旧 version」段之后、`const dupName` 之前；顶部补 `const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));`；行 id 全部进段内清理数组，段末删 operation_logs + customers）：

- **before 过期段**：`prisma.$transaction(async (tx) => { await tx.$queryRaw\`SELECT id FROM customers WHERE id = ${id} FOR UPDATE\`; pending = service.update({id, version: v, phone: '新'}, operator).then(ok=>({ok,r}), e=>({ok:false,e})); await sleep(400); await tx.$executeRaw\`UPDATE customers SET version = version + 1, remark = '别人改的' WHERE id = ${id}\`; }, { timeout: 10_000 })`。断言：rejected 且 `CUSTOMER_VERSION_CONFLICT`；行 phone 仍旧、remark='别人改的'、version=v+1；`details.currentVersion===v+1`；CUSTOMER_UPDATE 审计 0 条。
- **七路混跑段**：`OPS = ['updPhone','updStatus','updNoop','stDisable','stEnable','del','bdel']`；28 轮 = 前 21 轮每路轮流先发（先发 delay 0，其余 `sleep(120 + Math.random()*40)`）+ 7 轮全随机（`sleep(Math.random()*15)`）。每轮建一行（contact '甲'）取 version v，7 路同版本并发 `Promise.allSettled`。逐轮断言（任一破即 throw）：被拒码 ∈ {VERSION_CONFLICT, NOT_FOUND}；dels ≤ 1 且 dels=1 ⟹ 行已删、若走单删（带 version）则 bumps=0；无人删成功 ⟹ 行在且 `row.version === v + bumps`（bumps = update 成功数（`r.version===v+1`）+ batchStatus `updated===1` 数）；CUSTOMER_UPDATE 审计条数 = update 成功数且无空 changed；bdel 恒等式 `deleted + skipped.length === 1`。覆盖面门（宽松防定时器假红）：先发成功的轮数 ≥ 18，其中 updPhone/updStatus 各 ≥ 2。分布 tally 用 console.log 留痕。
- **审计写失败段**：`const broken = new OperationLogService(prisma); broken.log = async () => { throw new Error('模拟日志写失败'); }; const brokenService = new CustomerService(prisma, broken);` 建行 remark 'w0' → update（remark 'w1'）必抛 → 行 remark/version 原样 → 审计 0 条。

PASS 尾行（531）追加：`/ before 过期不覆盖 / 七路混跑守恒 / 审计失败整笔回滚`。

## 4. Commit 划分与验证

**C0 `test(customer): 撞名文案落定——工作区文案提交、断言与文档口径同步`**
- ①提交工作区 customer.service.ts 的 9 行文案 diff（CUSTOMER_CAS conflict + 两条 DUP，health.controller.ts 不碰）；②714 行前不动的 705 行断言字面量改为现行 update 文案「客户名称已存在（含已停用客户）。请换一个名称，或到客户管理核对同名客户」；③backend.md 137 行「客户域例外」bullet 重写（refineNameConflict 已删、现行静态文案不再引导「取消隐藏停用」——客户管理默认显示停用档（Customer.vue hideDisabled=false）、不下发 details）+ §6「撞到停用档的两种话」句内补客户域现文案（修订即重写，不留追加链）。
- 验证：`pnpm lint && pnpm typecheck`；`pnpm --filter @butler/server test` 全绿（贴 `ℹ pass 591`）；`node --import tsx --test src/modules/customer/customer.advanced.test.ts` 贴尾部汇总。

**C1 `refactor(crud,customer,product): updateWithCas 补丁泛型 CasPatch + changedKeys 单源，三域去强转改命令式补丁`**
- §3 的 cas.ts / 三域 / crud-kernel.test.ts 全部改动；backend.md §B.5「简单编辑骨架统一走 updateWithCas」条目末句重写为：增量审计单源 casAuditDetail 之外，补丁类型单源 `CasPatch`（Omit version）、差量判定单源 `changedKeys`（cas.ts），三域 buildPatch 一律「类型化对象 + 逐键赋值」，禁止 `Record<string, unknown>` 补丁、`data as Prisma.X` 强转与条件展开字面量（TS 不查条件展开里的多余键，2026-11-24 反例实测）。
- 验证：`pnpm lint && pnpm typecheck`；`pnpm --filter @butler/server test` 全绿；`node scripts/check-crud.mjs` clean；`pnpm probe:crud-customer && pnpm probe:crud-brand && pnpm probe:crud-unit` ⛁ 全 PASS（贴三行 PASS 尾行）。
- **变异四连**（每轮：改 → 红 → 恢复 → 绿，贴红的原因行）：①changedKeys 删 `dto[key] !== undefined && ` → changedKeys 用例「undefined=不改」红；②changedKeys 删 `&& dto[key] !== before[key]` → 「值相同不入集」红；③任一域 buildPatch 把 `next.nameNorm` 写成 `next.name_norm`（命令式赋值）→ `pnpm --filter @butler/server typecheck` 红（TS2551）；④buildPatch 返回对象加 `version: 5` → typecheck 红（TS2353）。

**C2 `test(customer): P2034 重试后按重读 before 重算补丁的用例`**
- 714 行 describe 前插 D6 用例（放「update 乐观锁」describe 内更佳——锚点：`'改名撞唯一键` 用例块结束后、该 describe 收尾 `});` 之前）。stub 要点：`findUnique` 按 attempt 返回不同 before（第一次 `{name:'旧名', phone:'13900000001', version:2}`，第二次 `{name:'改', phone:'13900000002', version:2}`——version 必须等于 dto.version，否则 assertCasVersion 先拦）；`updateManyAndReturn` 先 push data 再判断：第一次抛 `PrismaClientKnownRequestError('P2034')`，第二次返回 `[row({name:'新名', phone:'13900000002', version:3})]`。重试走的是真实 `runWithConcurrencyRetry`（stub 的 `$transaction` 不吞 P2034 即可触发）。断言：attempt===2；captured[0].searchToken 含 `13900000001`；captured[1].searchToken 不含 `...01`、含 `...02`；`logs[0].detail` deepEqual `{changed:['name'], before:{name:'改'}, after:{name:'新名'}}`；`r.version===3`。
- 验证：目标文件单测绿 + `pnpm --filter @butler/server test` 全绿 + lint/typecheck。
- 变异：临时在 update 外层加回 `let cachedPatch` 式缓存（把 buildPatch 结果存到事务闭包外变量、重试时复用）→ 本用例红；恢复 → 绿。

**C3 `refactor(customer): customerDerivedColumns 收口 nameNorm/searchToken 组合，create/update/ensure 共用`**
- §3 的 helper + 三处调用；customer.advanced.test.ts 补两条断言：create 用例（251 行后）加 `assert.equal(captured.args?.data?.nameNorm, normalizeForDup('新客户'), 'create 写 nameNorm');`；ensure 用例（845 行附近的 captured.data 断言后）加 nameNorm 对应断言（`normalizeForDup('新客')`）。
- 验证：lint/typecheck；server 测试全绿；`pnpm probe:crud-customer` ⛁ PASS。
- 变异：helper 里 `nameNorm: normalizeForDup(parts.name)` 改 `nameNorm: parts.name` → 两条新断言 + 「name 变更」用例红。

**C4 `refactor(client): 客户表单差量抽纯函数 customer-patch，PATCH_FIELDS 由契约推导`**
- §3 的 contracts 常量 + client 三件（新文件、接线、测试）；frontend.md「表单」段补一句：客户编辑差量在 `pages/customer/customer-patch.ts` 纯函数（brand-patch 同构），字段面由契约 `CUSTOMER_SAVE_FIELDS` 派生、禁手抄清单。
- 验证：`pnpm --filter @butler/api-contracts build`（client 走 dist，必须先建）→ `pnpm lint && pnpm typecheck`；`pnpm --filter @butler/client test` 全绿；GUI 自检（dev 环境，admin/123456）：客户编辑改联系人保存 → 列表/detail 生效；清空联系人保存 → detail 为 null；只读打开不点保存 → version 不涨。
- 变异：①buildCustomerSave 删任意一行字段映射 → 用例⑦红；②buildCustomerPatch 的 `next[k] !== baseline[k]` 改成恒 false → 用例②红。

**C5 `probe(customer): 补 before 过期交错 / 七路混跑 / 审计写失败回滚 三段`**
- §3 的探针三段 + sleep helper + PASS 尾行。
- 验证：`pnpm probe:crud-customer` ⛁ PASS（贴末行与三段新增 ok 行），跑两遍（并发与时序类至少两轮，testing.md 口径），库行数回基线。
- 变异（弄坏源码守护 → 探针对应段红 → 恢复）：①cas.ts 的 CAS where 临时去掉 `version: args.expectedVersion` → before 过期段红（过期补丁落库）；②batchStatus 的 markChanged 临时删 `status: { not: dto.status }` → 混跑段红（updated 虚增、守恒破）；③operation-log.service.ts 临时把 `{ tx }` 分支吞错（catch 后 return）→ 审计写失败段红。

## 5. 验收清单（全绿才算完）

- [ ] C0~C5 六个 commit 逐个落地，各自验证输出已贴对话
- [ ] 变异六处（C1×4、C2×1、C3×1、C4×2、C5×3 中至少各一）红→恢复→绿在案；工作区无残留变异
- [ ] `pnpm lint && pnpm typecheck` 退出 0（含 check-crud clean 40 写方法）
- [ ] `pnpm --filter @butler/server test` 全绿；`pnpm --filter @butler/client test` 全绿
- [ ] `pnpm probe:crud-customer / crud-brand / crud-unit` ⛁ 全 PASS；probe:crud-customer 至少跑两遍
- [ ] GUI 自检（C4）三项在案；破坏性操作只碰自建临时数据
- [ ] 文档三处（backend.md §B.5、客户撞名口径、frontend.md 表单句）已按修订即重写落笔
- [ ] `git status` 除 docs/plans/ 与 health.controller.ts 既有改动外干净
- [ ] audit detail 形状不变（`{changed,before,after}`）；probe 原有 auditCount 断言不破；e2e write-paths w3 行为不变（不改 wire 形状）

## 6. 风险与回滚

全部行为等价 + 测试/探针新增；最大风险两点，都已被草稿试跑压过：①cas.ts 泛型化后 Prisma XOR 类型（`TPatch & {version:{increment:number}}` 直传 `updateManyAndReturn` 的 data）在 TS 5.9.3 + Prisma 7.10 下可赋值（候选代码 tsc 0 错误实证）；②三域 buildPatch 改命令式后写入口形状由现有逐键 deepEqual 断言（brand 286-307、unit 244-266、customer 506-745）守住，键集/值逐键不变。逐 commit 可独立回滚；C1 若探针红，先核对三域 patch 键集是否与现状逐键一致（唯一可能的行为差异点），不带病合入。C5 覆盖面门刻意宽松（先发 0ms vs 其余 120ms+），若仍偶发不达门槛，先贴 tally 分布再收紧断言，不许直接删门。
