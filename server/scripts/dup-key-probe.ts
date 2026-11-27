
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { dupKeyOf } from '../src/modules/product/item/product.service.js';
import { normalizeForDup } from '../src/common/utils/name-dup.js';
import { toDbId } from '../src/common/utils/wire-id.js';

function fail(msg: string): never {
  console.error(`probe:dup-key FAIL — ${msg}`);
  process.exit(1);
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
  const client = await pool.connect();
  try {

    const idx = await client.query<{ indexname: string; indisunique: boolean }>(
      `SELECT i.relname AS indexname, ix.indisunique
         FROM pg_index ix
         JOIN pg_class i ON i.oid = ix.indexrelid
         JOIN pg_class t ON t.oid = ix.indrelid
        WHERE t.relname = 'products'
          AND i.relname = 'products_dup_key_key'`,
    );
    if (idx.rowCount === 0) fail('products 上找不到索引 products_dup_key_key');
    if (!idx.rows[0].indisunique) fail('products_dup_key_key 不是唯一索引（约束形同虚设）');

    const { rows } = await client.query<{
      id: string;
      name: string;
      spec: string | null;
      brand_id: string | null;
      dup_key: string;
    }>('SELECT id, name, spec, brand_id, dup_key FROM products');
    const drifted = rows.filter(
      (r) => dupKeyOf(r.name, r.spec, r.brand_id != null ? toDbId(r.brand_id) : null) !== r.dup_key,
    );
    if (drifted.length > 0) {
      const sample = drifted
        .slice(0, 3)
        .map((r) => `#${r.id} ${r.name}`)
        .join('、');
      fail(`${drifted.length} 行 dup_key 与重算值不一致（如 ${sample}）——有写路径没走 toProductData，或归一化函数被改`);
    }

    const one = await client.query<{
      code: string;
      name: string;
      spec: string | null;
      brand_id: string | null;
      dup_key: string;
      unit_id: string;
      sale_price: string;
    }>('SELECT code, name, spec, brand_id, dup_key, unit_id, sale_price FROM products ORDER BY id LIMIT 1');
    await client.query('BEGIN');
    let rejected = false;
    try {
      if (one.rowCount === 0) {

        await client.query(
          `INSERT INTO products (code, name, name_norm, dup_key, search_text, unit_id, sale_price, status, updated_at) VALUES ('PROBE-A', '探针商品', $1, 'probe|x|', 'probe', (SELECT id FROM units ORDER BY id LIMIT 1), 1, 'enabled', now())`,
          [normalizeForDup('探针商品')],
        );
        await client.query(
          `INSERT INTO products (code, name, name_norm, dup_key, search_text, unit_id, sale_price, status, updated_at) VALUES ('PROBE-B', '探针商品', $1, 'probe|x|', 'probe', (SELECT id FROM units ORDER BY id LIMIT 1), 1, 'enabled', now())`,
          [normalizeForDup('探针商品')],
        );
      } else {
        const r = one.rows[0];
        await client.query(
          `INSERT INTO products (code, name, name_norm, spec, brand_id, dup_key, search_text, unit_id, sale_price, status, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'probe', $7, $8, 'enabled', now())`,
          [`PROBE-${Date.now()}`, r.name, normalizeForDup(r.name), r.spec, r.brand_id, r.dup_key, r.unit_id, r.sale_price],
        );
      }
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== '23505') {
        throw new Error(`插入同键行应被唯一索引拒（23505），实际：${String(code ?? e)}`);
      }
      rejected = true;
    } finally {
      await client.query('ROLLBACK');
    }
    if (!rejected) fail('同键的第二条商品插进去了——唯一索引没有生效');

    console.log(
      `probe:dup-key PASS — 唯一索引在（indisunique）、${rows.length} 行键一致、同键插入被拒（23505）`,
    );
  } finally {
    client.release();
    await pool.end();
  }
}

void main().catch((e) => {
  console.error('probe:dup-key FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
