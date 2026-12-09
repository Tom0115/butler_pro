import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../src/common/prisma/prisma.service.js';
import { normalizeForDup } from '@butler/api-contracts';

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

const TABLES = ['brands', 'units', 'customers', 'categories'] as const;

const EXPECTED_INDEXES = [
  'brands_name_norm_key',
  'units_name_norm_key',
  'customers_name_norm_key',
  'categories_name_parent_norm_key',
  'categories_name_root_norm_key',
] as const;

async function main() {
  const prisma = new PrismaService({ connectionString: resolveConnectionString(), poolMax: 4 });
  let bad = 0;
  let total = 0;
  try {
    for (const table of TABLES) {
      const rows = await prisma.$queryRawUnsafe<Array<{ id: string; name: string; name_norm: string }>>(
        `SELECT id::text AS id, name, name_norm FROM "${table}"`,
      );
      for (const r of rows) {
        total += 1;
        const expect = normalizeForDup(r.name);
        if (r.name_norm !== expect) {
          bad += 1;
          console.error(
            `MISMATCH ${table} id=${r.id} 「${r.name}」 name_norm=${JSON.stringify(r.name_norm)} 期望=${JSON.stringify(expect)}`,
          );
        }
      }
    }
    const idx = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE indexname IN ('brands_name_norm_key', 'units_name_norm_key', 'customers_name_norm_key', 'categories_name_parent_norm_key', 'categories_name_root_norm_key')
    `;
    if (idx.length !== EXPECTED_INDEXES.length) {
      bad += 1;
      console.error(
        `唯一索引缺失：找到 ${idx.map((i) => i.indexname).join(',') || '无'}（应 ${EXPECTED_INDEXES.length} 枚）`,
      );
    }
  } finally {
    await prisma.$disconnect();
  }
  if (bad > 0) {
    console.error(`probe:name-norm FAIL — ${bad} 处不一致`);
    process.exit(1);
  }
  console.log(
    `probe:name-norm OK — ${total} 行 name_norm 与 normalizeForDup 一致，五枚唯一索引就位`,
  );
}

void main();
