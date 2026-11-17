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

const check = makeCheck('sale-query');
const today = new Date().toISOString().slice(0, 10);

async function main() {
  const prisma = new PrismaService(resolveConnectionString());
  const inventory = new InventoryService(prisma);
  const opLog = new OperationLogService(prisma);
  const productSvc = new ProductCreateService(prisma, opLog, new ProductInsertService(inventory));
  const saleSvc = new SaleService(prisma, inventory, opLog, new SaleOutboundService(inventory), new SaleQueryService(prisma));
  const saleQuery = new SaleQueryService(prisma);
  const returnSvc = new SaleReturnService(prisma, inventory, opLog, new SaleReturnQueryService(prisma));
  const returnQuery = new SaleReturnQueryService(prisma);
  const user = await prisma.user.findFirst({ select: { id: true, username: true } });
  if (!user) throw new Error('users 表为空');
  const operator = makeOperator(user);
  const sfx = Date.now().toString(36).slice(-7);
  let productId: bigint | null = null;
  let unitId: bigint | null = null;
  let saleId: bigint | null = null;
  let returnId: bigint | null = null;
  try {
    const unit = await prisma.unit.create({ data: { name: `zsq${sfx}`, nameNorm: `zsq${sfx}` }, select: { id: true } });
    unitId = unit.id;
    const product = await productSvc.create({
      name: `zsqp${sfx}`, unitId: Number(unit.id), salePrice: '10.00', purchasePrice: '6.00',
      initialQty: '10', aliases: [], spec: null, brandId: null, categoryId: null,
      minStock: null, maxStock: null, status: 'enabled', remark: null,
    } as never, operator);
    productId = BigInt(product.id);
    const sale = await saleSvc.create({
      idempotencyKey: crypto.randomUUID(), customerId: null, saleDate: today, remark: null,
      items: [{ productId: Number(productId), qty: '2', finalUnitPrice: '10.00', discountRate: 100, taxRate: 0, remark: null }],
      discountAmount: '0', settlement: 'cash',
    } as never, operator);
    saleId = BigInt(sale.id);
    const saleList = await saleQuery.list({ page: 1, pageSize: 20 } as never);
    check('销售列表包含新建单', saleList.list.some((r) => r.id === sale.id), String(saleList.total));
    check('销售列表 totals 完整', saleList.totals.length === 3 && saleList.totals[0]?.label === '单数');
    const saleKeyword = await saleQuery.list({ page: 1, pageSize: 20, keyword: `zsqp${sfx}` } as never);
    check('销售列表关键词命中', saleKeyword.list.some((r) => r.id === sale.id), String(saleKeyword.total));
    const saleDetail = await saleQuery.detail(saleId);
    check('销售详情 items 非空', (saleDetail.items?.length ?? 0) === 1, String(saleDetail.items?.length));
    check('销售详情金额正确', saleDetail.totalAmount === '20.00', saleDetail.totalAmount);
    check('销售详情 invoiceSummary 正确', saleDetail.invoiceSummary?.amountWithTax === '20.00', String(saleDetail.invoiceSummary?.amountWithTax));
    check('销售详情折前价快照正确', saleDetail.items[0]?.preDiscountUnitPrice === '10.00', String(saleDetail.items[0]?.preDiscountUnitPrice));
    check('销售详情档案售价快照正确', saleDetail.items[0]?.catalogUnitPrice === '10.00', String(saleDetail.items[0]?.catalogUnitPrice));
    const snapshotName = saleDetail.items[0]?.productName;
    await prisma.product.update({ where: { id: productId }, data: { name: 'renamed-' + sfx } });
    const renamedDetail = await saleQuery.detail(saleId);
    check('商品改名后销售详情保持快照', renamedDetail.items[0]?.productName === snapshotName, 'got=' + String(renamedDetail.items[0]?.productName) + ', expected=' + String(snapshotName));

    const ret = await returnSvc.create({
      idempotencyKey: crypto.randomUUID(), salesOrderId: Number(saleId), customerId: null,
      settlement: 'cash', returnDate: today, remark: null,
      items: [{ productId: Number(productId), qty: '1', finalUnitPrice: '10.00', discountRate: 100, taxRate: 0, remark: null }],
    } as never, operator);
    returnId = BigInt(ret.id);
    const returnList = await returnQuery.list({ page: 1, pageSize: 20 } as never);
    check('退货列表包含新建单', returnList.list.some((r) => r.id === Number(returnId)), String(returnList.total));
    check('退货列表 totals 完整', returnList.totals.length === 2);
    check('退货列表不返回 items', returnList.list.every((row) => !('items' in row)));
    const returnDetail = await returnQuery.detail(returnId);
    check('退货详情 items 非空', returnDetail.items.length === 1, String(returnDetail.items.length));
    check('退货详情金额正确', returnDetail.returnAmount === '10.00', returnDetail.returnAmount);
  } finally {
    if (returnId != null) {
      await prisma.saleReturnItem.deleteMany({ where: { returnOrderId: returnId } }).catch(() => undefined);
      await prisma.operationLog.deleteMany({ where: { targetId: returnId } }).catch(() => undefined);
      await prisma.saleReturnOrder.deleteMany({ where: { id: returnId } }).catch(() => undefined);
    }
    if (saleId != null) {
      await prisma.salesOrderItem.deleteMany({ where: { salesOrderId: saleId } }).catch(() => undefined);
      await prisma.operationLog.deleteMany({ where: { targetId: saleId } }).catch(() => undefined);
      await prisma.salesOrder.deleteMany({ where: { id: saleId } }).catch(() => undefined);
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
  console.log('probe:sale-query PASS');
}

main().catch((e: unknown) => { console.error('probe:sale-query FAIL —', e); process.exit(1); });