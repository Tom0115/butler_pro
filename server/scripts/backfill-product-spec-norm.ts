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
    for (;;) {
      const { rows } = await pool.query<{ id: string; spec: string | null }>(
        'SELECT id::text AS id, spec FROM "products" WHERE id > $1::bigint ORDER BY id ASC LIMIT 1000',
        [lastId],
      );
      if (rows.length === 0) break;
      for (const row of rows) {
        await pool.query('UPDATE "products" SET spec_norm = $1 WHERE id = $2::bigint', [
          row.spec == null ? null : toCompactForm(row.spec),
          row.id,
        ]);
      }
      total += rows.length;
      lastId = rows[rows.length - 1]!.id;
      console.log(`[backfill] products.spec_norm: 累计 ${total} 行`);
    }
    console.log(`[backfill] products.spec_norm: 完成，共 ${total} 行`);
  } finally {
    await pool.end();
  }
}

void main();
