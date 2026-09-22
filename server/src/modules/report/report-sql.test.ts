import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 已知坑⑬哨兵（集成测试落地前的源码扫描防线）：
 * Postgres numeric 乘法聚合 scale 相加（qty 12,2 × cost_price 12,4 → 乘积 6 位小数），
 * 裸 SUM(...)::text 会产出 dec() 形态预检拒绝的超位宽文本，令报表端点 500（2026-09-05 实际发生过）。
 * 规则：report.service.ts 中"同一行带乘法的 SUM(...)::text"必须包 ROUND(..., 2)
 * （Postgres ROUND 半远离零，与 money.ts HALF_UP 同口径）。
 * 局限：仅扫单行 SQL；testing.md 集成测试（Docker PG）建立后由真库用例接管本文件职责。
 */
// test script 固定在 server/ 目录执行（package.json test），路径以 cwd 锚定；
// 不用 import.meta——server 按 CJS 语义编译，tsc 直接报 TS1470
const source = readFileSync(join(process.cwd(), 'src/modules/report/report.service.ts'), 'utf-8');

describe('report raw SQL 乘法聚合收口（已知坑⑬哨兵）', () => {
  it('带乘法的 SUM(...)::text 必须包 ROUND(..., 2)', () => {
    const offenders = source
      .split('\n')
      .map((line, i) => ({ line, no: i + 1 }))
      .filter(({ line }) => /SUM\(.*\*.*::text/.test(line))
      .filter(({ line }) => !/ROUND\(.*SUM\(/.test(line))
      .map(({ no }) => `report.service.ts:${no}`);
    assert.deepEqual(offenders, []);
  });
});
