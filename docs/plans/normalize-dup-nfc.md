# 执行方案：normalizeForDup 补 NFC 自洽化 + 专属测试

> 交给执行 AI 的作业书，单个 commit，两件事：
> ① `normalizeForDup` 管线补 `.normalize('NFC')`——现状靠"所有写路径先过 requiredTextField/importColumn（内含 cleanText 的 NFC）"这个**隐式前提**撑着（已核实品牌/单位/客户/导入全部成立）；未来任何新调用方直接喂未清洗字符串时，NFD 组合字符（`e`+`\u0301`）与 NFC（`é`）会算出不同 name_norm → 判重漏放。前置 NFC 把前提变成自洽保证：对已 NFC 输入零变化（幂等保持）、零迁移。
> ② 新建专属测试（现有覆盖仅 server 侧 `compare-key-contract.test.ts` 与 text-field.test.ts 的标题提及，api-contracts 内无直接断言），钉住组合字符语义防将来被"简化"。
> 管线其余维度（零宽/全角/全空白/大小写/幂等）已核查完整，不动。

## 0. 硬约束

1. **写代码不写注释**；只做本方案列出的改动。
2. 一个 commit，提交前跑绿验证命令。
3. 不动 stripInvisible / foldFullwidth / toLowerCase / 删空白——只加 NFC 一段；**顺序必须 NFC 在最前**（与 cleanText 的 `raw.normalize('NFC')` 同构：先正规化再清洗）。

## 1. 改动清单

### 1.1 `packages/api-contracts/src/core/normalize-dup.ts`

```ts
export function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';

  return foldFullwidth(stripInvisible(s.normalize('NFC')))
    .replace(/\s+/g, '')
    .toLowerCase();
}
```

### 1.2 新建 `packages/api-contracts/src/tests/normalize-dup.test.ts`

照 `date-string.test.ts` 同款骨架（node:test + node:assert/strict，从 `'../core/normalize-dup.js'` 导入），五条用例：

1. **组合字符判同（本次补强的核心语义）**：`normalizeForDup('e\u0301') === normalizeForDup('é')`（NFD 与 NFC 的 é 同 key）。
2. **全角 + 全空白删除（既有口径回归）**：`normalizeForDup('Ａｂｃ　Ｄ') === normalizeForDup('abcd')`（含全角空格折半角后全删）。
3. **幂等**：任取一例（如 `'Ａｂｃ　Ｄ'`）断言 `f(f(x)) === f(x)`。
4. **null / undefined / 空串 → ''**。
5. **全空白串（含全角空格）→ ''**。

## 2. 验证后提交

```
pnpm --filter @butler/api-contracts build
pnpm test:packages
pnpm gate
```

（build 让 server 侧引用拿到新产物；gate 全链兜底。既有存量数据零影响：所有已写库的 name_norm 均来自已 NFC 化的输入，函数对它们输出不变。）

commit message 例：
`refactor(normalize-dup): 管线前置 NFC——组合字符判同不再依赖上游清洗的隐式前提，补专属测试钉语义`

## 3. 验收

1. 新测试五用例全绿（含组合字符判同）。
2. `pnpm test:packages` 全绿（text-field / compare-key-contract 等既有用例零改动通过——幂等性证明）。
3. `git show --stat`：normalize-dup.ts（净增 1 行内）+ 新测试文件，共 2 文件。

## 4. 风险

NFC 对已 NFC 输入是恒等变换（上游全走 cleanText，存量 name_norm 不受影响，无需数据迁移）；幂等性由测试钉住。最易错点：NFC 加在 stripInvisible 之后（顺序反了组合字符仍可能被拆着看）。回滚 = `git revert` 单 commit。
