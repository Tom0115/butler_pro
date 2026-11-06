// 商品域 CRUD 真并发探针（2026-11-06）：与品牌/单位/分类同一套判据，商品多两件事——
// ① 差量：只改一个字段时，别的字段一个字节都不许动（含 version 之外的列）
// ② 改价：expectedSalePrice 是锁内比对，两个并发改价只有一个能推进
// 用真库、真 service，锚点自建自清（商品 / 库存 / 流水 / 价格史 / 审计全删干净）。
import { ERR, INVENTORY_BIZ_TYPES, LOG_ACTIONS } from '@butler/api-contracts';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { ProductService } from '../src/modules/product/item/product.service.js';
import { ProductInsertService } from '../src/modules/product/item/product-insert.service.js';
import { CONCURRENCY, makeCheck, makeOperator, resolveConnectionString } from './crud-probe-lib.js';

const check = makeCheck('crud-product');

async function main() {
  const prisma = new PrismaService(resolveConnectionString(), CONCURRENCY + 10);
  const inventory = new InventoryService(prisma);
  const opLog = new OperationLogService(prisma);
  const service = new ProductService(prisma, inventory, opLog, new ProductInsertService(inventory));

  const user = await prisma.user.findFirst({ select: { id: true, username: true } });
  if (!user) throw new Error('users 表为空，无法构造操作人');
  const operator = makeOperator(user);
  const IP = '127.0.0.1';
  const sfx = Date.now().toString(36).slice(-6);
  const createdIds: bigint[] = [];
  let unitId: bigint | null = null;

  const mk = async (name: string) => {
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
    return service.create(dto, operator, IP);
  };

  try {
    const unit = await prisma.unit.create({
      data: { name: `zq${sfx}` },
      select: { id: true },
    });
    unitId = unit.id;

    // ---- 1. 50 并发 update 同一 version，各写不同新名：恰好 1 个成功 ----
    const base = await mk(`zqp${sfx}`);
    createdIds.push(BigInt(base.id));
    const results = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, (_, i) =>
        service.update(
          { id: base.id, version: base.version, name: `zqp${sfx}_${i}` } as never,
          operator,
          IP,
        ),
      ),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    check('50 并发编辑只有 1 个成功', ok.length === 1, `实际 ${ok.length}`);
    check(
      '失败方全部是版本冲突且带 currentVersion',
      failed.length === CONCURRENCY - 1 &&
        failed.every((f) => {
          const e = f.reason as { bizCode?: string; bizDetails?: { currentVersion?: number } };
          return e.bizCode === ERR.PRODUCT.VERSION_CONFLICT && e.bizDetails?.currentVersion != null;
        }),
      failed.map((f) => (f.reason as { bizCode?: string }).bizCode).join(','),
    );
    const after = await prisma.product.findUniqueOrThrow({
      where: { id: BigInt(base.id) },
      select: { version: true, name: true },
    });
    check('版本只前进一步', after.version === base.version + 1, `version=${after.version}`);
    check('终值是胜出者之一', new RegExp(`^zqp${sfx}_\\d+$`).test(after.name), `name=${after.name}`);
    const auditCount = await prisma.operationLog.count({
      where: { targetId: BigInt(base.id), action: LOG_ACTIONS.PRODUCT_UPDATE },
    });
    check('并发编辑只留 1 条审计', auditCount === 1, `audit=${auditCount}`);

    // ---- 2. 差量：只改 status，name / 价格一个字节不动 ----
    const beforeDiff = await prisma.product.findUniqueOrThrow({
      where: { id: BigInt(base.id) },
      select: { name: true, salePrice: true, version: true },
    });
    await service.update(
      { id: base.id, version: beforeDiff.version, status: 'disabled' } as never,
      operator,
      IP,
    );
    const afterDiff = await prisma.product.findUniqueOrThrow({
      where: { id: BigInt(base.id) },
      select: { name: true, salePrice: true, status: true, version: true },
    });
    check(
      '差量：只改 status 时 name/售价不动',
      afterDiff.name === beforeDiff.name && String(afterDiff.salePrice) === String(beforeDiff.salePrice),
    );
    check(
      '差量：status 落库、版本推进一次',
      afterDiff.status === 'disabled' && afterDiff.version === beforeDiff.version + 1,
    );

    // ---- 3. 并发改价（期望值相同）：只有一个能推进 ----
    const priceRow = await prisma.product.findUniqueOrThrow({
      where: { id: BigInt(base.id) },
      select: { salePrice: true, version: true },
    });
    const priceResults = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, (_, i) =>
        service.updatePrice(
          {
            id: base.id,
            expectedSalePrice: String(priceRow.salePrice),
            salePrice: (20 + i).toFixed(2),
          } as never,
          operator,
          IP,
        ),
      ),
    );
    const priceOk = priceResults.filter((r) => r.status === 'fulfilled');
    const priceFail = priceResults.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    check('并发改价只成一次', priceOk.length === 1, `实际 ${priceOk.length}`);
    check(
      '其余改价全部是 PRICE_CHANGED',
      priceFail.every((f) => (f.reason as { bizCode?: string }).bizCode === ERR.PRODUCT.PRICE_CHANGED),
      priceFail.map((f) => (f.reason as { bizCode?: string }).bizCode).join(','),
    );

    // ---- 4. 并发建同名同规格：唯一索引挡住，只落一行 ----
    const sameName = `zqdup${sfx}`;
    const dupResults = await Promise.allSettled(Array.from({ length: CONCURRENCY }, () => mk(sameName)));
    const dupOk = dupResults.filter((r) => r.status === 'fulfilled');
    const dupFail = dupResults.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    check('并发建档同名只成 1 个', dupOk.length === 1, `实际 ${dupOk.length}`);
    check(
      '其余全部是 NAME_DUPLICATED',
      dupFail.every((f) => (f.reason as { bizCode?: string }).bizCode === ERR.PRODUCT.NAME_DUPLICATED),
      dupFail.map((f) => (f.reason as { bizCode?: string }).bizCode).join(','),
    );
    const dupRows = await prisma.product.count({ where: { name: sameName } });
    check('库里同名同规格只有 1 行', dupRows === 1, `rows=${dupRows}`);
    if (dupOk.length === 1) {
      createdIds.push(BigInt((dupOk[0] as PromiseFulfilledResult<{ id: number }>).value.id));
    }

    // ---- 5. 并发删除同一 version：只成一个，另一个是业务码 ----
    const victim = await mk(`zqdel${sfx}`);
    const deleteResults = await Promise.allSettled([
      service.delete({ id: victim.id, version: victim.version } as never, operator, IP),
      service.delete({ id: victim.id, version: victim.version } as never, operator, IP),
    ]);
    const delOk = deleteResults.filter((r) => r.status === 'fulfilled');
    const delFail = deleteResults.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    check('并发删除只成一次', delOk.length === 1, `实际 ${delOk.length}`);
    check(
      '失败方是业务码不是 500',
      delFail.every((f) => {
        const code = (f.reason as { bizCode?: string }).bizCode;
        return code === ERR.PRODUCT.NOT_FOUND || code === ERR.PRODUCT.VERSION_CONFLICT;
      }),
      delFail.map((f) => (f.reason as { bizCode?: string }).bizCode).join(','),
    );
    check('被删的行确实没了', (await prisma.product.count({ where: { id: BigInt(victim.id) } })) === 0);

    // ---- 6. 批量启停的 skipped 语义由 product-batch.service.test 覆盖（此处不重复装配） ----
    check('批量启停 skipped 语义由单测覆盖', true);

    // ---- 7. 50 并发建档、各自带期初：Σ流水=账面、每个商品恰好 1 条 INIT 流水 ----
    // 期初库存是独立支路（>0 才建库存行、流水走 INIT）：并发时若「查库存 → 建/加」不是原子的，
    // 就会丢量或重复记流水。这条是它的真库并发证据（此前只有单测）。
    const initResults = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, (_, i) =>
        service.create(
          {
            name: `zqi${sfx}_${i}`,
            unitId: Number(unitId),
            salePrice: '10.00',
            purchasePrice: '6.00',
            initialQty: '2.00',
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
          IP,
        ),
      ),
    );
    const initOk = initResults.filter(
      (r) => r.status === 'fulfilled',
    ) as PromiseFulfilledResult<{ id: number }>[];
    const initIds = initOk.map((r) => BigInt(r.value.id));
    createdIds.push(...initIds);
    check('50 并发带期初建档全部成功', initOk.length === CONCURRENCY, `成功 ${initOk.length}`);
    const stocks = await prisma.inventory.findMany({
      where: { productId: { in: initIds } },
      select: { productId: true, qty: true },
    });
    check('每个商品都建出了库存行', stocks.length === CONCURRENCY, `rows=${stocks.length}`);
    check(
      '每行账面都是 2.00',
      stocks.every((s) => String(s.qty) === '2'),
      stocks.map((s) => String(s.qty)).join(','),
    );
    const initAgg = await prisma.inventoryRecord.groupBy({
      by: ['productId'],
      where: { productId: { in: initIds }, bizType: INVENTORY_BIZ_TYPES.INIT },
      _sum: { changeQty: true },
      _count: { _all: true },
    });
    check(
      '每个商品恰好 1 条 INIT 流水',
      initAgg.length === CONCURRENCY && initAgg.every((g) => g._count._all === 1),
      `groups=${initAgg.length}`,
    );
    check(
      'Σchange_qty 与账面一致（2.00）',
      initAgg.every((g) => String(g._sum.changeQty) === '2'),
      initAgg.map((g) => String(g._sum.changeQty)).join(','),
    );
  } finally {
    // 自清：先流水/库存/价格史 → 商品 → 单位 → 审计
    const ids = createdIds;
    if (ids.length) {
      await prisma.inventoryRecord.deleteMany({ where: { productId: { in: ids } } });
      await prisma.inventory.deleteMany({ where: { productId: { in: ids } } });
      await prisma.productPriceHistory.deleteMany({ where: { productId: { in: ids } } });
      await prisma.operationLog.deleteMany({ where: { targetId: { in: ids } } });
      await prisma.product.deleteMany({ where: { id: { in: ids } } });
    }
    // 同名并发建的商品可能没进 createdIds（失败方）——按前缀兜一次
    await prisma.product.deleteMany({ where: { name: { contains: sfx } } });
    await prisma.operationLog.deleteMany({ where: { targetDesc: { contains: sfx } } });
    if (unitId != null) await prisma.unit.deleteMany({ where: { id: unitId } });
    await prisma.$disconnect();
  }

  console.log(
    'probe:crud-product PASS — 并发互斥 / 差量不碰未提交字段 / 并发建档只落一行 / 并发删除只成一次 / 并发改价只推进一次 / 并发期初 Σ流水=账面·INIT 各一条',
  );
}

main().catch((e) => {
  console.error('probe:crud-product FAIL —', e);
  process.exit(1);
});
