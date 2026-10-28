/**
 * 品牌两段式检索 EXPLAIN 探针（2026-10-28）：把关「方案 A 的两段式查询确实能命中索引」。
 *
 * 背景：品牌名从 products.search_text 拆到 search_token 后，商品搜索改成
 * 「先在 brands 解析品牌词 → brand_id 集合，再 products 单表 (search_text LIKE ? OR brand_id IN (...))」。
 * 这条路必须走 BitmapOr 组合两枚索引（products_search_text_trgm_idx + products_brand_id_idx），
 * 不能退化成 Seq Scan。
 *
 * 判据（任一不满足即非 0 退出）：
 *  1) products 表存在两枚索引；brands 表存在 search_token 列。
 *  2) 在 enable_seqscan=off 的只读事务里 EXPLAIN 两段式查询，计划必须同时出现两枚索引名
 *     （关 seqscan 是为了在小库上也能验证「索引可用」——量级小时规划器本会直接 Seq Scan）。
 *
 * 只读：全程 BEGIN ... ROLLBACK，不落任何业务数据。
 *
 * 用法：pnpm --filter @butler/server probe:brand-search
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';

function fail(msg: string): never {
  console.error(`probe:brand-search FAIL — ${msg}`);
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

const TEXT_IDX = 'products_search_text_trgm_idx';
const BRAND_IDX = 'products_brand_id_idx';

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: resolveConnectionString() });
  const client = await pool.connect();
  try {
    // 1) 结构前置
    const idx = await client.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'products'`,
    );
    const names = new Set(idx.rows.map((r) => r.indexname));
    if (!names.has(TEXT_IDX)) fail(`缺索引 ${TEXT_IDX}（全文检索会退化为 Seq Scan）`);
    if (!names.has(BRAND_IDX)) fail(`缺索引 ${BRAND_IDX}（品牌两段式无法走 btree）`);
    const col = await client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'brands' AND column_name = 'search_token'`,
    );
    if (col.rowCount === 0) fail('search_token 列不存在（方案 A 迁移未应用？）');

    // 2) 只读事务里关 seqscan，验证两段式查询的 OR 会走 BitmapOr（两枚索引同时可用）
    await client.query('BEGIN');
    await client.query('SET LOCAL enable_seqscan = off');
    const plan = await client.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN
         SELECT id FROM products
          WHERE (search_text LIKE '%zhengtai%' OR brand_id IN (1, 2, 3))`,
    );
    await client.query('ROLLBACK');
    const text = plan.rows.map((r) => r['QUERY PLAN']).join('\n');

    if (!text.includes(TEXT_IDX)) fail(`两段式查询未用到 ${TEXT_IDX}：\n${text}`);
    if (!text.includes(BRAND_IDX)) fail(`两段式查询未用到 ${BRAND_IDX}：\n${text}`);

    console.log(`probe:brand-search PASS — 两段式查询同时命中 ${TEXT_IDX} + ${BRAND_IDX}`);
    console.log(
      text
        .split('\n')
        .slice(0, 8)
        .map((l) => '  ' + l)
        .join('\n'),
    );
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
