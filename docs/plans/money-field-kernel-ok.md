# 执行方案：money-field 八谓词收口 kernelOk 组合子

> 交给执行 AI 的作业书，单个 commit。
> 审计结论：`core/money-field.ts` 的 **8 个**私有谓词（isMoneyText / isQuantityText / isDiscountRateText / isTaxRateText / isCanonicalMoney / isCanonicalQuantity / isCanonicalTaxRate / isCanonicalDiscountRate）共享同一副 4 行 try-catch 骨架——`try { 内核校验 } catch { isMoneyError → false；否则 throw }` ×8。差异全在**守卫**（负号拒 / 负零拒 / 无守卫——各是语义，原样保留）与**内核调用形状**（单校验 / canonical 等值 / 双调用）。抽一个私有组合子收掉 8 份骨架，行为逐字等价。
> 红线：`run(value) !== false` 的约定——run 返回 void（assertX）或 string（exactX）都算通过，**只有显式返回 false 才判失败**；canonical 谓词用闭包返回布尔。

## 0. 硬约束

1. 本文件是金额域 wire 边界（正确性关键层）：**行为逐字等价**是验收唯一标准；既有注释原样保留在原位，不增删改。
2. 一个 commit，提交前跑绿验证命令。
3. 只改 `core/money-field.ts` 一个文件；不动 schema 工厂与 money-kernel 的任何再导出。

## 1. 改动清单

### 1.1 新增私有组合子（放 isNegativeZeroText 之后、首个谓词之前）

```ts
// 内核谓词公共骨架：MoneyError → false（非法文本），非 MoneyError 异常原样上抛（真 bug 不吞）；run 返回 void/string 视为通过，显式 false 才失败
function kernelOk(value: string, run: (text: string) => unknown): boolean {
  try {
    return run(value) !== false;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}
```

### 1.2 八个谓词收口（守卫原样，body 换 kernelOk 调用）

```ts
function isMoneyText(value: unknown): boolean {
  if (typeof value !== 'string' || value.startsWith('-')) return false;
  return kernelOk(value, exactMoney);
}

function isQuantityText(value: unknown): boolean {
  if (typeof value !== 'string' || isNegativeZeroText(value)) return false;
  return kernelOk(value, exactQuantity);
}

function isDiscountRateText(value: unknown): boolean {
  if (typeof value !== 'string' || value.startsWith('-')) return false;
  return kernelOk(value, assertDiscountRate);
}

function isTaxRateText(value: unknown): boolean {
  if (typeof value !== 'string' || value.startsWith('-')) return false;
  return kernelOk(value, assertTaxRate);
}

function isCanonicalMoney(value: unknown): boolean {
  if (typeof value !== 'string' || value.startsWith('-')) return false;
  return kernelOk(value, (text) => exactMoney(text) === text);
}

function isCanonicalQuantity(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return kernelOk(value, (text) => exactQuantity(text) === text);
}

function isCanonicalTaxRate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return kernelOk(value, (text) => exactRate(text) === text);
}

function isCanonicalDiscountRate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return kernelOk(value, (text) => {
    assertDiscountRate(text);
    return exactRate(text) === text;
  });
}
```

（每个谓词**上方的既有注释行保持原位不动**；exactRate 需确认已在本文件 import——文件头已 import exactRate，无需改。）

## 2. 验证后提交

```
pnpm --filter @butler/api-contracts build
pnpm test:packages
pnpm gate
```

（test:packages 含契约侧金额 schema 测试——八谓词行为等价的全量证明；gate 兜全链。）

commit message 例：
`refactor(money-field): 八个内核谓词收口 kernelOk 组合子——8 份 try-catch 骨架归一，行为逐字等价`

## 3. 验收

1. `grep -c "isMoneyError(error)) return false" packages/api-contracts/src/core/money-field.ts` = 1（只剩 kernelOk 内那一处）。
2. `grep -c "kernelOk(value" packages/api-contracts/src/core/money-field.ts` = 8。
3. `pnpm test:packages` + gate 全绿并贴关键输出。
4. `git show --stat`：恰好 1 个文件；净减约 20 行。

## 4. 风险

行为等价性由三重保证：守卫逐字未动、run 的 void/string/false 三态语义与原 body 一致（assertX 原本就忽略返回值、exactX 原本就忽略返回值或做等值比较）、契约金额测试全量盖。最易错点：①isQuantityText 的守卫是**负零**不是负号（数量允许负数）；②isCanonicalQuantity/TaxRate/DiscountRate **无**负号守卫（canonical 负数量合法）——别"顺手统一"守卫，那会改变行为。回滚 = `git revert` 单 commit。
