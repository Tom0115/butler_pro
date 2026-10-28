/**
 * LIKE/ILIKE 通配符转义：把用户输入里的 `\`、`%`、`_` 前加反斜杠，使其按字面匹配。
 *
 * 用途：Prisma 的 `contains` / `startsWith` / `endsWith` 会拼成 `LIKE '%值%'`，
 * 但不会转义值中的通配符——输入一个 `%` 就会命中全部行（语义错误，排查时极难联想）。
 * PostgreSQL 的 LIKE/ILIKE 默认转义符就是反斜杠，故这里只需转义值本身，无需 ESCAPE 子句。
 *
 * 与 raw SQL 侧（product-query.service.ts / inventory.service.ts 手写 `ESCAPE '\\'`）同一
 * 转义字面一致，两条链路对"含 % _ 的关键字"给出相同结果。
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
