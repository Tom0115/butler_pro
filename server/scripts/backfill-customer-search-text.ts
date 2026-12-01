
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { buildCustomerSearchText } from '../src/modules/customer/customer-search-text.js';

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
      contact: string | null;
      phone: string | null;
      search_text: string;
    }>('SELECT id, name, contact, phone, search_text FROM customers ORDER BY id');
    let updated = 0;
    let skipped = 0;
    for (const r of rows) {
      const token = buildCustomerSearchText({ name: r.name, contact: r.contact, phone: r.phone });
      if (token === r.search_text) continue;
      const res = await pool.query(
        'UPDATE customers SET search_text = $1 WHERE id = $2 AND search_text IS NOT DISTINCT FROM $3',
        [token, r.id, r.search_text],
      );
      if (res.rowCount === 1) updated += 1;
      else skipped += 1;
    }
    const { rows: emptyRows } = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM customers WHERE search_text = ''",
    );
    if (emptyRows[0]?.count !== '0') {
      throw new Error(`仍有 ${emptyRows[0]?.count ?? '?'} 行 search_text 为空`);
    }
    console.log(
      `backfill customer search_text：扫描 ${rows.length} 行，更新 ${updated} 行，跳过 ${skipped} 行（读取后被并发改过或已删除，可重跑）`,
    );
  } finally {
    await pool.end();
  }
}

void main().catch((e) => {
  console.error('backfill customer search_text FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
