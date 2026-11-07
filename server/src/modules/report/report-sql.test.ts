import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';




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
