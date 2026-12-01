
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { dupKeyOf } from '../src/modules/product/item/product-write.js';
import { toDbId } from '../src/common/utils/wire-id.js';

function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) throw new Error('DATABASE_URL 未配置（process.env 或 server/.env）');
  return url;
}

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: resolveConnectionString() });
  try {
    const { rows } = await pool.query<{
      id: string;
      name: string;
      spec: string | null;
      brand_id: string | null;
      dup_key: string | null;
    }>('SELECT id, name, spec, brand_id, dup_key FROM products ORDER BY id');
    let updated = 0;
    let skipped = 0;
    for (const r of rows) {
      const key = dupKeyOf(r.name, r.spec, r.brand_id != null ? toDbId(r.brand_id) : null);
      if (key === r.dup_key) continue;
      const res = await pool.query(
        'UPDATE products SET dup_key = $1 WHERE id = $2 AND dup_key IS NOT DISTINCT FROM $3',
        [key, r.id, r.dup_key],
      );
      if (res.rowCount === 1) updated += 1;
      else skipped += 1;
    }
    console.log(
      `backfill product dup_key：扫描 ${rows.length} 行，更新 ${updated} 行，跳过 ${skipped} 行（读取后被并发改过或已删除，可重跑）`,
    );
  } finally {
    await pool.end();
  }
}

void main().catch((e) => {
  console.error('backfill product dup_key FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
