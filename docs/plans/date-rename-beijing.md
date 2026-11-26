# 执行方案：date.ts 去 CST 歧义命名

> 交给执行 AI 的作业书，单个 commit，纯改名。
> 来源：外部 AI 评审第 5 条（唯一成立且值得做的一条）——`CST_OFFSET_MS` 的 CST 是著名歧义缩写（美 Central Standard Time / 中国标准时间），`BEIJING_OFFSET_MS` 无歧义。私有函数 `cstParts` 同病同改。
> **甄别记录（防后续会话被同类评审带偏）**：同份评审的第 2 条（"parseDate 与 beijingDayStart 差 8 小时是最大隐患，建议 parseDate 改用 beijingDayStart"）是**方向性错误**——两者的 8 小时之差是刻意的配对规则：parseDate（UTC 零点）配 `@db.Date` 列（UTC 会话下截到正确日），beijingDayStart（东八区零点）配 timestamptz 列的 `[start, +1d)` 窗；照建议修改会让 date 列过滤整体前移一天。该规则**已明文记载于 `docs/conventions/backend.md` 264 行**（"窗口入参折算"句），并被 `probe:tz` 日界分桶钉死——无需新增文档。第 1 条（addDays DST）风险虚高：中国 1991 年废 DST、系统单时区、唯一生产调用方是 `beijingDayStart(to)+1` 固定模式、test:tz 双时区逐字节一致钉死。第 3、4 条为不可达分支理论与纳秒级微优化，均不动。

## 0. 硬约束

1. **写代码不写注释**；只改两个标识符名及其引用，逻辑零变化。
2. 一个 commit，提交前跑绿验证命令。
3. 不动 parseDate / beijingDayStart / addDays / assertCalendarDay 任何逻辑；不动 backend.md（配对规则已在位）。

## 1. 改动清单

`server/src/common/utils/date.ts`（仅此一个文件，常量与函数均未导出、全仓零外部引用，已核实）：

- `const CST_OFFSET_MS = 8 * 60 * 60 * 1000;` → `const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;`
- `cstParts(date: Date)` → `beijingParts(date: Date)`（函数名与定义、`formatDateTime` / `formatDate` 内的调用点同步）。

## 2. 验证后提交

```
pnpm gate
pnpm --filter @butler/server test
```

（date.test.ts 零改动原样通过 = 行为等价证明；双时区 test:tz 链路含在 server 测试内。）

commit message 例：
`refactor(date): CST_OFFSET_MS→BEIJING_OFFSET_MS、cstParts→beijingParts——消除 CST 缩写歧义，纯改名零行为变化`

## 3. 验收

1. `grep -rn "CST_OFFSET_MS\|cstParts" server/src` 为空。
2. gate + server 单测全绿并贴关键输出。
3. `git show --stat`：只改 `date.ts` 一个文件、净改动 ≤ 4 行。

## 4. 风险

纯改名，无外部引用面。回滚 = `git revert` 单 commit。
