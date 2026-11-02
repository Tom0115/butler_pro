/**
 * 商品唯一性键回填（2026-11-02）：把 dup_key 置为 dupKeyOf(name, spec, brand_id)。
 *
 * 背景：迁移 20261102000027_product_dup_key_add 只加可空列——键要靠 JS 归一化（剥不可见 / 全角折半角 / 删空白 / 小写），
 * SQL 复刻不出同一语义；回填完才能由 20261102000028_product_dup_key_unique 收紧成 NOT NULL + 唯一索引。
 * 幂等：只更新与期望值不同的行，可重复执行（中途失败重跑即续）。
 *
 * 用法：pnpm --filter @butler/server db:backfill:product-dup-key
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { dupKeyOf } from '../src/modules/product/item/product-duplicate.js';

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
    for (const r of rows) {
      const key = dupKeyOf(r.name, r.spec, r.brand_id != null ? BigInt(r.brand_id) : null);
      if (key !== r.dup_key) {
        await pool.query('UPDATE products SET dup_key = $1 WHERE id = $2', [key, r.id]);
        updated++;
      }
    }
    console.log(`backfill product dup_key：扫描 ${rows.length} 行，更新 ${updated} 行`);
  } finally {
    await pool.end();
  }
}

void main().catch((e) => {
  console.error('backfill product dup_key FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
