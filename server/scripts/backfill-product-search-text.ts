/**
 * 商品 search_text 规范化回填（方案 A，2026-10-28）：把存量商品的 search_text 按新口径
 * buildSearchText（名称/编码/规格/别名 + 拼音；**不含品牌**）重算一遍。
 *
 * 背景：方案 A 起品牌检索信息拆到 search_token，写侧不再把品牌名拼进 products.search_text，
 * 改名也不再重算引用商品。但历史行的 search_text 里仍冻结着旧品牌名——若不清理，品牌改名后
 * 「旧名」仍会经 `search_text LIKE '%旧名%'` 命中这些行（品牌名查询的假命中）。
 * 本脚本一次性把它们重算为「不含品牌」的规范形态，使存量与新写入口径一致。
 *
 * 幂等：只更新与期望值不同的行。不改 updated_at（纯派生列维护，非业务编辑）。
 * 用法：pnpm --filter @butler/server db:backfill:product-search
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { buildSearchText } from '../src/common/utils/search-text.js';

// 与 product-data.ts 的 splitAliasColumn 严格一致（只拆半角逗号、不 trim）——往返解析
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
    for (const r of rows) {
      const expected = buildSearchText({
        name: r.name,
        code: r.code,
        spec: r.spec,
        aliases: splitAliasColumn(r.aliases),
      });
      if (expected !== r.search_text) {
        await pool.query('UPDATE products SET search_text = $1 WHERE id = $2', [expected, r.id]);
        updated++;
      }
    }
    console.log(`backfill product search_text：扫描 ${rows.length} 行，更新 ${updated} 行`);
  } finally {
    await pool.end();
  }
}

void main().catch((e) => {
  console.error('backfill product search_text FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
