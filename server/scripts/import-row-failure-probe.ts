import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { ProductImportService } from '../src/modules/product/item/lifecycle/product-import.service.js';
import { ProductInsertService } from '../src/modules/product/item/write/product-insert.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { MasterDataBrandService } from '../src/modules/product/master-data/master-data-brand.service.js';
import type { PrismaService } from '../src/modules/prisma/prisma.service.js';

function fail(msg: string): never {
  throw new Error(msg);
}
function expect(cond: boolean, msg: string): void {
  if (!cond) fail(msg);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});
const p = prisma as unknown as PrismaService;
const opLog = new OperationLogService(p);
const inventory = new InventoryService(p);
const brands = new MasterDataBrandService(p, opLog);
const svc = new ProductImportService(p, opLog, new ProductInsertService(inventory), brands);

const OPERATOR = {
  sub: '1',
  userId: 1,
  username: 'probe',
  roleName: 'admin',
  permissions: [],
} as never;
const PREFIX = '__probe_import_';
const NAME_PREFIX = '探针导入';
const S = () => Math.random().toString(36).slice(2, 8);
const sfx = S();
const probeBrand = `${PREFIX}brand_${sfx}`;
const run = (rows: unknown[]) => svc.import(rows, OPERATOR, '127.0.0.1');

async function main(): Promise<void> {
  const unit = await prisma.unit.findFirst({ select: { id: true, name: true } });
  if (!unit) fail('库里没有单位，无法建导入行');
  const rootCat = await prisma.category.findFirst({
    where: { parentId: null },
    select: { id: true, name: true },
  });

  try {
    // ---- 1) 好行（自动编码 + 目录 + 品牌自动建 + 期初库存 + 双价格史 + 别名 + 上下限）----
    const goodName = `${NAME_PREFIX}好行甲${sfx}`;
    const first = await run([
      {
        row: 1,
        code: '',
        name: goodName,
        aliases: '别名一，别名二',
        ...(rootCat ? { categoryPath: rootCat.name } : {}),
        brandName: probeBrand,
        spec: '规格甲',
        unitName: unit.name,
        purchasePrice: '5.00',
        salePrice: '12.34',
        initialQty: '7',
        minStock: '2',
        maxStock: '20',
      },
      { row: 2, code: `${PREFIX}man_${sfx}`, name: `${NAME_PREFIX}好行乙${sfx}`, unitName: unit.name, salePrice: '1' },
    ]);
    expect(first.results.length === 2, `results 条数 ${first.results.length} ≠ 2`);
    expect(first.successCount === 2 && first.failCount === 0, `好行 successCount=${first.successCount} failCount=${first.failCount}`);
    const g1 = first.results[0];
    const g2 = first.results[1];
    expect(g1.success && /^P[0-9]+$/.test(g1.code ?? ''), `自动编码行失败或编码非 P+数字：${JSON.stringify(g1)}`);
    expect(g2.success && g2.code === `${PREFIX}man_${sfx}`, `手填编码行失败：${JSON.stringify(g2)}`);

    const prod = await prisma.product.findUnique({
      where: { code: g1.code! },
      select: { id: true, salePrice: true, purchasePrice: true, minStock: true, maxStock: true, aliases: true, categoryId: true, brandId: true, status: true, spec: true, name: true },
    });
    if (!prod) fail('自动编码行在库里查不到');
    expect(Number(prod.salePrice) === 12.34, `salePrice=${prod.salePrice}`);
    expect(Number(prod.purchasePrice) === 5, `purchasePrice=${prod.purchasePrice}`);
    expect(Number(prod.minStock) === 2 && Number(prod.maxStock) === 20, `min/max=${prod.minStock}/${prod.maxStock}`);
    expect(prod.aliases === '别名一,别名二', `aliases=${prod.aliases}`);
    if (rootCat) expect(prod.categoryId === rootCat.id, `categoryId=${prod.categoryId} 期望 ${rootCat.id}`);
    expect(prod.brandId != null, 'brandId 应自动建品牌后写入');
    expect(prod.status === 'enabled', `status=${prod.status}`);

    const inv = await prisma.inventory.findUnique({ where: { productId: prod.id }, select: { qty: true } });
    expect(inv != null && Number(inv.qty) === 7, `库存 qty=${inv?.qty} 期望 7`);
    const recs = await prisma.inventoryRecord.findMany({ where: { productId: prod.id }, select: { bizType: true, changeQty: true, afterQty: true } });
    expect(recs.length === 1 && recs[0].bizType === 'init' && Number(recs[0].changeQty) === 7 && Number(recs[0].afterQty) === 7, `INIT 流水不符：${JSON.stringify(recs)}`);
    const priceRows = await prisma.productPriceHistory.findMany({ where: { productId: prod.id }, select: { target: true, fromPrice: true, toPrice: true } });
    expect(priceRows.length === 2, `价格史应有 2 条，实际 ${priceRows.length}`);
    const saleRow = priceRows.find((r) => r.target === 'sale');
    const purRow = priceRows.find((r) => r.target === 'purchase');
    expect(saleRow != null && saleRow.fromPrice == null && Number(saleRow.toPrice) === 12.34, `sale 价格史不符 ${JSON.stringify(saleRow)}`);
    expect(purRow != null && purRow.fromPrice == null && Number(purRow.toPrice) === 5, `purchase 价格史不符 ${JSON.stringify(purRow)}`);

    // ---- 2) 批内重名（与第 1 行同名同规格同品牌）----
    const dupInBatch = await run([
      { row: 1, code: '', name: goodName, ...(rootCat ? { categoryPath: rootCat.name } : {}), brandName: probeBrand, spec: '规格甲', unitName: unit.name, salePrice: '12.34' },
      { row: 2, code: '', name: goodName, ...(rootCat ? { categoryPath: rootCat.name } : {}), brandName: probeBrand, spec: '规格甲', unitName: unit.name, salePrice: '12.34' },
    ]);
    expect(dupInBatch.results.filter((r) => r.success).length === 0, '两行同名同规格本应都与库中已存在冲突（不应成功）');

    // ---- 3) 各类行级失败（结果按 row 升序、条数与输入一致）----
    const mixed = await run([
      { row: 9, code: 'A B', name: `${NAME_PREFIX}空格码`, unitName: unit.name, salePrice: '1' },
      { row: 3, code: 'Ｐ１００１', name: `${NAME_PREFIX}保留段`, unitName: unit.name, salePrice: '1' },
      { row: 5, code: '', name: '   ', unitName: unit.name, salePrice: '1' },
      { row: 7, code: '', name: `${NAME_PREFIX}坏单位`, unitName: '__不存在的单位__', salePrice: '1' },
      { row: 8, code: '', name: `${NAME_PREFIX}坏分类`, categoryPath: '__不存在的分类__/子', unitName: unit.name, salePrice: '1' },
      { row: 4, code: '', name: `${NAME_PREFIX}上下限`, unitName: unit.name, salePrice: '1', minStock: '100', maxStock: '10' },
    ]);
    expect(mixed.results.length === 6, `mixed results 条数 ${mixed.results.length} ≠ 6`);
    expect(mixed.successCount === 0, `mixed 不应有成功行，实际 ${mixed.successCount}`);
    const rows = mixed.results.map((r) => r.row);
    expect(JSON.stringify(rows) === JSON.stringify([3, 4, 5, 7, 8, 9]), `results 未按 row 升序：${JSON.stringify(rows)}`);
    const byRow = (n: number) => mixed.results.find((r) => r.row === n)!;
    expect(byRow(9).message.includes('不能包含空格'), `空格码文案：${byRow(9).message}`);
    expect(byRow(3).message.includes('系统自动编码'), `保留段文案：${byRow(3).message}`);
    expect(byRow(5).message.includes('请输入商品名称'), `空名文案：${byRow(5).message}`);
    expect(byRow(7).message.includes('不存在'), `坏单位文案：${byRow(7).message}`);
    expect(byRow(8).message.includes('不存在'), `坏分类文案：${byRow(8).message}`);
    expect(byRow(4).message.includes('库存下限不能大于上限'), `上下限文案：${byRow(4).message}`);

    // ---- 4) 跨单重复（先成功一次，再导一次同名同规格 → 撞 dup_key，文案带占用编码）----
    const dupName = `${NAME_PREFIX}重复${sfx}`;
    const a = await run([{ row: 1, code: '', name: dupName, unitName: unit.name, salePrice: '1' }]);
    expect(a.successCount === 1, '跨单重复：首个应成功');
    const b = await run([{ row: 1, code: '', name: dupName, unitName: unit.name, salePrice: '1' }]);
    expect(b.successCount === 0 && b.failCount === 1, '跨单重复：第二个应失败');
    expect(b.results[0].message.includes('已存在同名同规格商品'), `跨单重复文案：${b.results[0].message}`);

    // ---- 5) 系统错误不外泄：坏 salePrice 越界应在契约层被行级拦住（不 crash、不泄内部）----
    const sys = await run([{ row: 1, code: '', name: `${NAME_PREFIX}坏价`, unitName: unit.name, salePrice: 'abc' }]);
    expect(sys.successCount === 0, '坏价行不应成功');
    expect(!sys.results[0].message.includes('Prisma') && !sys.results[0].message.includes('Invalid'), `坏价行可能泄露内部信息：${sys.results[0].message}`);

    console.log(
      'probe:import PASS — 真实数据端到端：自动编码/手填码/目录/品牌自动建/期初库存(INIT 流水)/双价格史/别名/上下限落库正确；批内重名、跨单重复、空格码/保留段/空名/坏单位/坏分类/下限>上限 均逐行失败；results 按 row 升序且条数=输入；系统错误不外泄',
    );
  } finally {
    const prods = await prisma.product.findMany({
      where: { OR: [{ name: { startsWith: NAME_PREFIX } }, { code: { startsWith: PREFIX } }] },
      select: { id: true },
    });
    const ids = prods.map((x) => x.id);
    if (ids.length) {
      await prisma.inventoryRecord.deleteMany({ where: { productId: { in: ids } } });
      await prisma.inventory.deleteMany({ where: { productId: { in: ids } } });
      await prisma.productPriceHistory.deleteMany({ where: { productId: { in: ids } } });
      await prisma.product.deleteMany({ where: { id: { in: ids } } });
    }
    const brandRow = await prisma.brand.findFirst({ where: { name: probeBrand }, select: { id: true } });
    if (brandRow) {
      const cnt = await prisma.product.count({ where: { brandId: brandRow.id } });
      if (cnt === 0) await prisma.brand.delete({ where: { id: brandRow.id } });
    }
    const left = await prisma.product.count({
      where: { OR: [{ name: { startsWith: NAME_PREFIX } }, { code: { startsWith: PREFIX } }] },
    });
    await prisma.$disconnect();
    if (left > 0) fail(`清理不干净，残留 ${left} 条探针商品`);
  }
}

main().catch((e: unknown) => {
  console.error('probe:import FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
