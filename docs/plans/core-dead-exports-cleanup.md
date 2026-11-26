# 执行方案：core 真死导出与死 ERR 叶清理（扫描 bug 修正后的补账）

> 交给执行 AI 的作业书，单个 commit。
> 背景：此前 core 审计"零死码"结论因扫描脚本 Windows 路径 bug 作废（定义文件自我养活全部导出）。修正扫描（Node 脚本路径归一化）+ 三路手工复核（路径/值/测试）后的真死清单：
> **4 个死导出**——`optionalVersionField`（其注释描述的"删除入参可缺省 version"模式在现行契约不存在：档案域删除必带 version、商品删除完全不带）、`sortOrderField`（零 schema 采用）、`NewPassword` 类型（零引用）、`TextLimitKey` 类型（零引用）；
> **5 个死 ERR 叶**——`SYSTEM_ROLE_NOT_FOUND` / `AUTH_ACCOUNT_DISABLED` / `STOCK_INSUFFICIENT` / `ORDER_RETURN_QTY_EXCEEDED` / `ORDER_DRAFT_EXISTS`（路径+值双验证零引用；死因：采购模块删除、灵活退货取消超退硬拦截、盘点 draft 语义变迁）。
> "活体但导出多余"的 13 个（PAGE_MAX / ID_MAX / cleanText 等）**不在本方案范围**——按铁律 4 跨端单源精神保留公共面。

## 0. 硬约束

1. 只删本方案列出的行；`versionField` / `countField` / `TEXT_LIMITS` / `newPasswordSchema` 等活体一律不动。
2. 一个 commit，提交前跑绿验证命令。
3. 行号允许 ±1 漂移，以内容锚点为准。

## 1. 改动清单

### 1.1 `packages/api-contracts/src/core/number-field.ts`

- 删 `optionalVersionField` 整段（注释行「可缺省的版本号（如删除入参：带 = 看到即删，不带 = 无条件幂等删除）」+ 函数 3 行，约 35-38 行）。
- 删 `sortOrderField` 整段（注释行「排序号：非负整数、不超安全范围（与 countField 同构，语义独立便于单独配文案）」+ 函数 3 行，约 58-61 行）。

### 1.2 `packages/api-contracts/src/tests/number-field.test.ts`

- import 列表删 `optionalVersionField`、`sortOrderField` 两个名字（第 9、12 行附近）。
- 删 optionalVersionField 的 3 行断言（约 54-56 行：undefined 通过 / 0 通过 / -1 文案）。
- 共测块改写：标题 `'countField / sortOrderField：非负整数 + 安全上限（允许 0）'` → `'countField：非负整数 + 安全上限（允许 0）'`；块尾删 sortOrderField 的两行断言（`sortOrderField().safeParse(0)` 与 `sortOrderField().safeParse(-1)`）。countField 的 7 行断言原样保留。

### 1.3 `packages/api-contracts/src/core/password-policy.ts`

删第 27 行 `export type NewPassword = z.infer<typeof newPasswordSchema>;`。

### 1.4 `packages/api-contracts/src/core/text-limits.ts`

删第 10 行 `export type TextLimitKey = keyof typeof TEXT_LIMITS;`。

### 1.5 `packages/api-contracts/src/core/errors.ts` 五叶（连专属注释一起删）

- `ROLE_NOT_FOUND: 'SYSTEM_ROLE_NOT_FOUND',`（约 27 行，无专属注释）
- `ACCOUNT_DISABLED: 'AUTH_ACCOUNT_DISABLED',`（约 51 行，无专属注释；AUTH 组其余四叶保留）
- **`STOCK` 组整组删**（约 97-100 行）：`STOCK: {` + `INSUFFICIENT: 'STOCK_INSUFFICIENT',` + `},`——组内仅此一叶，叶死组空
- `RETURN_QTY_EXCEEDED` 连同上一行注释「退货数量超出可退余量（原售量 − 已退量，2026-10-09 纯退货定稿新增拦截）」（约 111-112 行）
- `DRAFT_EXISTS` 连同上一行注释「已存在录入中的盘点单：……真相必须唯一」（约 113-114 行）

## 2. 验证后提交

```
pnpm --filter @butler/api-contracts build
pnpm test:packages
pnpm gate
```

commit message 例：
`refactor(contracts): 删 4 个死导出（optionalVersionField/sortOrderField/NewPassword/TextLimitKey）与 5 个死 ERR 叶（STOCK 组整组）——修正扫描 bug 后的补账，三路复核零引用`

## 3. 验收

1. 残留清零 grep（应为空）：
   ```
   grep -rn "optionalVersionField\|sortOrderField\|NewPassword\b\|TextLimitKey\|ROLE_NOT_FOUND\|ACCOUNT_DISABLED\|STOCK_INSUFFICIENT\|RETURN_QTY_EXCEEDED\|DRAFT_EXISTS" packages/api-contracts/src server/src client/src e2e --include="*.ts" --include="*.vue"
   ```
2. `pnpm test:packages` + gate 全绿（number-field 测试减 5 行断言后原样通过），贴关键输出。
3. `git show --stat`：恰好 5 个文件（number-field.ts / number-field.test.ts / password-policy.ts / text-limits.ts / errors.ts）。

## 4. 风险

零引用删除，typecheck + 契约测试双兜底；`STOCK` 组删除后若未来需要库存不足码，按命名重新登记即可（git 历史可考）。最易错点：①共测块只删 sortOrderField 断言、countField 的 7 行别动；②`RETURN_QTY_EXCEEDED` / `DRAFT_EXISTS` 的**上一行注释**要连着删（留悬空注释）。回滚 = `git revert` 单 commit。
