import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { toCompactForm } from '../src/common/utils/search-forms.js';

function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) {
    throw new Error('DATABASE_URL 未配置（process.env 或 server/.env）');
  }
  return url;
}

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: resolveConnectionString() });
  try {
    let lastId = '0';
    let total = 0;
    let updated = 0;
    let skipped = 0;
    for (;;) {
      const { rows } = await pool.query<{ id: string; spec: string | null; spec_norm: string | null }>(
        'SELECT id::text AS id, spec, spec_norm FROM "products" WHERE id > $1::bigint ORDER BY id ASC LIMIT 1000',
        [lastId],
      );
      if (rows.length === 0) break;
      for (const row of rows) {
        const expected = row.spec == null ? null : toCompactForm(row.spec);
        if (expected === row.spec_norm) continue;
        const res = await pool.query(
          'UPDATE "products" SET spec_norm = $1 WHERE id = $2::bigint AND spec_norm IS NOT DISTINCT FROM $3',
          [expected, row.id, row.spec_norm],
        );
        if (res.rowCount === 1) updated += 1;
        else skipped += 1;
      }
      total += rows.length;
      lastId = rows[rows.length - 1]!.id;
      console.log(`[backfill] products.spec_norm: 累计 ${total} 行，更新 ${updated}，跳过 ${skipped}`);
    }
    console.log(
      `[backfill] products.spec_norm: 完成，共 ${total} 行，更新 ${updated} 行，跳过 ${skipped} 行（读取后被并发改过或已删除，可重跑）`,
    );
  } finally {
    await pool.end();
  }
}

void main();
