import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../src/common/prisma/prisma.service.js';
import { ProductSuggestService } from '../src/modules/product/item/product-suggest.service.js';

function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) throw new Error('DATABASE_URL 未配置');
  return url;
}

function check(label: string, ok: boolean, detail = '') {
  if (!ok) throw new Error(label + (detail ? '（' + detail + '）' : ''));
  console.log('  ok ' + label);
}

async function main() {
  const prisma = new PrismaService({ connectionString: resolveConnectionString() });
  const svc = new ProductSuggestService(prisma);
  try {
    const row = await prisma.product.findFirst({
      where: { status: 'enabled' },
      select: { id: true, code: true, name: true },
    });
    if (!row) throw new Error('库中没有启用商品，无法做 suggest 探针');
    const byCode = await svc.suggest({ keywords: row.code, limit: 20 });
    check('按编码能查到候选', byCode.list.some((p) => p.id === String(row.id)), row.code);
    check('候选只返回启用商品', byCode.list.every((p) => p.status === 'enabled'));
    check('候选不含 total，返回 hasMore 字段', typeof byCode.hasMore === 'boolean');
    const empty = await svc.suggest({ keywords: '   ', limit: 20 });
    check('空关键词返回空候选', empty.list.length === 0 && empty.hasMore === false);
    console.log('probe:product-suggest PASS');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error('probe:product-suggest FAIL —', e); process.exit(1); });
