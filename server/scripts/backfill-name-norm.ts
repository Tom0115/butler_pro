import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { normalizeForDup } from '../src/common/utils/name-dup.js';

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

type Row = { id: string; name: string; parentId?: string | null };

async function backfillTable(
  pool: Pool,
  table: string,
  sql: string,
  scopeKey: (row: Row) => string,
): Promise<boolean> {
  const { rows } = await pool.query<Row>(sql);
  const seen = new Map<string, Row>();
  const conflicts: Array<{ key: string; a: Row; b: Row }> = [];
  for (const row of rows) {
    const key = scopeKey(row);
    const prev = seen.get(key);
    if (prev) conflicts.push({ key, a: prev, b: row });
    else seen.set(key, row);
  }
  if (conflicts.length > 0) {
    console.error(`[backfill] ${table} 归一后重名冲突 ${conflicts.length} 组，未写入：`);
    for (const c of conflicts) {
      console.error(
        `  key=${JSON.stringify(c.key)}  id=${c.a.id}「${c.a.name}」 <> id=${c.b.id}「${c.b.name}」`,
      );
    }
    process.exitCode = 1;
    return false;
  }
  for (const row of rows) {
    await pool.query(`UPDATE "${table}" SET name_norm = $1 WHERE id = $2`, [
      normalizeForDup(row.name),
      row.id,
    ]);
  }
  console.log(`[backfill] ${table}: 扫描 ${rows.length} 行，已写入 name_norm`);
  return true;
}

async function main() {
  const pool = new Pool({ connectionString: resolveConnectionString() });
  try {
    for (const table of ['brands', 'units', 'customers'] as const) {
      const ok = await backfillTable(
        pool,
        table,
        `SELECT id::text AS id, name FROM "${table}"`,
        (row) => normalizeForDup(row.name),
      );
      if (!ok) return;
    }
    const ok = await backfillTable(
      pool,
      'categories',
      'SELECT id::text AS id, name, parent_id::text AS "parentId" FROM "categories"',
      (row) => `${row.parentId ?? 'root'}\u0000${normalizeForDup(row.name)}`,
    );
    if (!ok) return;
  } finally {
    await pool.end();
  }
}

void main();
