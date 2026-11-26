# 执行方案：客户/用户域文本限长全量收编（补齐 TEXT_LIMITS 版图）

> 交给执行 AI 的作业书，单个 commit。2026-11-22 用户批的"客户/用户域全量收编"（调研候选 1 的剩余部分；remark 家族已由 `text-limits-remark-and-guard.md` 收编）。
> **前置依赖**：`text-limits-remark-and-guard.md` 必须先执行（本单扩展它建的守卫测试）；乱序执行会撞缺失文件。
> 审计版图（已核实）：客户 9 字段三处对齐全是字面量——契约 `customer.ts:105-113,131,144`、前端 `CustomerForm.vue` 十处 `:maxlength="数字"`、DB `customer.prisma` VarChar(100/50/20/200/100/50/50/100/50)；用户域 `username` 横跨 auth（LoginSchema）与 system（UserCreate），DB 两列 VarChar(50)。
> **归属裁决**（沿用已成文的风格规则）：`username` 是 auth+system 跨域字段→进 `TEXT_LIMITS`（且避免 auth↔system 互引成环，铁律 5 下沉）；客户 9 字段单域→域常量对象 `CUSTOMER_TEXT_LIMITS`（`INVENTORY_ADJUST_REMARK_MAX` 先例的推广）；用户姓名单域单字段→标量 `USER_NAME_MAX`。

## 0. 硬约束

1. **写代码不写注释**（用户铁律）；**数值零变化**，只换来源。
2. CustomerForm 的 address（200）**本单在范围内**（上单排除是因上单只批 remark）；除列出的调用点外不动任何字段。
3. 一个 commit，提交前跑绿第 4 节命令。

## 1. 契约侧（`packages/api-contracts/src/`）

- `core/text-limits.ts` 增 `username: 50`。
- `customer.ts` 新增导出（schema 段之前）：`export const CUSTOMER_TEXT_LIMITS = { name: 100, contact: 50, phone: 20, address: 200, email: 100, wechat: 50, taxNo: 50, bankName: 100, bankAccount: 50 } as const;`，CustomerSaveSchema/UpdateSchema/EnsureSchema 的 11 个调用点（105-113 + 131 + 144）字面量全部替换为 `CUSTOMER_TEXT_LIMITS.*`。
- `system.ts` 新增导出 `export const USER_NAME_MAX = 50;`，UserCreateSchema 的 `username` 字面量 50 → `TEXT_LIMITS.username`、`name` → `USER_NAME_MAX`，UserUpdateSchema 的 `name` 同替。
- `auth.ts` LoginSchema 的 `username: tightTextField('用户名', 50, …)` → `TEXT_LIMITS.username`（import 自 `./core/text-limits.js`）。

## 2. client 侧

`CustomerForm.vue` 十处 `:maxlength="数字"` 按绑定字段替换为 `CUSTOMER_TEXT_LIMITS.name/.contact/.phone/.address/.email/.wechat/.taxNo/.bankName/.bankAccount` + remark 处已是 `TEXT_LIMITS.remark`（上单产物）。import 从 `@butler/api-contracts`。UserEditModal 无其他数字字面量（已核实仅 remark 一处，归上单），不强加 maxlength。

## 3. 守卫扩展：`server/src/modules/prisma/text-width-guard.test.ts`

映射表追加 11 条（值来源改为 import）：`Customer.name`↔`CUSTOMER_TEXT_LIMITS.name`、`Customer.contact/phone/address/email/wechat/taxNo/bankName/bankAccount` 逐列、`User.username`↔`TEXT_LIMITS.username`、`User.name`↔`USER_NAME_MAX`。remark 归属表不变。

## 4. 验证后提交

```
pnpm --filter @butler/api-contracts build
pnpm gate
pnpm test:packages
pnpm --filter @butler/server test
```

commit message 例：`refactor(text-limits): 客户/用户域限长收编——TEXT_LIMITS 增 username 键、CUSTOMER_TEXT_LIMITS 九键、USER_NAME_MAX；CustomerForm 十处字面量换常量；守卫映射表 +11 条`

## 5. 验收

1. `grep -rnE ':?maxlength="[0-9]+"' client/src/pages/customer` 应为空（全部常量化）。
2. `grep -rn "客户名称', 100\|联系人', 50\|地址', 200" packages/api-contracts/src` 应为空。
3. `pnpm --filter @butler/server test` 全绿（守卫 17 条映射 + remark 归属表），贴关键输出。
4. 守卫故意红一次（临时改一条期望值）验证拦截，改回。

## 6. 风险

数值零变化，typecheck+契约测试双兜底。最易错点：①CustomerForm 字面量与字段的对应关系按绑定判断（数字相同的有 50×4、100×2，别按行号猜）；②`username` 归注册表而不是 system 常量——auth.ts 也在用，走域常量会成环。回滚 = `git revert` 单 commit。
