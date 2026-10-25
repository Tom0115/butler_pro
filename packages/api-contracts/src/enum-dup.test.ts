// 防回潮守护（随 pnpm test:packages）：同一文件内引用同一组枚举值的 z.enum 至多一个实例
// （catalog 三件套已清零；目标态 = 台账清空）。台账与实际必须精确相等——
// 新增重复直接红；主动收敛后也要回来改小台账，保持台账诚实。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 已知债台账：文件（相对 src/）→ { z.enum 实参去空白形态: 现存实例数 }
const DEBT_LEDGER: Record<string, Record<string, number>> = {
  'fund.ts': { "'completed','cancelled'": 2 },
  'inventory.ts': { 'PRODUCT_STATUS.ENABLED,PRODUCT_STATUS.DISABLED': 2 },
  'partner.ts': { 'CUSTOMER_STATUS.ENABLED,CUSTOMER_STATUS.DISABLED': 4 },
  'product/product.ts': { 'PRODUCT_STATUS.ENABLED,PRODUCT_STATUS.DISABLED': 5 },
  'sales.ts': {
    "'pending','completed','cancelled'": 2,
    "'none','invoiced'": 2,
  },
  'system.ts': { 'USER_STATUS.ENABLED,USER_STATUS.DISABLED': 2 },
};

test('同一文件内同一组 z.enum 实参不重复（台账外 ≤1、台账内精确相等）', () => {
  const srcDir = fileURLToPath(new URL('.', import.meta.url));
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      return e.isDirectory() ? walk(p) : p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
    });

  const actual: Record<string, Record<string, number>> = {};
  for (const file of walk(srcDir)) {
    const rel = path.relative(srcDir, file).split(path.sep).join('/');
    const content = fs.readFileSync(file, 'utf8');
    const counts = new Map<string, number>();
    for (const m of content.matchAll(/z\.enum\(\[([^\]]+)\]\)/g)) {
      const key = m[1].replace(/\s+/g, '');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, n] of counts) {
      if (n > 1 || DEBT_LEDGER[rel]?.[key] != null) {
        (actual[rel] ??= {})[key] = n;
      }
    }
  }
  assert.deepEqual(actual, DEBT_LEDGER, 'z.enum 重复面与台账不一致：要么新增了重复，要么收敛后忘了改小台账');
});
