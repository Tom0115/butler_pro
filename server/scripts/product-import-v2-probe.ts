import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { ERR, LOG_ACTIONS } from '@butler/api-contracts';
import { ProductImportValidateService } from '../src/modules/product/import/product-import-validate.service.js';
import { ProductImportCommitService } from '../src/modules/product/import/product-import-commit.service.js';
import { ProductInsertService } from '../src/modules/product/item/product-insert.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import type { PrismaService } from '../src/modules/prisma/prisma.service.js';

function fail(msg: string): never {
  throw new Error(msg);
}
let okCount = 0;
function expect(cond: boolean, msg: string): void {
  if (!cond) fail(msg);
  okCount += 1;
  console.log(`  ok ${msg}`);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});
const p = prisma as unknown as PrismaService;
const opLog = new OperationLogService(p);
const inventory = new InventoryService(p);
const inserter = new ProductInsertService(inventory);
const validateSvc = new ProductImportValidateService(p);
const commitSvc = new ProductImportCommitService(p, inserter, opLog);

const OPERATOR = {
  sub: '1',
  userId: 1,
  username: 'probe',
  name: 'probe',
  tokenVersion: 0,
} as never;

const PFX = '__probe_import_v2_';
const NAME_PREFIX = '探针导入v2';
const sfx = Math.random().toString(36).slice(2, 8);
const usedKeys: string[] = [];
const mkKey = (): string => {
  const k = randomUUID();
  usedKeys.push(k);
  return k;
};

async function main(): Promise<void> {
  const unit = await prisma.unit.findFirst({ where: { status: 'enabled' }, select: { id: true, name: true } });
  if (!unit) fail('库里没有启用单位，无法构造导入行');
  const rootCat = await prisma.category.findFirst({ where: { parentId: null }, select: { id: true, name: true } });

  try {
    const goodName = `${NAME_PREFIX}校验好行${sfx}`;
    const valid = await validateSvc.validate({
      rows: [
        {
          row: 1,
          code: '',
          name: goodName,
          ...(rootCat ? { categoryPath: rootCat.name } : {}),
          unitName: unit.name,
          salePrice: '12.34',
        },
        { row: 2, code: `${PFX}manual_${sfx}`, name: `${NAME_PREFIX}手填码${sfx}`, unitName: unit.name, salePrice: '1' },
        { row: 3, code: '', name: `${NAME_PREFIX}坏单位${sfx}`, unitName: '__nope_unit_v2__', salePrice: '1' },
        { row: 4, code: '', name: `${NAME_PREFIX}坏品牌${sfx}`, unitName: unit.name, brandName: '__probe_no_such_brand_v2__', salePrice: '1' },
        { row: 5, code: '', name: `${NAME_PREFIX}坏分类${sfx}`, categoryPath: '__probe_no_such_cat_v2__/子', unitName: unit.name, salePrice: '1' },
        { row: 6, code: '', name: `${NAME_PREFIX}上下限${sfx}`, unitName: unit.name, salePrice: '1', minStock: '100', maxStock: '10' },
      ],
    });
    const vr = (n: number) => valid.rows.find((x) => x.row === n)!;
    expect(valid.summary.total === 6 && valid.rows.length === 6, `预检返回条数 ${valid.rows.length} = 输入 6`);
    expect(
      JSON.stringify(valid.rows.map((r) => r.row)) === JSON.stringify([1, 2, 3, 4, 5, 6]),
      '预检结果按 row 升序',
    );
    expect(vr(1).status === 'valid', '好行（自动编码）预检为 valid');
    expect(vr(2).status === 'valid', '好行（手填码）预检为 valid');
    expect(vr(3).status === 'error' && vr(3).issues.some((i) => i.code === ERR.PRODUCT.UNIT_NOT_FOUND), '坏单位行 error+UNIT_NOT_FOUND');
    expect(valid.missing.units.includes('__nope_unit_v2__'), '缺失清单含坏单位');
    expect(vr(4).status === 'error' && vr(4).issues.some((i) => i.code === ERR.PRODUCT.BRAND_NOT_FOUND), '坏品牌行 error+BRAND_NOT_FOUND');
    expect(valid.missing.brands.includes('__probe_no_such_brand_v2__'), '缺失清单含坏品牌');
    expect(
      vr(5).status === 'error' && vr(5).issues.some((i) => i.code === ERR.PRODUCT.CATEGORY_NOT_FOUND),
      '坏分类行 error+CATEGORY_NOT_FOUND',
    );
    expect(valid.missing.categories.some((c) => c.missingName === '__probe_no_such_cat_v2__' && c.missingAt === 1), '缺失清单含坏分类（第1级缺失）');
    expect(vr(6).status === 'error' && vr(6).issues.some((i) => i.code === ERR.PRODUCT.IMPORT_MIN_GT_MAX), '下限>上限 error+IMPORT_MIN_GT_MAX');

    const fileDup = await validateSvc.validate({
      rows: [
        { row: 1, code: '', name: `${NAME_PREFIX}批内重名${sfx}`, unitName: unit.name, salePrice: '1' },
        { row: 2, code: '', name: `${NAME_PREFIX}批内重名${sfx}`, unitName: unit.name, salePrice: '1' },
      ],
    });
    expect(
      fileDup.rows.every((r) => r.status === 'error' && r.issues.some((i) => i.code === ERR.PRODUCT.IMPORT_DUP_IN_FILE)),
      '文件内重名：两行均 IMPORT_DUP_IN_FILE',
    );

    const codeDup = await validateSvc.validate({
      rows: [
        { row: 1, code: `${PFX}dupcode_${sfx}`, name: `${NAME_PREFIX}同码甲${sfx}`, unitName: unit.name, salePrice: '1' },
        { row: 2, code: `${PFX}dupcode_${sfx}`, name: `${NAME_PREFIX}同码乙${sfx}`, unitName: unit.name, salePrice: '1' },
      ],
    });
    const cd2 = codeDup.rows.find((r) => r.row === 2)!;
    expect(
      codeDup.rows.find((r) => r.row === 1)!.status === 'valid' && cd2.status === 'error' && cd2.issues.some((i) => i.code === ERR.PRODUCT.CODE_EXISTS),
      '文件内编码重复：第2行 CODE_EXISTS、第1行 valid',
    );

    const commitRows = [
      {
        row: 1,
        code: '',
        name: `${NAME_PREFIX}提交甲${sfx}`,
        aliases: '别名一，别名二',
        ...(rootCat ? { categoryPath: rootCat.name } : {}),
        unitName: unit.name,
        purchasePrice: '5.00',
        salePrice: '12.34',
        initialQty: '7',
        minStock: '2',
        maxStock: '20',
        remark: '探针备注',
      },
      { row: 2, code: `${PFX}c_${sfx}`, name: `${NAME_PREFIX}提交乙${sfx}`, unitName: unit.name, salePrice: '1' },
    ];
    const key1 = mkKey();
    const c1 = await commitSvc.commit(
      { rows: commitRows, options: { duplicatePolicy: 'error' }, idempotencyKey: key1 },
      OPERATOR,
      '127.0.0.1',
    );
    expect(c1.summary.imported === 2 && c1.summary.failed === 0 && c1.summary.skipped === 0, `提交成功 2 行（imported=${c1.summary.imported} failed=${c1.summary.failed} skipped=${c1.summary.skipped}）`);
    const a1 = c1.results.find((r) => r.row === 1)!;
    const a2 = c1.results.find((r) => r.row === 2)!;
    expect(a1.status === 'imported' && /^P[0-9]+$/.test(a1.code ?? ''), '自动编码行 P+数字');
    expect(a2.status === 'imported' && a2.code === `${PFX}c_${sfx}`, '手填编码行成功且编码一致');

    const prod = await prisma.product.findUnique({
      where: { id: BigInt(a1.productId!) },
      select: { code: true, name: true, salePrice: true, purchasePrice: true, aliases: true, minStock: true, maxStock: true, remark: true, status: true, categoryId: true },
    });
    if (!prod) fail('自动编码行在库里查不到');
    expect(Number(prod.salePrice) === 12.34 && Number(prod.purchasePrice) === 5, '落库 salePrice=12.34 purchasePrice=5');
    expect(prod.aliases === '别名一,别名二', `落库别名拆分为"别名一,别名二"（实际 ${prod.aliases}）`);
    expect(Number(prod.minStock) === 2 && Number(prod.maxStock) === 20, '落库 min/max=2/20');
    expect(prod.remark === '探针备注', '落库备注');
    expect(prod.status === 'enabled', '落库状态 enabled');
    if (rootCat) expect(prod.categoryId === rootCat.id, '落库分类 id 正确');

    const inv = await prisma.inventory.findUnique({ where: { productId: BigInt(a1.productId!) }, select: { qty: true } });
    expect(inv != null && Number(inv.qty) === 7, `期初库存 qty=${inv?.qty} 期望 7`);
    const recs = await prisma.inventoryRecord.findMany({ where: { productId: BigInt(a1.productId!) }, select: { bizType: true, changeQty: true, afterQty: true } });
    expect(recs.length === 1 && recs[0].bizType === 'init' && Number(recs[0].changeQty) === 7, `期初流水 1 条 init 7：${JSON.stringify(recs)}`);
    const priceRows = await prisma.productPriceHistory.findMany({ where: { productId: BigInt(a1.productId!) }, select: { target: true, toPrice: true } });
    expect(priceRows.length === 2 && priceRows.some((r) => r.target === 'sale' && Number(r.toPrice) === 12.34) && priceRows.some((r) => r.target === 'purchase' && Number(r.toPrice) === 5), '价格史 2 条（sale=12.34 / purchase=5）');

    const logs = await prisma.operationLog.findMany({ where: { action: LOG_ACTIONS.PRODUCT_IMPORT }, orderBy: { id: 'desc' }, take: 3, select: { targetDesc: true, detail: true } });
    expect(logs.some((l) => (l.targetDesc ?? '').includes('商品批量导入')), '导入写审计日志（product_import）');

    const countBefore = await prisma.product.count({ where: { name: { startsWith: NAME_PREFIX } } });
    const c2 = await commitSvc.commit(
      { rows: commitRows, options: { duplicatePolicy: 'error' }, idempotencyKey: key1 },
      OPERATOR,
      '127.0.0.1',
    );
    const countAfter = await prisma.product.count({ where: { name: { startsWith: NAME_PREFIX } } });
    const sig = (r: typeof c1): string => r.results.map((x) => `${x.row}:${x.status}:${x.code ?? ''}`).join('|');
    expect(
      c2.summary.total === c1.summary.total && c2.summary.imported === c1.summary.imported && c2.summary.failed === c1.summary.failed && c2.summary.skipped === c1.summary.skipped,
      '幂等重放 summary 一致',
    );
    expect(sig(c2) === sig(c1), `幂等重放 results 一致（${sig(c1)}）`);
    expect(countAfter === countBefore, `幂等重放不新增商品（before=${countBefore} after=${countAfter}）`);

    const eName = `${NAME_PREFIX}重复${sfx}`;
    const e1 = await commitSvc.commit(
      { rows: [{ row: 1, code: '', name: eName, unitName: unit.name, salePrice: '1' }], options: { duplicatePolicy: 'error' }, idempotencyKey: mkKey() },
      OPERATOR,
      '127.0.0.1',
    );
    expect(e1.summary.imported === 1, '预置重复样本成功');

    const vSkip = await validateSvc.validate({
      rows: [{ row: 1, code: '', name: eName, unitName: unit.name, salePrice: '1' }],
      options: { duplicatePolicy: 'skip' },
    });
    expect(vSkip.rows[0].status === 'warning' && vSkip.rows[0].issues.some((i) => i.code === ERR.PRODUCT.NAME_DUPLICATED), 'skip 策略下预检为 warning+NAME_DUPLICATED');

    const skipRes = await commitSvc.commit(
      { rows: [{ row: 1, code: '', name: eName, unitName: unit.name, salePrice: '1' }], options: { duplicatePolicy: 'skip' }, idempotencyKey: mkKey() },
      OPERATOR,
      '127.0.0.1',
    );
    expect(skipRes.summary.skipped === 1 && skipRes.results[0].status === 'skipped', 'skip 策略提交：重复行 skipped');

    const errRes = await commitSvc.commit(
      { rows: [{ row: 1, code: '', name: eName, unitName: unit.name, salePrice: '1' }], options: { duplicatePolicy: 'error' }, idempotencyKey: mkKey() },
      OPERATOR,
      '127.0.0.1',
    );
    expect(errRes.summary.failed === 1 && errRes.results[0].issues.some((i) => i.code === ERR.PRODUCT.NAME_DUPLICATED), 'error 策略提交：重复行 failed+NAME_DUPLICATED');

    console.log(`probe:import-v2 PASS — 校验(${okCount} 断言)：预检逐行状态/缺失清单/文件内重名/同码；提交：自动编码+手填码落库、别名拆分、期初库存 init 流水、双价格史、审计日志、幂等重放不重复、skip/error 重复策略`);
  } finally {
    const prods = await prisma.product.findMany({
      where: { OR: [{ name: { startsWith: NAME_PREFIX } }, { code: { startsWith: PFX } }] },
      select: { id: true },
    });
    const ids = prods.map((x) => x.id);
    if (ids.length) {
      await prisma.inventoryRecord.deleteMany({ where: { productId: { in: ids } } });
      await prisma.inventory.deleteMany({ where: { productId: { in: ids } } });
      await prisma.productPriceHistory.deleteMany({ where: { productId: { in: ids } } });
      await prisma.product.deleteMany({ where: { id: { in: ids } } });
    }
    if (usedKeys.length) await prisma.idempotencyKey.deleteMany({ where: { key: { in: usedKeys } } });
    const left = await prisma.product.count({ where: { OR: [{ name: { startsWith: NAME_PREFIX } }, { code: { startsWith: PFX } }] } });
    await prisma.$disconnect();
    if (left > 0) fail(`清理不干净，残留 ${left} 条探针商品`);
  }
}

main().catch((e: unknown) => {
  console.error('probe:import-v2 FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
