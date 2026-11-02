// LIKE 通配符转义：把 % _ 与反斜杠前加反斜杠按字面匹配——Prisma contains 拼 LIKE 但不转义，输入一个 % 就命中全表；与 raw SQL 侧 ESCAPE 字面一致
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
