# 执行方案：validationSummary 两点加固（去死参 max + path 拼接防 symbol 抛错）

> 交给执行 AI 的作业书，单个 commit，改动约 4 行 + 1 个新测试。2026-11-22 用户裁决修两点。
> 审计结论（已核实）：①`max` 形参是死参数——全仓（pipe / zod-error / 测试）无任何调用方传第二参；②zod v4 的 `issue.path` 类型是 `PropertyKey[]`（可含 symbol），`Array.join` 遇 symbol 抛 TypeError，且 `zod-validation.pipe.ts` 的 try/catch 罩的是 `safeParse`、`validationSummary` 在 try **外**——真发生会 500 而非 400。本仓 schema 全绑 JSON wire（字符串键+数字索引），symbol 路径当前不可达，此修是护栏不是修 bug。

## 0. 硬约束

1. **写代码不写注释**（用户铁律）。
2. 只改本方案列出内容；`validation.ts` 头部两条既有注释与 `VALIDATION_DETAILS_MAX` 导出**原样保留**（测试仍 import 它）。
3. 一个 commit，提交前跑绿第 3 节命令。

## 1. 改动：`packages/api-contracts/src/core/validation.ts`

签名收窄（删死参）+ path 拼接防抛，两处：

- `validationSummary(error: z.ZodError, max: number = VALIDATION_DETAILS_MAX)` → `validationSummary(error: z.ZodError)`
- `const details = all.slice(0, max)` → `const details = all.slice(0, VALIDATION_DETAILS_MAX)`
- `field: issue.path.join('.') || '(root)'` → `field: issue.path.map((p) => String(p)).join('.') || '(root)'`

空 path 行为不变（`[].map(String).join('.')` 仍为 `''` → `'(root)'`）；字符串/数字路径的 field 字面量逐字节不变（`String` 对它们是恒等）。

## 2. 测试：`packages/api-contracts/src/tests/validation.test.ts` 补一用例

用真实 schema 复现 symbol 路径（zod v4 record 支持 symbol 键）：

```
test('validationSummary：path 含 symbol 不抛（zod v4 PropertyKey 边界）', () => {
  const sym = Symbol('列');
  const r = z.record(z.symbol(), z.string()).safeParse({ [sym]: 1 });
  assert.equal(r.success, false);
  const s = validationSummary(r.error);
  assert.equal(s.details[0]?.field, String(sym));
});
```

文件已 import `z`；若 `z.record(z.symbol(), …)` 在 4.5.4 不可用（typecheck 红），降级手搓 `new z.ZodError([{ code: 'custom', message: '符号键', path: [sym], input: undefined }])`，断言不变。

## 3. 验证后提交

```
pnpm --filter @butler/api-contracts build
pnpm gate
pnpm test:packages
```

commit message 例：`refactor(contracts): validationSummary 删死参 max；path 拼接经 String 防 zod v4 symbol 路径抛错（pipe try/catch 外的 500 隐患）`

## 4. 验收

1. grep 确认无两参调用残留：`grep -rn "validationSummary(" server/src client/src packages/api-contracts/src --include="*.ts" | grep -v dist`——全部单参。
2. `pnpm test:packages` 全绿（原 4 用例 + 新 symbol 用例），贴关键输出。
3. `git show --stat`：恰好 2 个文件（validation.ts 净改 3 行、validation.test.ts 增 1 用例）。

## 5. 风险

`max` 删除是零行为变化（无人传参）；`String()` 包装对既有路径恒等（JSON wire 下 field 输出逐字节不变，旧测试不红即证）。回滚 = `git revert` 单 commit。
