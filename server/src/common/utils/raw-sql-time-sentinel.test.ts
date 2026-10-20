import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 已知坑 73/⑪ 哨兵（源码扫描防线，与 report-sql.test.ts 同模式）：
 * - `::timestamp`（无时区 cast）：timestamptz 列收裸文本按会话时区解释，会话非 UTC 即错 8
 *   小时（2026-10-20 时刻列切 timestamptz 实测）——时刻列 raw 比较一律 ISO 带 Z 串 +
 *   `::timestamptz`，本哨兵让 `::timestamp` 在代码库里结构性不可能复活。
 * - `CURRENT_DATE` / `LOCALTIMESTAMP`：按会话时区取「今天/现在」，会话钉 UTC 后与东八区
 *   业务日错 8 小时——业务日界一律在 JS 侧用 date.ts（固定 +08）折算后传参。
 * 局限：正则扫源码，只能拦「危险写法」本身；形态与列不匹配的语义级错配仍靠 code review
 * 与 time-boundary 探针（真库日界用例）兜底。
 */
// test script 固定在 server/ 目录执行（package.json test），路径以 cwd 锚定
const SELF = 'raw-sql-time-sentinel.test.ts';

function collectOffenders(pattern: RegExp): string[] {
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'generated') continue; // prisma 生成物不扫
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.ts') || entry.name === SELF) continue;
      readFileSync(full, 'utf-8')
        .split('\n')
        .forEach((rawLine, i) => {
          // 注释不扫：哨兵与 date.ts/report.service 的口径注释本身要引用禁用写法作文档；
          // 行尾 // 注释同样剔除（模板字面量 SQL 不会以 // 或 * 起行）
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
