import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { ProductCreateService } from '../src/modules/product/item/product-create.service.js';
import { ProductInsertService } from '../src/modules/product/item/product-insert.service.js';
import { SaleService } from '../src/modules/sale/order/sale.service.js';
import { SaleOutboundService } from '../src/modules/sale/order/sale-outbound.service.js';
import { SaleQueryService } from '../src/modules/sale/order/sale-query.service.js';
import { SaleReturnService } from '../src/modules/sale/return/sale-return.service.js';
import { SaleReturnQueryService } from '../src/modules/sale/return/sale-return-query.service.js';
import { makeCheck, makeOperator, resolveConnectionString } from './crud-probe-lib.js';

const check = makeCheck('sale-return-standalone');
const today = new Date().toISOString().slice(0, 10);

async function main() {
  const connectionString = resolveConnectionString();
  const prisma = new PrismaService(connectionString);
  const holder = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const inventory = new InventoryService(prisma);
  const opLog = new OperationLogService(prisma);
  const productSvc = new ProductCreateService(
    prisma,
    opLog,
    new ProductInsertService(inventory),
  );
  const saleSvc = new SaleService(prisma, inventory, opLog, new SaleOutboundService(inventory), new SaleQueryService(prisma));
  const returnQuery = new SaleReturnQueryService(prisma);
  const returnSvc = new SaleReturnService(prisma, inventory, opLog, returnQuery);

  const user = await prisma.user.findFirst({ select: { id: true, username: true } });
  if (!user) throw new Error('users 表为空，无法构造操作人');
  const operator = makeOperator(user);
  const sfx = Date.now().toString(36).slice(-7);
  const productIds: bigint[] = [];
  const saleIds: bigint[] = [];
  const returnIds: bigint[] = [];
  let unitId: bigint | null = null;

  const cleanupStale = async () => {
    const staleProducts = await prisma.product.findMany({
      where: { name: { startsWith: 'zsrp' } },
      select: { id: true },
    });
    const pids = staleProducts.map((p) => p.id);
    if (pids.length > 0) {
      const returnRows = await prisma.saleReturnItem.findMany({
        where: { productId: { in: pids } },
        select: { returnOrderId: true },
      });
      const saleRows = await prisma.salesOrderItem.findMany({
        where: { productId: { in: pids } },
        select: { salesOrderId: true },
      });
      const rids = [...new Set(returnRows.map((r) => String(r.returnOrderId)))].map((id) => BigInt(id));
      const sids = [...new Set(saleRows.map((r) => String(r.salesOrderId)))].map((id) => BigInt(id));
      await prisma.saleReturnItem.deleteMany({ where: { productId: { in: pids } } });
      await prisma.salesOrderItem.deleteMany({ where: { productId: { in: pids } } });
      for (const id of rids) {
        await prisma.operationLog.deleteMany({ where: { targetId: id } });
        await prisma.saleReturnOrder.deleteMany({ where: { id } });
      }
      for (const id of sids) {
        await prisma.operationLog.deleteMany({ where: { targetId: id } });
        await prisma.salesOrder.deleteMany({ where: { id } });
      }
      await prisma.inventoryRecord.deleteMany({ where: { productId: { in: pids } } });
      await prisma.inventory.deleteMany({ where: { productId: { in: pids } } });
      await prisma.operationLog.deleteMany({ where: { targetId: { in: pids } } });
      await prisma.product.deleteMany({ where: { id: { in: pids } } });
    }
    await prisma.unit.deleteMany({ where: { name: { startsWith: 'zsru' } } });
  };

  await cleanupStale();

  const stockOf = async (productId: bigint) => {
    const rows = await prisma.$queryRaw<Array<{ qty: string }>>`
      SELECT qty::text AS qty FROM inventories WHERE product_id = ${productId}
    `;
    return Number(rows[0]?.qty ?? '0');
  };

  const saleDto = (productId: bigint, qty: string, key: string) =>
    ({
      idempotencyKey: key,
      customerId: null,
      saleDate: today,
      remark: null,
      items: [
        { productId: Number(productId), qty, preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: 100, taxRate: 0, remark: null },
      ],
      discountAmount: '0',
      settlement: 'cash',
    }) as never;

  const returnDto = (productId: bigint, qty: string, key: string, salesOrderId: number | null) =>
    ({
      idempotencyKey: key,
      salesOrderId,
      customerId: null,
      settlement: 'cash',
      returnDate: today,
      remark: null,
      items: [
        { productId: Number(productId), qty, preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: 100, taxRate: 0, remark: null },
      ],
    }) as never;

  try {
    const unit = await prisma.unit.create({
      data: { name: `zsru${sfx}`, nameNorm: `zsru${sfx}` },
      select: { id: true },
    });
    unitId = unit.id;
    const product = await productSvc.create(
      {
        name: `zsrp${sfx}`,
        unitId: Number(unit.id),
        salePrice: '10.00',
        purchasePrice: '6.00',
        initialQty: '10',
        aliases: [],
        spec: null,
        brandId: null,
        categoryId: null,
        minStock: null,
        maxStock: null,
        status: 'enabled',
        remark: null,
      } as never,
      operator,
    );
    const productId = BigInt(product.id);
    productIds.push(productId);
    check('初始库存 10', (await stockOf(productId)) === 10, String(await stockOf(productId)));

    const saleA = await saleSvc.create(saleDto(productId, '1', crypto.randomUUID()), operator);
    saleIds.push(BigInt((saleA as { id: number }).id));
    await saleSvc.cancel({ id: saleA.id, cancelReason: null } as never, operator);
    check('原销售单已作废后库存回到 10', (await stockOf(productId)) === 10, String(await stockOf(productId)));

    const retA = await returnSvc.create(
      returnDto(productId, '1', crypto.randomUUID(), (saleA as { id: number }).id),
      operator,
    );
    const retAId = BigInt(retA.id);
    returnIds.push(retAId);
    const retADetail = await returnQuery.detail(retAId);
    check('原单已作废仍可独立退货', retADetail.salesOrderId === (saleA as { id: number }).id, String(retADetail.salesOrderId));
    check('退货后库存 11', (await stockOf(productId)) === 11, String(await stockOf(productId)));

    const retB = await returnSvc.create(
      returnDto(productId, '1', crypto.randomUUID(), null),
      operator,
    );
    const retBId = BigInt(retB.id);
    returnIds.push(retBId);
    const retBDetail = await returnQuery.detail(retBId);
    check('无原单退货可独立创建', retBDetail.salesOrderId === null, String(retBDetail.salesOrderId));
    check('无原单退货后库存 12', (await stockOf(productId)) === 12, String(await stockOf(productId)));

    const updated = await returnSvc.update(
      {
        id: Number(retAId),
        expectedVersion: retADetail.version,
        customerId: null,
        settlement: 'cash',
        returnDate: today,
        remark: null,
        items: [
          { productId: Number(productId), qty: '2', preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: 100, taxRate: 0, remark: null },
        ],
      } as never,
      operator,
    );
    check('编辑后明细数量为 2', Number(updated.items[0]?.qty) === 2, String(updated.items[0]?.qty));
    check('编辑冲正重出后库存 13', (await stockOf(productId)) === 13, String(await stockOf(productId)));

    await returnSvc.cancel({ id: Number(retBId), cancelReason: 'probe' } as never, operator);
    check('作废无原单退货后库存 12', (await stockOf(productId)) === 12, String(await stockOf(productId)));

    const saleC = await saleSvc.create(saleDto(productId, '1', crypto.randomUUID()), operator);
    saleIds.push(BigInt((saleC as { id: number }).id));
    check('并发前库存 11', (await stockOf(productId)) === 11, String(await stockOf(productId)));

    const [cancelC, retC] = await Promise.allSettled([
      saleSvc.cancel({ id: saleC.id, cancelReason: null } as never, operator),
      returnSvc.create(returnDto(productId, '1', crypto.randomUUID(), (saleC as { id: number }).id), operator),
    ]);
    check('并发作废销售/独立退货均成功', cancelC.status === 'fulfilled' && retC.status === 'fulfilled', `cancel=${cancelC.status}, return=${retC.status}`);
    if (retC.status === 'fulfilled') returnIds.push(BigInt(retC.value.id));
    check('并发后库存 13', (await stockOf(productId)) === 13, String(await stockOf(productId)));
  } finally {
    returnIds.push(
      ...(
        await prisma.saleReturnItem.findMany({
          where: { productId: { in: productIds } },
          select: { returnOrderId: true },
        })
      ).map((row) => row.returnOrderId),
    );
    for (const id of [...new Set(returnIds.map(String))].map((id) => BigInt(id))) {
      await prisma.saleReturnItem.deleteMany({ where: { returnOrderId: id } }).catch(() => undefined);
      await prisma.operationLog.deleteMany({ where: { targetId: id } }).catch(() => undefined);
      await prisma.saleReturnOrder.deleteMany({ where: { id } }).catch(() => undefined);
    }
    for (const id of productIds) {
      await prisma.inventoryRecord.deleteMany({ where: { productId: id } }).catch(() => undefined);
      await prisma.inventory.deleteMany({ where: { productId: id } }).catch(() => undefined);
    }
    for (const id of saleIds) {
      await prisma.salesOrderItem.deleteMany({ where: { salesOrderId: id } }).catch(() => undefined);
      await prisma.operationLog.deleteMany({ where: { targetId: id } }).catch(() => undefined);
      await prisma.salesOrder.deleteMany({ where: { id } }).catch(() => undefined);
    }
    for (const id of productIds) {
      await prisma.operationLog.deleteMany({ where: { targetId: id } }).catch(() => undefined);
      await prisma.product.deleteMany({ where: { id } }).catch(() => undefined);
    }
    if (unitId != null) await prisma.unit.deleteMany({ where: { id: unitId } }).catch(() => undefined);
    await holder.$disconnect();
    await prisma.$disconnect();
  }
  console.log('probe:sale-return-standalone PASS');
}

main().catch((e: unknown) => {
  console.error('probe:sale-return-standalone FAIL —', e);
  process.exit(1);
});
