# 执行方案：date-field.ts 清扫（dateString 更名对齐家族 + refineDateWindow 删死参）

> 交给执行 AI 的作业书，单个 commit，纯改名 + 删死参，零行为变化。2026-11-22 审计裁决。
> 两点：①`dateString` 是 core 里唯一不带 `Schema` 后缀的小驼屏单例（家族现状：`newPasswordSchema`/`productStatusSchema`/`settlementSchema`/`inventoryBizTypeSchema` 全带，工厂族带 `Field`）→ 更名 `dateStringSchema`；②`refineDateWindow` 的 `message` 形参是死参数——3 个调用方（sales/sale-return/system）全部只传 3 参走默认值。
> 已核实：`dateString` 在 server/client/e2e **零外部消费**，全部引用在 api-contracts 包内 5 文件 + 3 行 canonical 文档；根 barrel 是 `export *`，更名自动生效无需改 index；测试断言的默认文案 `开始日期不能晚于结束日期` 硬编码后依旧成立。

## 0. 硬约束

1. **写代码不写注释**（用户铁律）；注释里既有的 `dateString` 字样同步替换为新名（防悬空引用），不新增注释。
2. 0099 年已知限制（`date-string.test.ts:83` 用例与注释）**原样保留**——那是 2026-10-21 的"记录在此不修"裁决，本方案不翻案。
3. 一个 commit，提交前跑绿第 3 节命令。

## 1. 改动：`packages/api-contracts/src/core/date-field.ts`

- `export const dateString = z…` → `export const dateStringSchema = z…`（链体不动）。
- `refineDateWindow` 签名删第四参 `message = '开始日期不能晚于结束日期'`，refine 参数里 `{ message, path: [toKey] }` → `{ message: '开始日期不能晚于结束日期', path: [toKey] }`。谓词函数零改动。

## 2. 消费方改写（5 源文件 + 测试 + 2 文档）

| 文件 | 改动 |
|---|---|
| `src/system.ts` | import 行 + 2 处使用（LogListQuery 的 startDate/endDate） |
| `src/sales/sales.ts` | import 行 + 2 处使用（saleDate） |
| `src/sales/sale-return.ts` | import 行 + 2 处使用（returnDate） |
| `src/sales/sales-query-base.ts` | import 行 + 2 处使用（dateFrom/dateTo） |
| `src/tests/date-string.test.ts` | import + 全部使用点 + describe 标签 `dateString（日历日入参）` 同步 + 注释字样；文件名**不改**（按域命名） |
| `docs/conventions/backend.md` | 260 行 `date-field.ts（dateString/refineDateWindow）`、263 行 `一律用 dateString` 两处字样 |
| `docs/conventions/testing.md` | 43 行 `dateString 必须拒绝…` 字样 |

## 3. 验证后提交

```
pnpm --filter @butler/api-contracts build
pnpm gate
pnpm test:packages
```

commit message 例：`refactor(contracts): date-field 清扫——dateString 更名 dateStringSchema 对齐字段校验器家族后缀；refineDateWindow 删死参 message（3 调用方全走默认）`

## 4. 验收

1. 残留清零 grep（词边界防误伤新名，应为空）：
   `grep -rn "\bdateString\b" packages/api-contracts/src docs/conventions server/src client/src --include="*.ts" --include="*.md" | grep -v dist`
2. `grep -rn "refineDateWindow($" packages/api-contracts/src --include="*.ts" | grep -v tests | grep -v core`——3 个调用点，均 3 参收尾。
3. `pnpm test:packages` 全绿（date-string 全组 + 窗口组，行为零变化），贴关键输出。
4. `git show --stat`：8 个文件，全部为改名性/删参性 diff。

## 5. 风险

零行为变化；typecheck 兜住全部漏改（含 e2e 契约链）。最易错点：①测试文件里 `dateString` 出现在注释与 describe 标签里，grep 词边界能扫出但不会红——按第 4.1 条人工清；②backend.md 263 行那句长段落里只改 `dateString` 字样，别动句式。回滚 = `git revert` 单 commit。
