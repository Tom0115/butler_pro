
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { buildProductSearchText } from '../src/modules/product/item/product-search-text.js';

function splitAliasColumn(raw: string | null): string[] {
  return raw ? raw.split(',').filter(Boolean) : [];
}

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
      code: string;
      name: string;
      spec: string | null;
      aliases: string | null;
      search_text: string;
    }>('SELECT id, code, name, spec, aliases, search_text FROM products ORDER BY id');
    let updated = 0;
    let skipped = 0;
    for (const r of rows) {
      const expected = buildProductSearchText({
        name: r.name,
        code: r.code,
        spec: r.spec,
        aliases: splitAliasColumn(r.aliases),
      });
      if (expected === r.search_text) continue;
      const res = await pool.query(
        'UPDATE products SET search_text = $1 WHERE id = $2 AND search_text IS NOT DISTINCT FROM $3',
        [expected, r.id, r.search_text],
      );
      if (res.rowCount === 1) updated += 1;
      else skipped += 1;
    }
    console.log(
      `backfill product search_text：扫描 ${rows.length} 行，更新 ${updated} 行，跳过 ${skipped} 行（读取后被并发改过或已删除，可重跑）`,
    );
  } finally {
    await pool.end();
  }
}

void main().catch((e) => {
  console.error('backfill product search_text FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
