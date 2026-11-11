
import { randomUUID } from 'node:crypto';
import { LOG_ACTIONS } from '@butler/api-contracts';
import { dupKeyOf } from '../src/modules/product/item/product-shared.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { PurchaseService } from '../src/modules/purchase/purchase.service.js';
import { CONCURRENCY, makeCheck, makeOperator, resolveConnectionString } from './crud-probe-lib.js';
import { normalizeForDup } from '../src/common/utils/name-dup.js';

const check = makeCheck('crud-purchase');
const prisma = new PrismaService(resolveConnectionString(), CONCURRENCY + 10);
const inventory = new InventoryService(prisma as never);
const opLog = new OperationLogService(prisma as never);
const service = new PurchaseService(prisma as never, inventory, opLog);

async function main() {
  const user = await prisma.user.findFirst({ select: { id: true, username: true } });
  if (!user) throw new Error('库里没有用户，无法构造操作人');
  const operator = makeOperator(user);

  const stamp = Date.now().toString(36).slice(-6);
  const unitName = `zp${stamp}`;
  const productName = `zpp${stamp}`;

  const unit = await prisma.unit.create({ data: { name: unitName, nameNorm: normalizeForDup(unitName) }, select: { id: true } });
  const product = await prisma.product.create({
    data: {
      code: `ZP${stamp}`,
      name: productName,
      searchText: productName.toLowerCase(),
      dupKey: dupKeyOf(productName, '', null),
      unitId: unit.id,
      salePrice: '0.00',
    },
    select: { id: true },
  });
  const productId = Number(product.id);
  const orderIds: bigint[] = [];

  try {

    const created = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        service
          .create(
            {
              idempotencyKey: randomUUID(),
              supplierName: `并发供应商${i}`,
              purchaseDate: '2026-11-06',
              items: [{ productId, qty: '1', unitPrice: '2.50' }],
            } as never,
            operator,
            '127.0.0.1',
          )
          .then((d) => ({ ok: true as const, d }))
          .catch((e) => ({ ok: false as const, e })),
      ),
    );
    const okOrders = created.filter((c) => c.ok);
    check('10 并发开单全部成功', okOrders.length === 10, `成功 ${okOrders.length}`);
    for (const c of okOrders) if (c.ok) orderIds.push(BigInt(c.d.id));
    const orderNos = new Set(okOrders.map((c) => (c.ok ? c.d.orderNo : '')));
    check('单号互不相同', orderNos.size === 10, `去重后 ${orderNos.size}`);

    const inv = await prisma.inventory.findUnique({ where: { productId: product.id }, select: { qty: true } });
    check('账面库存正好 +10（无丢失更新）', Number(inv?.qty ?? 0) === 10, `qty=${String(inv?.qty)}`);
    const sum = await prisma.inventoryRecord.aggregate({
      where: { productId: product.id },
      _sum: { changeQty: true },
    });
    check('流水合计 = 账面（A1 恒等式）', Number(sum._sum.changeQty ?? 0) === 10, `Σ=${String(sum._sum.changeQty)}`);
    const createAudits = await prisma.operationLog.count({
      where: { action: LOG_ACTIONS.PURCHASE_CREATE, targetId: { in: orderIds } },
    });
    check('每单都留了开单审计', createAudits === 10, `审计 ${createAudits} 条`);

    const target = okOrders[0];
    if (!target.ok) throw new Error('unreachable');
    const base = await service.detail(target.d.id);
    const results = await Promise.all(
      Array.from({ length: 2 }, (_, i) =>
        service
          .update(
            {
              id: target.d.id,
              expectedVersion: base.version,
              supplierName: `改后供应商${i}`,
              purchaseDate: '2026-11-06',
              items: [{ productId, qty: '1', unitPrice: '2.50' }],
            } as never,
            operator,
            '127.0.0.1',
          )
          .then((r) => ({ ok: true as const, r }))
          .catch((e) => ({ ok: false as const, e })),
      ),
    );
    const won = results.filter((r) => r.ok).length;
    const lost = results.filter((r) => !r.ok);
    check('并发编辑只有 1 个成功', won === 1, `成功 ${won}`);
    const denied = lost[0];
    const details = denied && !denied.ok ? (denied.e as { bizDetails?: { currentVersion?: number } }).bizDetails : undefined;
    check(
      '失败方带 currentVersion（可自动换令牌）',
      typeof details?.currentVersion === 'number' && details.currentVersion === base.version + 1,
      `收到 currentVersion=${String(details?.currentVersion)}`,
    );
    const afterEdit = await service.detail(target.d.id);
    check('版本只前进一步', afterEdit.version === base.version + 1, `version=${afterEdit.version}`);

    const second = okOrders[1];
    if (!second.ok) throw new Error('unreachable');
    const cancels = await Promise.all(
      Array.from({ length: 2 }, () =>
        service
          .cancel({ id: second.d.id, cancelReason: '并发作废测试' } as never, operator, '127.0.0.1')
          .then(() => true)
          .catch(() => false),
      ),
    );
    check('并发作废只成功 1 次', cancels.filter(Boolean).length === 1, `成功 ${cancels.filter(Boolean).length}`);
    const cancelled = await service.detail(second.d.id);
    check('单据最终为已作废', cancelled.status === 'cancelled', `status=${cancelled.status}`);

    console.log('probe:crud-purchase PASS — 并发开单不丢库存 / 单号唯一 / 编辑只赢一次且带 currentVersion / 作废只成一次');
  } finally {
    if (orderIds.length > 0) {
      await prisma.operationLog.deleteMany({ where: { targetId: { in: orderIds } } });
      await prisma.purchaseItem.deleteMany({ where: { purchaseId: { in: orderIds } } });
      await prisma.purchaseOrder.deleteMany({ where: { id: { in: orderIds } } });
    }
    await prisma.inventoryRecord.deleteMany({ where: { productId: product.id } });
    await prisma.inventory.deleteMany({ where: { productId: product.id } });
    await prisma.product.deleteMany({ where: { id: product.id } });
    await prisma.unit.deleteMany({ where: { id: unit.id } });
    await prisma.$disconnect();
  }
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
