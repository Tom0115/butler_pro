# 执行方案：like-escape 家族补完——新增 prefixPattern + 六处手拼收口

> 交给执行 AI 的作业书，单个 commit。
> 背景：`escapeLikePattern` / `containsPattern` 已单源；前缀模式 `${escapeLikePattern(x)}%` 仍手拼 **4 处**（customer 精确档、search-core 编码前缀、rank-sql 名称/规格前缀），另有上轮 keyword 消重方案的漏网 **2 处** contains 手拼（`brand-keyword.ts`——上轮范围是三个 service，它当时还住在 utils 不在范围；utils 归域搬迁后已到 master-data）。收口后手拼点清零，"漏 escape 搜 % 命中全表"历史坑的复发面归零。
> 纯收口：所有产出的 pattern 字符串逐字符不变。

## 0. 硬约束

1. **写代码不写注释**；只换构造方式，逻辑零变化。
2. 一个 commit，提交前跑绿验证命令。
3. 不加 suffix 模式（全仓零使用）、不动空串守卫（调用方职责）。

## 1. 改动清单

### 1.1 `server/src/common/utils/like-escape.ts` 新增

```ts
export function prefixPattern(value: string): string {
  return `${escapeLikePattern(value)}%`;
}
```

`like-escape.test.ts` 补一条：`prefixPattern('a%b')` === `'a\\%b%'`。

### 1.2 四处前缀手拼换用

- `server/src/modules/customer/customer.service.ts`（约 131 行）：`` const prefix = `${escapeLikePattern(exact)}%`; `` → `const prefix = prefixPattern(exact);`
- `server/src/modules/product/item/product-search-core.ts`（约 28 行）：`` codePrefixPattern: `${escapeLikePattern(first?.raw ?? '')}%`, `` → `codePrefixPattern: prefixPattern(first?.raw ?? ''),`
- `server/src/modules/product/item/product-rank-sql.ts`（约 17、19 行）：`nameNormPrefix` / `specNormPrefix` 两行同款换用。

### 1.3 两处 contains 漏网换用

`server/src/modules/product/master-data/brand-keyword.ts`：

- 约 36 行：`` const rawPattern = `%${escapeLikePattern(phrase.raw)}%`; `` → `const rawPattern = containsPattern(phrase.raw);`
- 约 39 行：`` Prisma.sql`${a}.search_text LIKE ${`%${escapeLikePattern(phrase.compact)}%`}` `` → 内层换 `containsPattern(phrase.compact)`。

### 1.4 import 调整

上述四个文件按换用后的实际引用调整（`escapeLikePattern` 若无残留使用则从 import 中移除；行号允许 ±1 漂移，typecheck 兜底）。

## 2. 验证后提交

```
pnpm gate
pnpm --filter @butler/server test
```

（pattern 字符串逐字符等价；检索行为由 `probe:search` / `probe:brand-search` 盖真库——纯收口可不跑，若求稳可补跑这两个。）

commit message 例：
`refactor(like-escape): 补 prefixPattern 家族第三件、六处手拼收口（4 前缀 + 2 contains 漏网）——pattern 逐字符不变`

## 3. 验收

1. 手拼清零 grep（应为空）：
   ```
   grep -rn '`\${escapeLikePattern' server/src --include="*.ts" | grep -v "common/utils/like-escape"
   ```
2. `grep -rn "prefixPattern" server/src --include="*.ts"` 命中：定义 1 + 测试 1 + 使用 4。
3. gate + server 单测全绿并贴关键输出（like-escape 新用例通过）。
4. `git show --stat`：like-escape.ts / .test.ts / customer.service / product-search-core / product-rank-sql / brand-keyword，共 6 文件。

## 4. 风险

纯收口，pattern 逐字符不变，typecheck 兜底。最易错点：rank-sql 两行是 `nameNorm` / `specNorm` 别名别张冠李戴；brand-keyword 39 行是模板字符串内嵌套模板，换用时只动内层。回滚 = `git revert` 单 commit。
