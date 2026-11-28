import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { ProductCreateService } from '../src/modules/product/item/product-create.service.js';
import { ProductInsertService } from '../src/modules/product/item/product-create.service.js';
import { SaleService } from '../src/modules/sale/order/sale.service.js';
import { SaleOutboundService } from '../src/modules/sale/order/sale-outbound.service.js';
import { SaleQueryService } from '../src/modules/sale/order/sale-query.service.js';
import { makeCheck, makeOperator, resolveConnectionString } from './crud-probe-lib.js';
import { buildCustomerSearchText } from '../src/modules/customer/customer-search-text.js';
import { toDbId } from '../src/common/utils/wire-id.js';

const check = makeCheck('sale-last-price');
const day = (offset: number) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);

async function main() {
  const prisma = new PrismaService(resolveConnectionString());
  const inventory = new InventoryService(prisma);
  const opLog = new OperationLogService(prisma);
  const productSvc = new ProductCreateService(prisma, opLog, new ProductInsertService(inventory));
  const saleSvc = new SaleService(prisma, inventory, opLog, new SaleOutboundService(inventory), new SaleQueryService(prisma));
  const query = new SaleQueryService(prisma);
  const user = await prisma.user.findFirst({ select: { id: true, username: true } });
  if (!user) throw new Error('users 表为空');
  const operator = makeOperator(user);
  const sfx = Date.now().toString(36).slice(-7);
  const saleIds: bigint[] = [];
  let customerId: bigint | null = null;
  let productId: bigint | null = null;
  let unitId: bigint | null = null;
  const saleDto = (date: string) => ({
    customerId: String(customerId), saleDate: date, remark: null,
    items: [{ productId: String(productId), qty: '1', preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: '100.00', taxRate: '0.00', remark: null }],
    discountAmount: '0', settlement: 'cash',
  }) as never;
  try {
    const customer = await prisma.customer.create({ data: { name: `lp${sfx}`, nameNorm: `lp${sfx}`, searchText: buildCustomerSearchText({ name: `lp${sfx}`, contact: null, phone: null }) }, select: { id: true } });
    customerId = customer.id;
    const unit = await prisma.unit.create({ data: { name: `lpu${sfx}`, nameNorm: `lpu${sfx}` }, select: { id: true } });
    unitId = unit.id;
    const product = await productSvc.create({
      name: `lpp${sfx}`, unitId: String(unit.id), salePrice: '10.00', purchasePrice: '6.00',
      initialQty: '10', aliases: [], spec: null, brandId: null, categoryId: null,
      minStock: null, maxStock: null, status: 'enabled', remark: null,
    } as never, operator);
    productId = toDbId(product.id);

    const todaySale = await saleSvc.create(saleDto(day(0)), operator);
    saleIds.push(toDbId(todaySale.id));
    const oldSale = await saleSvc.create(saleDto(day(30)), operator);
    saleIds.push(toDbId(oldSale.id));
    const last = await query.lastPrice({ customerId: String(customerId), productIds: [String(productId)] });
    check('最近成交价按业务日期而非录入 id', last.list[0]?.orderNo === todaySale.orderNo, `got=${last.list[0]?.orderNo}, expected=${todaySale.orderNo}, old=${oldSale.orderNo}`);
  } finally {
    for (const id of saleIds) {
      await prisma.salesOrderItem.deleteMany({ where: { salesOrderId: id } }).catch(() => undefined);
      await prisma.operationLog.deleteMany({ where: { targetId: id } }).catch(() => undefined);
      await prisma.salesOrder.deleteMany({ where: { id } }).catch(() => undefined);
    }
    if (productId != null) {
      await prisma.inventoryRecord.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.inventory.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.operationLog.deleteMany({ where: { targetId: productId } }).catch(() => undefined);
      await prisma.product.deleteMany({ where: { id: productId } }).catch(() => undefined);
    }
    if (customerId != null) await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => undefined);
    if (unitId != null) await prisma.unit.deleteMany({ where: { id: unitId } }).catch(() => undefined);
    await prisma.$disconnect();
  }
  console.log('probe:sale-last-price PASS');
}

main().catch((e: unknown) => { console.error('probe:sale-last-price FAIL —', e); process.exit(1); });