import { ERR, SALE_ITEM_KIND } from '@butler/api-contracts';
import { PrismaService } from '../src/common/prisma/prisma.service.js';
import { OperationLogService } from '../src/common/logger/operation-log.service.js';
import { ProductCreateService } from '../src/modules/product/item/product-create.service.js';
import { ProductInsertService } from '../src/modules/product/item/product-insert.service.js';
import { SaleService } from '../src/modules/sale/order/sale.service.js';
import { SaleQueryService } from '../src/modules/sale/order/sale-query.service.js';
import { makeCheck, makeOperator, resolveConnectionString } from './crud-probe-lib.js';
import { toDbId } from '../src/common/utils/wire-id.js';

const check = makeCheck('sale-order');
const today = new Date().toISOString().slice(0, 10);

async function main() {
  const prisma = new PrismaService({ connectionString: resolveConnectionString() });
  const opLog = new OperationLogService(prisma);
  const productSvc = new ProductCreateService(prisma, opLog, new ProductInsertService());
  const saleSvc = new SaleService(prisma, opLog, new SaleQueryService(prisma));
  const query = new SaleQueryService(prisma);
  const user = await prisma.user.findFirst({ select: { id: true, username: true } });
  if (!user) throw new Error('users 表为空');
  const operator = makeOperator(user);
  const sfx = Date.now().toString(36).slice(-7);
  const saleIds: bigint[] = [];
  let productId: bigint | null = null;
  let productBId: bigint | null = null;
  let orderCId: bigint | null = null;
  let unitId: bigint | null = null;
  const saleDto = (qty: string, pid: bigint | null = productId) => ({
    customerId: null,
    saleDate: today,
    remark: null,
    items: [{ kind: SALE_ITEM_KIND.STANDARD, productId: String(pid), qty, preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: '100.00', taxRate: '0.00', remark: null }],
    discountAmount: '0',
    settlement: 'cash',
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
  try {
    const unit = await prisma.unit.create({ data: { name: `zso${sfx}`, nameNorm: `zso${sfx}` }, select: { id: true } });
    unitId = unit.id;
    const product = await productSvc.create({
      name: `zsop${sfx}`, unitId: String(unit.id), salePrice: '10.00', purchasePrice: '6.00',
      initialQty: '100', aliases: [], spec: null, brandId: null, categoryId: null,
      minStock: null, maxStock: null, status: 'enabled', remark: null,
    } as never, operator);
    productId = toDbId(product.id);
    check('初始库存 100', (await stockOf()) === 100, String(await stockOf()));

    const creates = await Promise.allSettled(Array.from({ length: 5 }, () => saleSvc.create(saleDto('1'), operator)));
    check('并发创建 5 单全部成功', creates.every((r) => r.status === 'fulfilled'), creates.map((r) => r.status).join(','));
    for (const r of creates) if (r.status === 'fulfilled') saleIds.push(toDbId((r.value as { id: string }).id));
    check('创建后库存 95', (await stockOf()) === 95, String(await stockOf()));
    check('创建后库存恒等', await identity());

    const firstDetail = await query.detail(saleIds[0]!);
    const updateBody = {
      id: Number(saleIds[0]), expectedVersion: firstDetail.version, customerId: null,
      settlement: 'cash', saleDate: today, remark: null, discountAmount: '0',
      items: [{ kind: SALE_ITEM_KIND.STANDARD, productId: String(productId), qty: '2', preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: '100.00', taxRate: '0.00', remark: null }],
    } as never;
    const updates = await Promise.allSettled([saleSvc.update(updateBody, operator), saleSvc.update(updateBody, operator)]);
    check('并发编辑同单仅一个成功', updates.filter((r) => r.status === 'fulfilled').length === 1, updates.map((r) => r.status).join(','));
    check('并发编辑后库存 94', (await stockOf()) === 94, String(await stockOf()));

    const [cancel, createB] = await Promise.allSettled([
      saleSvc.cancel({ id: Number(saleIds[1]), cancelReason: 'probe' } as never, operator),
      saleSvc.create(saleDto('1'), operator),
    ]);
    check('并发作废/创建均成功', cancel.status === 'fulfilled' && createB.status === 'fulfilled', `cancel=${cancel.status}, create=${createB.status}`);
    if (createB.status === 'fulfilled') saleIds.push(toDbId((createB.value as { id: string }).id));
    check('并发作废/创建后库存 94', (await stockOf()) === 94, String(await stockOf()));
    check('并发操作后库存恒等', await identity());

    const cancelLog = await prisma.operationLog.findMany({ where: { targetId: saleIds[1] }, select: { action: true, detail: true } });
    check('作废审计存在 before/after', cancelLog.some((l) => l.action === 'sales_cancel' && l.detail != null && String(JSON.stringify(l.detail)).includes('before')), JSON.stringify(cancelLog));
    const updateLogs = await prisma.operationLog.count({ where: { targetId: saleIds[0], action: 'sales_update' } });
    check('编辑审计存在', updateLogs >= 1, String(updateLogs));

    const productB = await productSvc.create({
      name: `zsob${sfx}`, unitId: String(unitId!), salePrice: '20.00', purchasePrice: null,
      initialQty: '50', aliases: [], spec: null, brandId: null, categoryId: null,
      minStock: null, maxStock: null, status: 'enabled', remark: null,
    } as never, operator);
    productBId = toDbId(productB.id);
    const orderC = await saleSvc.create(saleDto('1', productBId), operator) as { id: string };
    orderCId = toDbId(orderC.id);
    await prisma.product.update({ where: { id: productBId }, data: { status: 'disabled' } });

    const rejectCreate = await saleSvc
      .create(saleDto('1', productBId), operator)
      .then(() => null, (e: { bizCode?: string }) => e);
    check(
      '停售商品开单拒 PRODUCT_DISABLED',
      rejectCreate !== null && rejectCreate.bizCode === ERR.PRODUCT.DISABLED,
      String(rejectCreate),
    );

    const detailC = await query.detail(orderCId);
    const retainedBody = {
      id: Number(orderCId), expectedVersion: detailC.version, customerId: null,
      settlement: 'cash', saleDate: today, remark: null, discountAmount: '0',
      items: [{ kind: SALE_ITEM_KIND.STANDARD, productId: String(productBId), qty: '1', preDiscountUnitPrice: '20.00', finalUnitPrice: '20.00', discountRate: '100.00', taxRate: '0.00', remark: null }],
    } as never;
    const retainedOk = await saleSvc.update(retainedBody, operator).then(() => true, (e: unknown) => e);
    check('编辑挂留停售商品放行', retainedOk === true, String(retainedOk));

    const detail1 = await query.detail(saleIds[0]!);
    const newLineBody = {
      id: Number(saleIds[0]), expectedVersion: detail1.version, customerId: null,
      settlement: 'cash', saleDate: today, remark: null, discountAmount: '0',
      items: [
        { kind: SALE_ITEM_KIND.STANDARD, productId: String(productId), qty: '1', preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: '100.00', taxRate: '0.00', remark: null },
        { kind: SALE_ITEM_KIND.STANDARD, productId: String(productBId), qty: '1', preDiscountUnitPrice: '20.00', finalUnitPrice: '20.00', discountRate: '100.00', taxRate: '0.00', remark: null },
      ],
    } as never;
    const rejectNewLine = await saleSvc
      .update(newLineBody, operator)
      .then(() => null, (e: { bizCode?: string }) => e);
    check(
      '编辑新增停售商品拒 PRODUCT_DISABLED',
      rejectNewLine !== null && rejectNewLine.bizCode === ERR.PRODUCT.DISABLED,
      String(rejectNewLine),
    );
    check('停售校验后 p1 库存恒等', await identity());
  } finally {
    for (const id of saleIds) {
      await prisma.salesOrderItem.deleteMany({ where: { salesOrderId: id } }).catch(() => undefined);
      await prisma.operationLog.deleteMany({ where: { targetId: id } }).catch(() => undefined);
      await prisma.salesOrder.deleteMany({ where: { id } }).catch(() => undefined);
    }
    if (orderCId != null) {
      await prisma.salesOrderItem.deleteMany({ where: { salesOrderId: orderCId } }).catch(() => undefined);
      await prisma.operationLog.deleteMany({ where: { targetId: orderCId } }).catch(() => undefined);
      await prisma.salesOrder.deleteMany({ where: { id: orderCId } }).catch(() => undefined);
    }
    if (productBId != null) {
      await prisma.inventoryRecord.deleteMany({ where: { productId: productBId } }).catch(() => undefined);
      await prisma.inventory.deleteMany({ where: { productId: productBId } }).catch(() => undefined);
      await prisma.operationLog.deleteMany({ where: { targetId: productBId } }).catch(() => undefined);
      await prisma.product.deleteMany({ where: { id: productBId } }).catch(() => undefined);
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
  console.log('probe:sale-order PASS');
}

main().catch((e: unknown) => { console.error('probe:sale-order FAIL —', e); process.exit(1); });