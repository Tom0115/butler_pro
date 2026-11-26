# 执行方案：删除死文件 date-window.ts

> 交给执行 AI 的作业书，单个 commit，纯删除。
> 审计结论：`server/src/common/utils/date-window.ts` 的两个导出 `dateColumnWindow` / `instantDayWindow` **生产代码零消费方**（唯一引用是它自己的测试）——消费方大概率随 2026-11-18 采购模块删除那轮消失。连带核查：删除后 `beijingDayStart` / `addDays` / `parseDate` 仍各有 `log.service` / sale 双 support 的真实消费方，**不构成连带删除**；`date.ts` 五导出全活，零死码，不动、不换库。
> 无迁移、无契约改动、无文档回写（conventions / pitfalls-index / structure.md 均未提及 date-window，已核实；archive 不动）。

## 0. 硬约束

1. 只删本方案列出的两个文件，不动 `date.ts` 与任何其他 utils 文件。
2. 一个 commit，提交前跑绿验证命令。

## 1. 改动清单

1. 删除 `server/src/common/utils/date-window.ts`。
2. 删除 `server/src/common/utils/date-window.test.ts`。

## 2. 验证后提交

```
pnpm gate
pnpm --filter @butler/server test
```

（`node --test` 按 glob 发现，测试数相应减少；typecheck 兜底确认无隐藏引用。）

commit message 例：
`refactor(utils): 删除死文件 date-window——两导出生产零消费方（随采购模块删除而绝迹），date.ts 全活不动`

## 3. 验收

1. 残留清零 grep（应为空）：`grep -rn "date-window\|dateColumnWindow\|instantDayWindow" server/src docs/conventions docs/pitfalls-index.md`
2. `ls server/src/common/utils/` 无 date-window 两文件；`date.ts` / `date.test.ts` 原样。
3. gate + server 单测全绿并贴关键输出（用例总数较删前少 date-window 的用例数）。
4. `git show --stat`：恰好 2 个文件、全为删除。

## 4. 风险

零行为风险（死码删除，typecheck 全兜底）。回滚 = `git revert` 单 commit。
