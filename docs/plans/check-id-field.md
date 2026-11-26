# 执行方案：契约层 id/version 单源门禁（check-id-field）+ 修两处漏网

> 交给执行 AI 的作业书，单个 commit。
> 背景：`number-field.ts` 的注释禁令（"全仓 id 出入参与 version 一律走本文件，禁止散写 `z.number().int()`——散写会导致一处有 positive、一处没有"）目前只是纪律。本方案把它升级为可执行门禁（root `scripts/check-*` 家族同款文化，接入 `pnpm lint` 链），并修复扫描发现的 **2 处现存漏网**：
> - `inventory/records.ts:20` `bizId: z.number().nullable()`（InventoryRecordDtoSchema，响应 DTO）
> - `sales/sale-return.ts:37` `salesOrderId: z.number().nullable()`（SaleReturnHeadDtoSchema，响应 DTO，旁边 `customerId: idField().nullable()` 就是正确写法）
> 两处均为响应 schema：服务端合法输出恒满足 `nullableIdField()` 的正整数+安全范围约束，**修复零行为变化**，纯补防线。

## 0. 硬约束

1. **写代码不写注释**（`number-field.ts` 既有头注释的修订除外，见 1.4；check 脚本为 .mjs 工具，与家族一致可极简，不写注释）。
2. 一个 commit，提交前跑绿验证命令。
3. check 脚本按 `scripts/check-decimal-imports.mjs` 的同款骨架写（walk + 逐行正则 + 违规清单 + exit 1）。

## 1. 改动清单

### 1.1 新增 `scripts/check-id-field.mjs`

骨架照抄 `check-decimal-imports.mjs`（`readdirSync` 递归 + `relative` 报路径 + 违规数组 + 非零退出），差异点：

- 扫描根：`packages/api-contracts/src`
- 跳过：`*.test.ts` 与 `core/number-field.ts`（单源本体）
- 违规判定（逐行正则，两条）：
  - `/(?:^|[^A-Za-z])[A-Za-z]*[Ii]d\??\s*:\s*z\.number\(/` —— id 语义字段（id / xxxId / xxxid）散写裸 `z.number`
  - `/(?:^|[^A-Za-z])[A-Za-z]*[Vv]ersion\??\s*:\s*z\.number\(/` —— version 语义字段同罪
- 违规消息：`<file>:<line> id/version 语义字段散写 z.number——必须走 number-field.ts 的 idField/versionField 家族（散写会缺 positive/int/max 约束）`
- 合法形态不误报：`idField()`、`versionField()`、`nullableIdField()`、`countField`、`row: z.number()`（非 id 语义不匹配正则）——已人工核对现有契约全量，除两处漏网外零命中。

### 1.2 修两处漏网（零行为变化）

- `packages/api-contracts/src/inventory/records.ts:20`：`bizId: z.number().nullable(),` → `bizId: nullableIdField(),`；补 import（按该文件既有相对路径风格，从 `../core/number-field.js`）。
- `packages/api-contracts/src/sales/sale-return.ts:37`：`salesOrderId: z.number().nullable(),` → `salesOrderId: nullableIdField(),`；该文件已 import idField，扩展同一 import 行加 `nullableIdField`。

### 1.3 接入门禁链

根 `package.json` 的 `lint` 脚本（11 行）末尾追加 `&& node scripts/check-id-field.mjs`。

### 1.4 `packages/api-contracts/src/core/number-field.ts` 头注释修订

"禁止散写 z.number().int()" 句尾补一跳："（`scripts/check-id-field.mjs` 钉死）"——修订即重写，不写日期链。

## 2. 验证后提交

```
node scripts/check-id-field.mjs
pnpm lint
pnpm test:packages
```

（第一条应输出零违规退出 0；test:packages 盖契约测试——两处响应 schema 收紧后约束恒过。）

commit message 例：
`feat(check): 契约层 id/version 单源门禁 check-id-field 入 lint 链 + 修 bizId/salesOrderId 两处散写漏网（响应 DTO，零行为变化）`

## 3. 验收

1. `node scripts/check-id-field.mjs` 静默通过（exit 0）；人为在一行契约里加 `xxxId: z.number()` 后再跑应红（执行者自测后还原）。
2. `grep -rn "z.number().nullable()" packages/api-contracts/src --include="*.ts" | grep -i id` 为空。
3. `pnpm lint`（含新 check）与 `pnpm test:packages` 全绿，贴关键输出。
4. `git show --stat`：scripts/check-id-field.mjs（新增）、records.ts、sale-return.ts、package.json、number-field.ts，共 5 文件。

## 4. 风险

check 为纯静态扫描（只读源码，无运行时面）；两处修复在响应 DTO 上、约束恒过。最易错点：①正则别把 `countField()`/`row` 之类误伤（1.1 已给精确模式，落地后跑全量核零误报）；②lint 链追加位置在链尾、`&&` 连接别断。回滚 = `git revert` 单 commit。
