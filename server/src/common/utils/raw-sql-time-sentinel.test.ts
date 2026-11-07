import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';



const SELF = 'raw-sql-time-sentinel.test.ts';

function collectOffenders(pattern: RegExp): string[] {
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'generated') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.ts') || entry.name === SELF) continue;
      readFileSync(full, 'utf-8')
        .split('\n')
        .forEach((rawLine, i) => {


          const trimmed = rawLine.trim();
          if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
          if (pattern.test(rawLine.split('//')[0])) offenders.push(`${full}:${i + 1}`);
        });
    }
  };
  walk(join(process.cwd(), 'src'));
  return offenders;
}

describe('raw SQL 时区 cast 哨兵（已知坑 73/⑪）', () => {
  it('全 src 禁止 ::timestamp 裸 cast（一律 ::timestamptz）', () => {
    assert.deepEqual(collectOffenders(/::timestamp(?!tz)/), []);
  });

  it('全 src 禁止 CURRENT_DATE / LOCALTIMESTAMP（业务日界在 JS 侧折算）', () => {
    assert.deepEqual(collectOffenders(/\b(CURRENT_DATE|LOCALTIMESTAMP)\b/), []);
  });
});
