import { SALE_ITEM_KIND } from '@butler/api-contracts';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { ProductCreateService } from '../src/modules/product/item/product-create.service.js';
import { ProductInsertService } from '../src/modules/product/item/product-create.service.js';
import { SaleReturnService } from '../src/modules/sale/return/sale-return.service.js';
import { SaleReturnQueryService } from '../src/modules/sale/return/sale-return-query.service.js';
import { makeCheck, makeOperator, resolveConnectionString } from './crud-probe-lib.js';
import { toDbId } from '../src/common/utils/wire-id.js';

const check = makeCheck('sale-return-concurrency');
const today = new Date().toISOString().slice(0, 10);

async function main() {
  const prisma = new PrismaService(resolveConnectionString());
  const inventory = new InventoryService(prisma);
  const opLog = new OperationLogService(prisma);
  const productSvc = new ProductCreateService(prisma, opLog, new ProductInsertService(inventory));
  const query = new SaleReturnQueryService(prisma);
  const returnSvc = new SaleReturnService(prisma, inventory, opLog, query);
  const user = await prisma.user.findFirst({ select: { id: true, username: true } });
  if (!user) throw new Error('users 表为空');
  const operator = makeOperator(user);
  const sfx = Date.now().toString(36).slice(-7);
  const returnIds: bigint[] = [];
  let productId: bigint | null = null;
  let unitId: bigint | null = null;
  const returnDto = (qty: string) => ({
    salesOrderId: null,
    customerId: null,
    settlement: 'cash',
    returnDate: today,
    remark: null,
    items: [{ kind: SALE_ITEM_KIND.STANDARD, productId: String(productId), qty, preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: '100.00', taxRate: '0.00', remark: null }],
  }) as never;
  const stockOf = async () => {
    const rows = await prisma.$queryRaw<Array<{ qty: string }>>`SELECT qty::text AS qty FROM inventories WHERE product_id = ${productId}`;
    return Number(rows[0]?.qty ?? '0');
  };
  const identity = async () => {
    const rows = await prisma.$queryRaw<Array<{ qty: string; total: string }>>`
      SELECT i.qty::text AS qty, COALESCE(SUM(r.change_qty), 0)::text AS total
      FROM inventories i LEFT JOIN inventory_records r ON r.product_id = i.product_id
      WHERE i.product_id = ${productId} GROUP BY i.qty
    `;
    return rows[0] != null && Number(rows[0].qty) === Number(rows[0].total);
  };
  const hasAudit = async (targetId: bigint, action: string) => {
    const rows = await prisma.operationLog.findMany({ where: { targetId, action }, select: { detail: true } });
    return rows.some((row) => String(JSON.stringify(row.detail)).includes('before'));
  };
  try {
    const unit = await prisma.unit.create({ data: { name: `zsr${sfx}`, nameNorm: `zsr${sfx}` }, select: { id: true } });
    unitId = unit.id;
    const product = await productSvc.create({
      name: `zsrp${sfx}`, unitId: String(unit.id), salePrice: '10.00', purchasePrice: '6.00',
      initialQty: '100', aliases: [], spec: null, brandId: null, categoryId: null,
      minStock: null, maxStock: null, status: 'enabled', remark: null,
    } as never, operator);
    productId = toDbId(product.id);
    check('初始库存 100', (await stockOf()) === 100, String(await stockOf()));

    const returnedA = await returnSvc.create(returnDto('2'), operator);
    const aId = toDbId(returnedA.id);
    returnIds.push(aId);
    const aDetail = await query.detail(aId);
    const updateA = {
      id: Number(aId), expectedVersion: aDetail.version, customerId: null, settlement: 'cash',
      returnDate: today, remark: null,
      items: [{ kind: SALE_ITEM_KIND.STANDARD, productId: String(productId), qty: '3', preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: '100.00', taxRate: '0.00', remark: null }],
    } as never;
    const updatesA = await Promise.allSettled([returnSvc.update(updateA, operator), returnSvc.update(updateA, operator)]);
    check('同一退货单并发编辑仅一个成功', updatesA.filter((r) => r.status === 'fulfilled').length === 1, updatesA.map((r) => r.status).join(','));
    check('并发编辑后库存 103', (await stockOf()) === 103, String(await stockOf()));
    check('并发编辑后库存恒等', await identity());
    check('退货编辑审计有 before/after', await hasAudit(aId, 'sale_return_update'));

    const returnedB = await returnSvc.create(returnDto('1'), operator);
    const bId = toDbId(returnedB.id);
    returnIds.push(bId);
    const bDetail = await query.detail(bId);
    const updateB = {
      id: Number(bId), expectedVersion: bDetail.version, customerId: null, settlement: 'cash',
      returnDate: today, remark: null,
      items: [{ kind: SALE_ITEM_KIND.STANDARD, productId: String(productId), qty: '2', preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: '100.00', taxRate: '0.00', remark: null }],
    } as never;
    const [updateBResult, cancelBResult] = await Promise.allSettled([
      returnSvc.update(updateB, operator),
      returnSvc.cancel({ id: Number(bId), cancelReason: 'probe' } as never, operator),
    ]);
    check('退货编辑/作废并发作废成功', cancelBResult.status === 'fulfilled', `update=${updateBResult.status}, cancel=${cancelBResult.status}`);
    check('编辑/作废并发后库存 103', (await stockOf()) === 103, String(await stockOf()));
    check('编辑/作废并发后库存恒等', await identity());
    check('退货作废审计有 before/after', await hasAudit(bId, 'sale_return_cancel'));
  } finally {
    for (const id of returnIds) {
      await prisma.saleReturnItem.deleteMany({ where: { returnOrderId: id } }).catch(() => undefined);
      await prisma.operationLog.deleteMany({ where: { targetId: id } }).catch(() => undefined);
      await prisma.saleReturnOrder.deleteMany({ where: { id } }).catch(() => undefined);
    }
    if (productId != null) {
      await prisma.inventoryRecord.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.inventory.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.operationLog.deleteMany({ where: { targetId: productId } }).catch(() => undefined);
      await prisma.product.deleteMany({ where: { id: productId } }).catch(() => undefined);
    }
    if (unitId != null) await prisma.unit.deleteMany({ where: { id: unitId } }).catch(() => undefined);
    await prisma.$disconnect();
  }
  console.log('probe:sale-return-concurrency PASS');
}

main().catch((e: unknown) => { console.error('probe:sale-return-concurrency FAIL —', e); process.exit(1); });