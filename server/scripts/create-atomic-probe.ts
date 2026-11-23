import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { ERR, UNIT_STATUS } from '@butler/api-contracts';
import { BizException } from '../src/common/exceptions/biz.exception.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { ProductInsertService } from '../src/modules/product/item/product-insert.service.js';
import { ProductCreateService } from '../src/modules/product/item/product-create.service.js';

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

function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) {
    console.error(`probe:create-atomic FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exit(1);
  }
  console.log(`  ok ${label}`);
}

const PREFIX = `atomic-probe-${Date.now()}-`;

async function counterSeq(db: PrismaClient): Promise<number> {
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    SELECT seq FROM product_code_counters WHERE scope = 'product'`;
  return rows.length === 0 ? -1 : Number(rows[0].seq);
}

async function maxExistingSeq(db: PrismaClient): Promise<number> {
  const rows = await db.$queryRaw<Array<{ max: bigint }>>`
    SELECT COALESCE(MAX(substring(code from 2)::bigint), 1000) AS max
      FROM products WHERE code ~* '^P[0-9]{1,18}$'`;
  return Number(rows[0].max);
}

async function main(): Promise<void> {
  const connectionString = resolveConnectionString();
  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    const prisma = admin as unknown as PrismaService;
    const inventory = new InventoryService(prisma);
    const opLog = new OperationLogService(prisma);
    const inserter = new ProductInsertService(inventory);
    const product = new ProductCreateService(prisma, opLog, inserter);
    const operator = { sub: '1', username: 'probe', roleCodes: [] } as never;
    const unit = await admin.unit.findFirst({ where: { status: UNIT_STATUS.ENABLED }, select: { id: true } });
    check('存在启用单位', unit != null);
    const unitId = Number(unit!.id);

    const maxStart = await maxExistingSeq(admin);
    await admin.$executeRaw`UPDATE product_code_counters SET seq = GREATEST(seq, ${maxStart}) WHERE scope = 'product'`;

    let dup = await admin.product.findFirst({
      where: { spec: null, brandId: null },
      select: { name: true },
    });
    if (dup == null) {
      await product.create(
        { name: `${PREFIX}seed`, aliases: [], unitId, salePrice: '1.00' } as never,
        operator,
      );
      dup = await admin.product.findFirst({
        where: { spec: null, brandId: null },
        select: { name: true },
      });
    }
    check('存在可重名的既有商品', dup != null);
    const seqBeforeFail = await counterSeq(admin);
    let failed = false;
    try {
      await product.create(
        { name: `${dup!.name}`, aliases: [], unitId, salePrice: '1.00' } as never,
        operator,
      );
    } catch (e) {
      failed = e instanceof BizException && e.bizCode === ERR.PRODUCT.NAME_DUPLICATED;
    }
    const seqAfterFail = await counterSeq(admin);
    check('重名建档被拒', failed);
    check('失败允许跳号（取号在业务事务外，失败前进 1）', seqAfterFail === seqBeforeFail + 1, `${seqBeforeFail} -> ${seqAfterFail}`);

    const seqBeforeOk = await counterSeq(admin);
    const created = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        product.create(
          { name: `${PREFIX}ok-${i}`, aliases: [], unitId, salePrice: '1.00' } as never,
          operator,
        ),
      ),
    );
    const codes = created.map((p) => p.code);
    const seqAfterOk = await counterSeq(admin);
    check('20 并发全部成功', created.length === 20);
    check('20 个编码互不重复', new Set(codes).size === 20, codes.join(','));
    check(
      '20 并发净增 20 个号（无空号）',
      seqAfterOk - seqBeforeOk === 20,
      `${seqBeforeOk} -> ${seqAfterOk}`,
    );

    const max0 = await maxExistingSeq(admin);
    await admin.$executeRaw`UPDATE product_code_counters SET seq = ${max0 - 1} WHERE scope = 'product'`;
    const drift = await product.create(
      { name: `${PREFIX}drift`, aliases: [], unitId, salePrice: '1.00' } as never,
      operator,
    );
    check('强制漂移后自愈拿到空号', drift.code === `P${max0 + 1}`, `实际 ${drift.code}，期望 P${max0 + 1}`);
    check('自愈后水位 ≥ 最大序号', (await counterSeq(admin)) >= max0 + 1, `seq=${await counterSeq(admin)}`);

    const purged = await admin.product.deleteMany({ where: { name: { startsWith: PREFIX } } });
    console.log(`  cleanup 删除 ${purged.count} 个探针商品`);
    console.log('probe:create-atomic PASS');
  } finally {
    await admin.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
