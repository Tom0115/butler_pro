/**
 * 商品唯一性键探针（2026-11-02）：把关「名称+规格+品牌 三元组只能有一条档案」这条硬约束还在、且没有被绕过。
 *
 * 背景：防重从「提示 + confirmed 放行」改成数据库唯一索引后，正确性不再靠代码自觉，而是靠 products.dup_key 这一列
 * 与运行时归一化口径始终一致。任何一处漏写都会让约束静默失效（看起来有索引，实际撞不上），所以三条一起验：
 *
 * 判据（任一不满足即非 0 退出）：
 *  1) products 上有唯一索引覆盖 dup_key（indisunique = true）。
 *  2) 一致性：全表 dup_key 与按 name/spec/brand_id 重新计算的值逐行相等（差异 0 行）——
 *     覆盖「某条新写路径没走 toProductData」「归一化函数被改」两类漏写（品牌合并功能已删，无批量重算旁路）。
 *  3) 拒绝重复：事务内插一条与现有商品同键的行，必须被数据库拒（23505）；随后回滚，不落数据。
 *
 * 只读为主：第 3 条在 BEGIN ... ROLLBACK 里做，不落任何业务数据。
 *
 * 用法：pnpm --filter @butler/server probe:dup-key
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { dupKeyOf } from '../src/modules/product/item/product-duplicate.js';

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
    // 1) 唯一索引在不在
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

    // 2) 键与运行时归一化一致
    const { rows } = await client.query<{
      id: string;
      name: string;
      spec: string | null;
      brand_id: string | null;
      dup_key: string;
    }>('SELECT id, name, spec, brand_id, dup_key FROM products');
    const drifted = rows.filter(
      (r) => dupKeyOf(r.name, r.spec, r.brand_id != null ? BigInt(r.brand_id) : null) !== r.dup_key,
    );
    if (drifted.length > 0) {
      const sample = drifted
        .slice(0, 3)
        .map((r) => `#${r.id} ${r.name}`)
        .join('、');
      fail(`${drifted.length} 行 dup_key 与重算值不一致（如 ${sample}）——有写路径没走 toProductData，或归一化函数被改`);
    }

    // 3) 数据库真的会拒（在回滚事务里插一条同键行）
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
        // 空库也要能验：临时造两条同键行
        await client.query(
          `INSERT INTO products (code, name, dup_key, search_text, unit_id, sale_price, status, updated_at) VALUES ('PROBE-A', '探针商品', 'probe|x|', 'probe', (SELECT id FROM units ORDER BY id LIMIT 1), 1, 'enabled', now())`,
        );
        await client.query(
          `INSERT INTO products (code, name, dup_key, search_text, unit_id, sale_price, status, updated_at) VALUES ('PROBE-B', '探针商品', 'probe|x|', 'probe', (SELECT id FROM units ORDER BY id LIMIT 1), 1, 'enabled', now())`,
        );
      } else {
        const r = one.rows[0];
        await client.query(
          `INSERT INTO products (code, name, spec, brand_id, dup_key, search_text, unit_id, sale_price, status, updated_at)
           VALUES ($1, $2, $3, $4, $5, 'probe', $6, $7, 'enabled', now())`,
          [`PROBE-${Date.now()}`, r.name, r.spec, r.brand_id, r.dup_key, r.unit_id, r.sale_price],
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
