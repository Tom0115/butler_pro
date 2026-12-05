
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
import { ProductSuggestService } from '../src/modules/product/item/product-suggest.service.js';
import { ProductBatchService } from '../src/modules/product/item/product-batch.service.js';
import { CONCURRENCY, makeCheck, makeOperator, resolveConnectionString } from './crud-probe-lib.js';
import { normalizeForDup } from '@butler/api-contracts';
import { toDbId } from '../src/common/utils/wire-id.js';

const check = makeCheck('crud-product');

async function main() {
  const prisma = new PrismaService(resolveConnectionString(), CONCURRENCY + 10);
  const inventory = new InventoryService(prisma);
  const opLog = new OperationLogService(prisma);
  const createService = new ProductCreateService(prisma, opLog, new ProductInsertService(inventory));
  const updateService = new ProductUpdateService(prisma, opLog);
  const priceService = new ProductPriceService(prisma, opLog);
  const deleteService = new ProductDeleteService(prisma, inventory, opLog);
  const query = new ProductQueryService(prisma);
  const batchService = new ProductBatchService(prisma, inventory, opLog);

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
    const detailRow = await query.detail(toDbId(base.id));
    const listPage = await query.list({ page: 1, pageSize: 20, keywords: `zqp${sfx}` } as never);
    const listRow = listPage.list.find((row) => row.id === base.id);
    const suggestPage = await new ProductSuggestService(prisma).suggest({
      keywords: `zqp${sfx}`,
      limit: 20,
    } as never);
    const suggestRow = suggestPage.list.find((row) => row.id === base.id);
    check(
      '读侧单位名完整：detail / list / suggest 三面 unitName 均非空（兜底不得掩盖联表缺失）',
      detailRow.unitName.length > 0 &&
        listRow != null &&
        listRow.unitName.length > 0 &&
        suggestRow != null &&
        suggestRow.unitName.length > 0,
      JSON.stringify({
        detail: detailRow.unitName,
        list: listRow?.unitName ?? null,
        suggest: suggestRow?.unitName ?? null,
      }),
    );
    const createLog = await prisma.operationLog.findFirst({
      where: { targetId: toDbId(base.id), action: LOG_ACTIONS.PRODUCT_CREATE },
      select: { detail: true },
    });
    const createDetail = createLog?.detail as Record<string, unknown> | undefined;
    check(
      'create 审计 detail 是 snapshot 基线（与档案域同键名），不出现 after',
      createDetail?.snapshot != null && createDetail.after === undefined,
      JSON.stringify(createDetail ? Object.keys(createDetail) : null),
    );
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
    const delLog = await prisma.operationLog.findFirst({
      where: { targetId: toDbId(victim.id), action: LOG_ACTIONS.PRODUCT_DELETE },
      select: { detail: true },
    });
    const delDetail = delLog?.detail as Record<string, unknown> | undefined;
    check(
      '单删审计 detail 是 snapshot 基线，不出现 before',
      delDetail?.snapshot != null && delDetail.before === undefined,
      JSON.stringify(delDetail ? Object.keys(delDetail) : null),
    );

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
        (e: unknown) => e as { bizCode?: string; bizDetails?: { stockQty?: string; recordCount?: number } },
      );
    check(
      '有库存商品删除被拒且码为 HAS_STOCK',
      stockFail?.bizCode === ERR.PRODUCT.HAS_STOCK,
      String(stockFail?.bizCode),
    );
    check(
      'HAS_STOCK details 带 stockQty / recordCount',
      stockFail?.bizDetails?.recordCount === 1 && String(stockFail?.bizDetails?.stockQty) === '2.00',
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

    const missingId = '999999999';

    const bsA = await mk(`zqbs${sfx}_a`);
    const bsB = await mk(`zqbs${sfx}_b`);
    createdIds.push(toDbId(bsA.id), toDbId(bsB.id));
    const bsFirst = await batchService.batchStatus(
      { ids: [bsA.id, bsB.id, missingId], status: 'disabled' } as never,
      operator,
    );
    check('批量启停：两行都改到', bsFirst.updated === 2, `updated=${bsFirst.updated}`);
    check(
      '批量启停：库里已不存在的行→missing',
      bsFirst.skipped.length === 1 &&
        bsFirst.skipped[0].id === missingId &&
        bsFirst.skipped[0].reason === 'missing',
      JSON.stringify(bsFirst.skipped),
    );
    const bsSecond = await batchService.batchStatus(
      { ids: [bsA.id, bsB.id, missingId], status: 'disabled' } as never,
      operator,
    );
    check('批量启停：重复执行 updated=0（幂等）', bsSecond.updated === 0, `updated=${bsSecond.updated}`);
    check(
      '批量启停：已是目标状态→already、不存在→missing，覆盖全部入参',
      bsSecond.skipped.length === 3 &&
        bsSecond.skipped.filter((s) => s.reason === 'already').length === 2 &&
        bsSecond.skipped.some((s) => s.id === missingId && s.reason === 'missing'),
      JSON.stringify(bsSecond.skipped),
    );
    const bsRow = await prisma.product.findUniqueOrThrow({
      where: { id: toDbId(bsA.id) },
      select: { status: true, version: true },
    });
    check(
      '批量启停：状态落库且 version 只前进一步',
      bsRow.status === 'disabled' && bsRow.version === bsA.version + 1,
      `status=${bsRow.status} version=${bsRow.version}`,
    );

    const bsC = await mk(`zqbs${sfx}_c`);
    createdIds.push(toDbId(bsC.id));
    const bsConc = await Promise.all([
      batchService.batchStatus({ ids: [bsC.id], status: 'disabled' } as never, operator),
      batchService.batchStatus({ ids: [bsC.id], status: 'disabled' } as never, operator),
    ]);
    const bsSum = bsConc.reduce((n, r) => n + r.updated, 0);
    check('批量启停并发：全部正常返回、合计只改到 1 行', bsSum === 1, `合计 updated=${bsSum}`);
    const bsCRow = await prisma.product.findUniqueOrThrow({
      where: { id: toDbId(bsC.id) },
      select: { version: true },
    });
    check(
      '批量启停并发：version 只前进一步',
      bsCRow.version === bsC.version + 1,
      `version=${bsCRow.version}`,
    );

    const catName = `zqcat${sfx}`;
    const cat = await prisma.category.create({
      data: { name: catName, nameNorm: normalizeForDup(catName), sortOrder: Date.now() % 2000000000 },
      select: { id: true },
    });
    const bcA = await mk(`zqbc${sfx}_a`);
    createdIds.push(toDbId(bcA.id));
    const bcFirst = await batchService.batchCategory(
      { ids: [bcA.id, missingId], categoryId: String(cat.id) } as never,
      operator,
    );
    check(
      '批量改分类：1 行改到 + 1 行 missing',
      bcFirst.updated === 1 &&
        bcFirst.skipped.length === 1 &&
        bcFirst.skipped[0].reason === 'missing',
      JSON.stringify({ updated: bcFirst.updated, skipped: bcFirst.skipped }),
    );
    const bcSecond = await batchService.batchCategory(
      { ids: [bcA.id, missingId], categoryId: String(cat.id) } as never,
      operator,
    );
    check(
      '批量改分类：重复执行 updated=0、已在该分类→already',
      bcSecond.updated === 0 && bcSecond.skipped.some((s) => s.reason === 'already'),
      JSON.stringify(bcSecond.skipped),
    );
    const bcRow = await prisma.product.findUniqueOrThrow({
      where: { id: toDbId(bcA.id) },
      select: { categoryId: true, version: true },
    });
    check(
      '批量改分类：categoryId 落库且 version 只前进一步',
      String(bcRow.categoryId) === String(cat.id) && bcRow.version === bcA.version + 1,
      `categoryId=${bcRow.categoryId} version=${bcRow.version}`,
    );

    const bdPlain = await mk(`zqbd${sfx}_plain`);
    const bdStocked = await createService.create(
      {
        name: `zqbd${sfx}_stocked`,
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
    createdIds.push(toDbId(bdPlain.id), toDbId(bdStocked.id));
    const bdResult = await batchService.batchDelete(
      { ids: [bdPlain.id, bdStocked.id, missingId] } as never,
      operator,
    );
    check('批量删除：无库存无流水的一行被删', bdResult.deleted === 1, `deleted=${bdResult.deleted}`);
    check(
      '批量删除：deleted + skipped = attempted（不重不漏）',
      bdResult.deleted + bdResult.skipped.length === 3,
      JSON.stringify({ deleted: bdResult.deleted, skipped: bdResult.skipped.length }),
    );
    check(
      '批量删除：有库存行→has_stock、不存在→missing',
      bdResult.skipped.some((s) => s.id === bdStocked.id && s.reasonCode === 'has_stock') &&
        bdResult.skipped.some((s) => s.id === missingId && s.reasonCode === 'missing'),
      JSON.stringify(bdResult.skipped),
    );
    check(
      '批量删除：skipped 全体按 id 升序（单遍分类契约，missing 不再分段前置）',
      bdResult.skipped.every((s, i, arr) => i === 0 || BigInt(arr[i - 1]!.id) < BigInt(s.id)),
      JSON.stringify(bdResult.skipped.map((s) => s.id)),
    );
    check(
      '批量删除：被删行确实没了、跳过行还在',
      (await prisma.product.count({ where: { id: toDbId(bdPlain.id) } })) === 0 &&
        (await prisma.product.count({ where: { id: toDbId(bdStocked.id) } })) === 1,
    );
    const bdLog = await prisma.operationLog.findFirst({
      where: { action: LOG_ACTIONS.PRODUCT_BATCH_DELETE },
      orderBy: { id: 'desc' },
      select: { detail: true },
    });
    const bdDetail = bdLog?.detail as
      | { candidates?: Array<{ id: unknown; snapshot?: Record<string, unknown> }> }
      | undefined;
    const bdLine = bdDetail?.candidates?.find((c) => c.id === bdPlain.id);
    const bdSnap = bdLine?.snapshot;
    check(
      '批量删除：candidates 是 {id, snapshot} 全字段审计快照，与单删同形、价格可审计（坑 171）',
      bdSnap != null &&
        typeof bdSnap.code === 'string' &&
        bdSnap.code.length > 0 &&
        bdSnap.name === `zqbd${sfx}_plain` &&
        bdSnap.spec === null &&
        bdSnap.aliases === null &&
        bdSnap.unitId === String(unitId) &&
        bdSnap.minStock === null &&
        bdSnap.maxStock === null &&
        bdSnap.salePrice === '10.00' &&
        bdSnap.purchasePrice === '6.00' &&
        bdSnap.status === 'enabled' &&
        bdSnap.remark === null,
      JSON.stringify(bdLine),
    );

    const bdPairA = await mk(`zqbd${sfx}_pair_a`);
    const bdPairB = await mk(`zqbd${sfx}_pair_b`);
    createdIds.push(toDbId(bdPairA.id), toDbId(bdPairB.id));
    const bdPairIds = [bdPairA.id, bdPairB.id];
    const bdConc = await Promise.all([
      batchService.batchDelete({ ids: bdPairIds } as never, operator),
      batchService.batchDelete({ ids: bdPairIds } as never, operator),
    ]);
    const bdSum = bdConc.reduce((n, r) => n + r.deleted, 0);
    check('批量删除并发：合计只删 2 行（没有重复删除/重复计数）', bdSum === 2, `合计 deleted=${bdSum}`);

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
    await prisma.category.deleteMany({ where: { name: { contains: sfx } } });
    await prisma.operationLog.deleteMany({ where: { targetDesc: { contains: sfx } } });
    if (unitId != null) await prisma.unit.deleteMany({ where: { id: unitId } });
    await prisma.$disconnect();
  }

  console.log(
    'probe:crud-product PASS — 并发互斥 / 差量不碰未提交字段 / 并发建档只落一行 / 并发删除只成一次 / 并发改价只推进一次 / 并发期初 Σ流水=账面·INIT 各一条 / create·单删审计为 snapshot 基线 / 批量启停幂等且 skipped 分清 already·missing / 批量改分类同口径 / 批量删除 deleted+skipped=attempted 且按 reasonCode 分类 / list 分页同快照',
  );
}

main().catch((e) => {
  console.error('probe:crud-product FAIL —', e);
  process.exit(1);
});
