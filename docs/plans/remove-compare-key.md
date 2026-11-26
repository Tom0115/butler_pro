# 执行方案：删除 text-field.ts 的 toCompareKey 死码

> 交给执行 AI 的作业书，单个 commit，纯删除。
> 审计结论：`toCompareKey` 的 `@deprecated` 注释自述"运行时零调用，保留仅为历史契约测试参考"——**保留理由不成立**：全仓（api-contracts 源码与测试 / server / client / e2e）零 import，它援引的 `compare-key-contract.test.ts` 只在头注释里提到它、测的是 `normalizeForDup`。唯一存在痕迹是 dist 星号再导出的产物。功能已被 `normalizeForDup`（name_norm 方案，2026-11-11）取代。
> 无迁移、无行为变化（零调用方）。

## 0. 硬约束

1. 只删本方案列出的内容；text-field.ts 其余函数与注释一律不动。
2. 一个 commit，提交前跑绿验证命令。

## 1. 改动清单

### 1.1 `packages/api-contracts/src/core/text-field.ts`

整段删除（约 76-81 行）：

```
// 派生的比对键（不落库）：全角换半角 + 小写，放宽到"肉眼看着一样就算同一个"。
// @deprecated 档案判重已统一用 normalizeForDup（name_norm 列，删全部空白），本函数运行时零调用，保留仅为历史契约测试参考。
export function toCompareKey(s: unknown): string {
  if (!s) return '';
  return foldFullwidth(toSingleLine(s)).toLowerCase();
}
```

（连同函数前的两行注释一起删。`foldFullwidth` / `toSingleLine` 各有其他消费方，不受影响——已核实。）

### 1.2 `server/src/modules/product/item/__tests__/compare-key-contract.test.ts`

头注释第三句"旧 toCompareKey（保留内部空格）已弃用，运行时零调用，勿再按旧口径改回。"删除（函数已不存在，留句成悬空引用；历史进 commit message）。测试本体与断言零改动。

### 1.3 重建产物

`pnpm --filter @butler/api-contracts build`——`toCompareKey` 随星号再导出自动退出公共面（index.ts 无具名导出，已核实，无需改动）。

## 2. 验证后提交

```
pnpm --filter @butler/api-contracts build
pnpm lint
pnpm test:packages
```

commit message 例：
`refactor(text-field): 删除 toCompareKey 死码——@deprecated 保留理由（历史契约测试参考）不成立，全仓零 import，判重已由 normalizeForDup 承担`

## 3. 验收

1. 残留清零 grep（应为空）：`grep -rn "toCompareKey" packages/api-contracts/src server/src client/src e2e --include="*.ts"`
2. `pnpm test:packages` 全绿（text-field 相关契约测试零改动通过）。
3. `git show --stat`：恰好 2 个文件（text-field.ts 净删 6 行、compare-key-contract.test.ts 净删 1 行）。

## 4. 风险

零调用方删除，typecheck 全兜底。回滚 = `git revert` 单 commit。
