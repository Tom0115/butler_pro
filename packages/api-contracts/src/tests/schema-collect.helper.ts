// 全仓 schema 收集器（测试专用，2026-10-26）
//
// 从 barrel 深度优先收集所有 ZodType——schema-sweep（文案语言）与 safe-parse-guard
//（不抛异常）两个护栏共用同一份收集逻辑：两套手写收集器必然漂移，一个漏收新 schema
// 另一个却收得到，"护栏全绿"就不再等于"全仓被扫过"（坑 94 的同构问题）。
//
// 本文件不被 index.ts 导出，也不匹配 `*.test.ts` 的测试 glob——它只是被两个测试
// import 的普通模块，不会进 dist（tsup 只以 src/index.ts 为入口）。
import type { z } from 'zod';

// 鸭子类型判定：同时有 safeParse 与 parse 才当 schema（zod v4 的 .def 结构不用碰）
export function isSchema(v: unknown): v is z.ZodType {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as { safeParse?: unknown }).safeParse === 'function' &&
    typeof (v as { parse?: unknown }).parse === 'function'
  );
}

/**
 * 深度优先收集 root 里的全部 schema（含分组对象里的嵌套项，如
 * authContracts.login.bodySchema）。path 用于失败时定位到具体导出名。
 *
 * @param root 收集起点（通常是 `import * as contracts from '../index.js'`）
 * @param out 结果表：schema → 它在 barrel 里的访问路径
 * @param path 当前路径前缀
 * @param depth 当前深度；超过 maxDepth 不再下钻（防分组对象套娃）
 */
export function collectSchemas(
  root: unknown,
  out: Map<z.ZodType, string>,
  path = '',
  depth = 0,
  maxDepth = 3,
): Map<z.ZodType, string> {
  if (root == null || depth > maxDepth) return out;
  if (isSchema(root)) {
    if (!out.has(root)) out.set(root, path);
    return out;
  }
  if (Array.isArray(root)) {
    root.forEach((v, i) => collectSchemas(v, out, `${path}[${i}]`, depth + 1, maxDepth));
    return out;
  }
  if (typeof root === 'object') {
    for (const [k, v] of Object.entries(root)) {
      collectSchemas(v, out, path ? `${path}.${k}` : k, depth + 1, maxDepth);
    }
  }
  return out;
}

// 便捷入口：直接拿到 Map<schema, path>
export function collectAllSchemas(root: unknown, maxDepth = 3): Map<z.ZodType, string> {
  return collectSchemas(root, new Map<z.ZodType, string>(), '', 0, maxDepth);
}
