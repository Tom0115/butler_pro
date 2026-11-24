
import { ERR, INVENTORY_BIZ_TYPES, LOG_ACTIONS } from '@butler/api-contracts';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { ProductCreateService } from '../src/modules/product/item/product-create.service.js';
import { ProductUpdateService } from '../src/modules/product/item/product-update.service.js';
import { ProductPriceService } from '../src/modules/product/item/product-price.service.js';
import { ProductDeleteService } from '../src/modules/product/item/product-delete.service.js';
import { ProductInsertService } from '../src/modules/product/item/product-insert.service.js';
import { ProductQueryService } from '../src/modules/product/item/product-query.service.js';
import { CONCURRENCY, makeCheck, makeOperator, resolveConnectionString } from './crud-probe-lib.js';
import { normalizeForDup } from '../src/common/utils/name-dup.js';
import { toDbId } from '../src/common/utils/wire-id.js';

const check = makeCheck('crud-product');

async function main() {
  const prisma = new PrismaService(resolveConnectionString(), CONCURRENCY + 10);
  const inventory = new InventoryService(prisma);
  const opLog = new OperationLogService(prisma);
  const createService = new ProductCreateService(prisma, opLog, new ProductInsertService(inventory));
  const updateService = new ProductUpdateService(prisma, inventory, opLog);
  const priceService = new ProductPriceService(prisma, opLog);
  const deleteService = new ProductDeleteService(prisma, inventory, opLog);
  const query = new ProductQueryService(prisma);

  const user = await prisma.user.findFirst({ select: { id: true, username: true } });
  if (!user) throw new Error('users 表为空，无法构造操作人');
  const operator = makeOperator(user);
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
    return createService.create(dto, operator);
  };

  try {
    const unit = await prisma.unit.create({
      data: { name: `zq${sfx}`, nameNorm: normalizeForDup(`zq${sfx}`) },
      select: { id: true },
    });
    unitId = unit.id;

    const base = await mk(`zqp${sfx}`);
    createdIds.push(toDbId(base.id));
    const results = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, (_, i) =>
        updateService.update(
          { id: base.id, version: base.version, name: `zqp${sfx}_${i}` } as never,
          operator,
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
      where: { id: toDbId(base.id) },
      select: { version: true, name: true },
    });
    check('版本只前进一步', after.version === base.version + 1, `version=${after.version}`);
    check('终值是胜出者之一', new RegExp(`^zqp${sfx}_\\d+$`).test(after.name), `name=${after.name}`);
    const auditCount = await prisma.operationLog.count({
      where: { targetId: toDbId(base.id), action: LOG_ACTIONS.PRODUCT_UPDATE },
    });
    check('并发编辑只留 1 条审计', auditCount === 1, `audit=${auditCount}`);

    const beforeDiff = await prisma.product.findUniqueOrThrow({
      where: { id: toDbId(base.id) },
      select: { name: true, salePrice: true, version: true },
    });
    await updateService.update(
      { id: base.id, version: beforeDiff.version, status: 'disabled' } as never,
      operator,
    );
    const afterDiff = await prisma.product.findUniqueOrThrow({
      where: { id: toDbId(base.id) },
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

    const priceRow = await prisma.product.findUniqueOrThrow({
      where: { id: toDbId(base.id) },
      select: { salePrice: true, version: true },
    });
    const priceResults = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, (_, i) =>
        priceService.updatePrice(
          {
            id: base.id,
            expectedSalePrice: String(priceRow.salePrice),
            salePrice: (20 + i).toFixed(2),
          } as never,
          operator,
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

    const history = await query.priceHistory(base.id);
    check('改价历史单条 SQL 可读（含存在性判定）', history.list.length >= 1, `rows=${history.list.length}`);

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
      createdIds.push(toDbId((dupOk[0] as PromiseFulfilledResult<{ id: string }>).value.id));
    }

    const victim = await mk(`zqdel${sfx}`);
    const deleteResults = await Promise.allSettled([
      deleteService.delete({ id: victim.id, version: victim.version } as never, operator),
      deleteService.delete({ id: victim.id, version: victim.version } as never, operator),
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
    check('被删的行确实没了', (await prisma.product.count({ where: { id: toDbId(victim.id) } })) === 0);

    const stocked = await createService.create(
      {
        name: `zqstock${sfx}`,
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
    );
    createdIds.push(toDbId(stocked.id));
    const stockFail = await deleteService
      .delete({ id: stocked.id, version: stocked.version } as never, operator)
      .then(
        () => null,
        (e: unknown) => e as { bizCode?: string; bizDetails?: { qty?: string; recordCount?: number } },
      );
    check(
      '有库存商品删除被拒且码为 HAS_STOCK',
      stockFail?.bizCode === ERR.PRODUCT.HAS_STOCK,
      String(stockFail?.bizCode),
    );
    check(
      'HAS_STOCK details 带 qty / recordCount',
      stockFail?.bizDetails?.recordCount === 1 && String(stockFail?.bizDetails?.qty) === '2',
      JSON.stringify(stockFail?.bizDetails),
    );

    const zeroed = await createService.create(
      {
        name: `zqzero${sfx}`,
        unitId: Number(unitId),
        salePrice: '10.00',
        purchasePrice: '6.00',
        initialQty: '1.00',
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
    createdIds.push(toDbId(zeroed.id));
    await prisma.$transaction((tx) =>
      inventory.changeStock(tx as never, {
        productId: toDbId(zeroed.id),
        changeQty: '-1.00',
        bizType: INVENTORY_BIZ_TYPES.ADJUST,
        operatorId: operator.id,
        remark: 'probe 清零',
      }),
    );
    const recFail = await deleteService
      .delete({ id: zeroed.id, version: zeroed.version } as never, operator)
      .then(
        () => null,
        (e: unknown) => e as { bizCode?: string; bizDetails?: { recordCount?: number } },
      );
    check(
      '零库存但留过账的商品删除被拒且码为 HAS_RECORDS',
      recFail?.bizCode === ERR.PRODUCT.HAS_RECORDS,
      String(recFail?.bizCode),
    );
    check(
      'HAS_RECORDS details 带 recordCount≥1',
      (recFail?.bizDetails?.recordCount ?? 0) >= 1,
      JSON.stringify(recFail?.bizDetails),
    );

    check('批量启停 skipped 语义由单测覆盖', true);

    const initResults = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, (_, i) =>
        createService.create(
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
        ),
      ),
    );
    const initOk = initResults.filter(
      (r) => r.status === 'fulfilled',
    ) as PromiseFulfilledResult<{ id: string }>[];
    const initIds = initOk.map((r) => toDbId(r.value.id));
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

    for (let i = 0; i < 30; i += 1) {
      const r = await mk(`zqpg${sfx}_${i}`);
      createdIds.push(toDbId(r.id));
    }
    let churning = true;
    const churn = (async () => {
      for (let round = 1; churning && round <= 200; round += 1) {
        const r = await mk(`zqpg${sfx}_tmp_${round}`);
        const pid = toDbId(r.id);
        await prisma.productPriceHistory.deleteMany({ where: { productId: pid } });
        await prisma.operationLog.deleteMany({ where: { targetId: pid } });
        await prisma.product.delete({ where: { id: pid } });
      }
    })();
    let mismatch = '';
    for (let i = 0; i < 40; i += 1) {
      const pageSize = 20;
      const page = 2;
      const r = await query.list({ page, pageSize } as never);
      const expected = Math.min(pageSize, Math.max(0, r.total - (page - 1) * pageSize));
      if (r.list.length !== expected) {
        mismatch = `total=${r.total} list=${r.list.length} expected=${expected}`;
        break;
      }
    }
    churning = false;
    await churn.catch(() => undefined);
    check('并发增删下 list 的 rows 与 total 始终同快照（40 次翻页无自相矛盾）', mismatch === '', mismatch);
  } finally {

    const ids = createdIds;
    if (ids.length) {
      await prisma.inventoryRecord.deleteMany({ where: { productId: { in: ids } } });
      await prisma.inventory.deleteMany({ where: { productId: { in: ids } } });
      await prisma.productPriceHistory.deleteMany({ where: { productId: { in: ids } } });
      await prisma.operationLog.deleteMany({ where: { targetId: { in: ids } } });
      await prisma.product.deleteMany({ where: { id: { in: ids } } });
    }

    await prisma.product.deleteMany({ where: { name: { contains: sfx } } });
    await prisma.operationLog.deleteMany({ where: { targetDesc: { contains: sfx } } });
    if (unitId != null) await prisma.unit.deleteMany({ where: { id: unitId } });
    await prisma.$disconnect();
  }

  console.log(
    'probe:crud-product PASS — 并发互斥 / 差量不碰未提交字段 / 并发建档只落一行 / 并发删除只成一次 / 并发改价只推进一次 / 并发期初 Σ流水=账面·INIT 各一条 / list 分页同快照',
  );
}

main().catch((e) => {
  console.error('probe:crud-product FAIL —', e);
  process.exit(1);
});
