
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { ProductCreateService } from '../src/modules/product/item/product-create.service.js';
import { ProductUpdateService } from '../src/modules/product/item/product-update.service.js';
import { ProductInsertService } from '../src/modules/product/item/product-insert.service.js';
import { SaleService } from '../src/modules/sale/order/sale.service.js';
import { SaleOutboundService } from '../src/modules/sale/order/sale-outbound.service.js';
import { SaleQueryService } from '../src/modules/sale/order/sale-query.service.js';
import { ERR } from '@butler/api-contracts';
import { makeCheck, makeOperator, resolveConnectionString } from './crud-probe-lib.js';

const check = makeCheck('unit-create-race');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const connectionString = resolveConnectionString();
  const prisma = new PrismaService(connectionString);
  const holder = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  const inventory = new InventoryService(prisma);
  const opLog = new OperationLogService(prisma);
  const createSvc = new ProductCreateService(prisma, opLog, new ProductInsertService(inventory));
  const updateSvc = new ProductUpdateService(prisma, inventory, opLog);
  const saleSvc = new SaleService(
    prisma,
    inventory,
    opLog,
    new SaleOutboundService(inventory),
    new SaleQueryService(prisma),
  );

  const user = await prisma.user.findFirst({ select: { id: true, username: true } });
  if (!user) throw new Error('users 表为空，无法构造操作人');
  const operator = makeOperator(user);
  const sfx = Date.now().toString(36).slice(-6);

  const productIds: bigint[] = [];
  const saleIds: bigint[] = [];
  const unitIds: bigint[] = [];

  const mkUnit = async (tag: string) => {
    const u = await prisma.unit.create({
      data: { name: `zur${tag}${sfx}`, nameNorm: `zur${tag}${sfx}` },
      select: { id: true },
    });
    unitIds.push(u.id);
    return u.id;
  };

  const mkProduct = async (unitId: bigint, name: string) => {
    const dto = {
      name,
      unitId: Number(unitId),
      salePrice: '10.00',
      purchasePrice: '6.00',
      initialQty: null,
      aliases: [],
      spec: null,
      brandId: null,
      categoryId: null,
      minStock: null,
      maxStock: null,
      status: 'enabled',
      remark: null,
    } as never;
    const created = await createSvc.create(dto, operator);
    productIds.push(BigInt(created.id));
    return created;
  };

  const unitNameOf = async (productId: bigint) => {
    const rows = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT u.name AS name FROM products p JOIN units u ON u.id = p.unit_id WHERE p.id = ${productId}`;
    return rows[0]?.name ?? '';
  };

  const latestSaleItems = async (orderId: bigint) =>
    prisma.salesOrderItem.findMany({
      where: { salesOrderId: orderId },
      select: { productId: true, unitName: true, qty: true },
    });

  const mkSaleDto = (productId: bigint, qty: string, key: string) =>
    ({
      idempotencyKey: key,
      customerId: null,
      saleDate: new Date().toISOString().slice(0, 10),
      remark: null,
      items: [{ productId: Number(productId), qty, preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: 100, taxRate: 0, remark: null }],
      discountAmount: '0',
      settlement: 'cash',
    }) as never;

  try {
    const unitA = await mkUnit('a');
    const unitB = await mkUnit('b');

    const p1 = await mkProduct(unitA, `zurp1${sfx}`);
    const v1 = (p1 as { version: number }).version;

    const hold1 = holder.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM products WHERE id = ${BigInt(p1.id)} FOR UPDATE`;
      await sleep(450);
    });
    await sleep(80);
    const unitP = updateSvc.update(
      { id: p1.id, version: v1, unitId: Number(unitB) } as never,
      operator,
    );
    await sleep(70);
    const saleP = saleSvc.create(mkSaleDto(BigInt(p1.id), '1', crypto.randomUUID()), operator);
    await hold1;

    const [unitR, saleR] = await Promise.allSettled([unitP, saleP]);
    check(
      '时序1 改单位先提交、建单后提交：两者都成功',
      unitR.status === 'fulfilled' && saleR.status === 'fulfilled',
      `unit=${unitR.status}, sale=${saleR.status}`,
    );
    const p1UnitName = await unitNameOf(BigInt(p1.id));
    check('时序1 商品单位已改为新单位', p1UnitName === `zurb${sfx}`, p1UnitName);
    if (saleR.status === 'fulfilled') {
      const saleDto = saleR.value as { id: number };
      saleIds.push(BigInt(saleDto.id));
      const rows = await latestSaleItems(BigInt(saleDto.id));
      check(
        '时序1 单据单位 == 商品单位（读到锁后才能拿到的最新快照）',
        rows.every((r) => r.unitName === p1UnitName),
        `item=${rows.map((r) => r.unitName).join(',')} product=${p1UnitName}`,
      );
    }

    const p2 = await mkProduct(unitA, `zurp2${sfx}`);
    const v2 = (p2 as { version: number }).version;

    const hold2 = holder.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM products WHERE id = ${BigInt(p2.id)} FOR UPDATE`;
      await sleep(450);
    });
    await sleep(80);
    const saleP2 = saleSvc.create(mkSaleDto(BigInt(p2.id), '2', crypto.randomUUID()), operator);
    await sleep(70);
    const unitP2 = updateSvc.update(
      { id: p2.id, version: v2, unitId: Number(unitB) } as never,
      operator,
    );
    await hold2;

    const [saleR2, unitR2] = await Promise.allSettled([saleP2, unitP2]);
    check('时序2 建单先提交：销售单成功', saleR2.status === 'fulfilled', `sale=${saleR2.status}`);
    check(
      '时序2 改单位被拒（已有单据明细引用 → IN_USE）',
      unitR2.status === 'rejected' &&
        (unitR2.reason as { bizCode?: string }).bizCode === ERR.PRODUCT.IN_USE,
      unitR2.status === 'rejected' ? (unitR2.reason as { bizCode?: string }).bizCode : 'fulfilled',
    );
    if (saleR2.status === 'fulfilled') {
      const saleDto2 = saleR2.value as { id: number };
      saleIds.push(BigInt(saleDto2.id));
      const p2UnitName = await unitNameOf(BigInt(p2.id));
      const rows2 = await latestSaleItems(BigInt(saleDto2.id));
      check(
        '时序2 单位未变，单据单位 == 商品单位',
        p2UnitName === `zura${sfx}` && rows2.every((r) => r.unitName === p2UnitName),
        `item=${rows2.map((r) => r.unitName).join(',')} product=${p2UnitName}`,
      );
      check(
        '时序2 单据数量正确',
        rows2.length === 1 && Number(String(rows2[0]!.qty)) === 2,
        rows2.map((r) => `${r.productId}:${r.unitName}:${r.qty}`).join(','),
      );
    }
  } finally {
    for (const id of productIds) {
      await prisma.inventoryRecord.deleteMany({ where: { productId: id } });
      await prisma.inventory.deleteMany({ where: { productId: id } });
    }
    for (const id of saleIds) {
      await prisma.salesOrderItem.deleteMany({ where: { salesOrderId: id } });
      await prisma.operationLog.deleteMany({ where: { targetId: id } });
      await prisma.salesOrder.deleteMany({ where: { id } });
    }
    for (const id of productIds) {
      await prisma.operationLog.deleteMany({ where: { targetId: id } });
      await prisma.product.deleteMany({ where: { id } });
    }
    for (const id of unitIds) {
      await prisma.unit.deleteMany({ where: { id } });
    }
    await holder.$disconnect();
    await prisma.$disconnect();
  }
  console.log('probe:unit-create-race PASS');
}

main().catch((e: unknown) => {
  console.error('probe:unit-create-race FAIL —', e);
  process.exit(1);
});
