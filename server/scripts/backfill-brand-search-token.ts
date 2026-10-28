/**
 * 品牌检索令牌回填（方案 A，2026-10-28）：把 search_token 置为
 * buildBrandSearchText(name)（名称 + 拼音全拼 + 首字母）。
 *
 * 背景：迁移 20261028000014_brand_search_token 只加列（NOT NULL DEFAULT ''），SQL 无法生成拼音；
 * 存量品牌需要在部署后跑一次本脚本，否则老品牌的品牌词检索会失效（商品自身名称/编码/别名仍可搜）。
 * 幂等：只更新与期望值不同的行，可重复执行。
 *
 * 用法：pnpm --filter @butler/server db:backfill:brand-token
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { buildBrandSearchText } from '../src/common/utils/search-text.js';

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
    const { rows } = await pool.query<{ id: string; name: string; search_token: string }>(
      'SELECT id, name, search_token FROM brands ORDER BY id',
    );
    let updated = 0;
    for (const r of rows) {
      const token = buildBrandSearchText(r.name);
      if (token !== r.search_token) {
        await pool.query('UPDATE brands SET search_token = $1 WHERE id = $2', [token, r.id]);
        updated++;
      }
    }
    console.log(`backfill brand search_token：扫描 ${rows.length} 行，更新 ${updated} 行`);
  } finally {
    await pool.end();
  }
}

void main().catch((e) => {
  console.error('backfill brand search_token FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
