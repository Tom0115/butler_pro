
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
const BRAND_TOKEN_TRGM = 'brands_search_token_trgm_idx';
const BRAND_NAME_TRGM = 'brands_name_trgm_idx';

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: resolveConnectionString() });
  const client = await pool.connect();
  try {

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


    const bIdx = await client.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'brands'`,
    );
    const bNames = new Set(bIdx.rows.map((r) => r.indexname));
    if (!bNames.has(BRAND_TOKEN_TRGM)) fail(`缺索引 ${BRAND_TOKEN_TRGM}（品牌关键字会全表扫）`);
    if (!bNames.has(BRAND_NAME_TRGM)) fail(`缺索引 ${BRAND_NAME_TRGM}（OR 的 name 分支无索引时整条查询退化）`);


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


    await client.query('BEGIN');
    await client.query('SET LOCAL enable_seqscan = off');
    await client.query('SET LOCAL enable_indexscan = off');
    const brandPlan = await client.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN
         SELECT id FROM brands
          WHERE (search_token LIKE '%zhengtai%' OR name ILIKE '%zhengtai%')
          ORDER BY id ASC LIMIT 20`,
    );
    await client.query('ROLLBACK');
    const brandText = brandPlan.rows.map((r) => r['QUERY PLAN']).join('\n');
    if (!brandText.includes('BitmapOr')) fail(`品牌关键字未走 BitmapOr（OR 的分支应有索引）：\n${brandText}`);
    if (!brandText.includes(BRAND_TOKEN_TRGM)) fail(`品牌关键字未用到 ${BRAND_TOKEN_TRGM}：\n${brandText}`);
    if (!brandText.includes(BRAND_NAME_TRGM)) fail(`品牌关键字未用到 ${BRAND_NAME_TRGM}：\n${brandText}`);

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
