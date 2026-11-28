import {
  BATCH_SKIP_REASON,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PRODUCT_BATCH_DELETE_SKIP_REASON,
  PRODUCT_STATUS_NAMES,
} from '@butler/api-contracts';
import type {
  ProductBatchCategoryDto,
  ProductBatchCategoryResult,
  ProductBatchDeleteResult,
  ProductBatchIdsDto,
  ProductBatchStatusDto,
  ProductBatchStatusResult,
} from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { runBatchStatus } from '../../../common/crud/batch-status.js';
import { toDbId, toWireId } from '../../../common/utils/wire-id.js';
import { lockCategoryRow } from '../dictionaries/reference-lock.js';
import { PRODUCT_NOT_FOUND } from './product-guard.js';
import {
  classifyProductInUse,
  findReferencedProductIds,
  productInUseFactText,
  toProductInUseFacts,
} from './product-in-use.js';
import { productAuditSnapshot, type ProductAuditRow } from './product-data.js';

@Injectable()
export class ProductBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async batchCategory(
    dto: ProductBatchCategoryDto,
    operator: AuthUser,
  ): Promise<ProductBatchCategoryResult> {
    const ids = dto.ids
      .map((n) => toDbId(n))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const targetCategoryId = dto.categoryId != null ? toDbId(dto.categoryId) : null;

    return withWriteTx(
      this.prisma,
      {
        fk: {
          code: ERR.PRODUCT.CATEGORY_NOT_FOUND,
          message: '目标分类不存在或已被删除，请刷新后重试',
        },
        context: 'productBatchCategory',
      },
      async (tx) => {
        if (dto.categoryId != null) {
          await lockCategoryRow(tx, dto.categoryId);
        }
        const result = await tx.product.updateManyAndReturn({

          where: {
            id: { in: ids },
            ...(targetCategoryId == null
              ? { NOT: { categoryId: null } }
              : { OR: [{ categoryId: null }, { categoryId: { not: targetCategoryId } }] }),
          },
          data: {
            categoryId: targetCategoryId,

            version: { increment: 1 },
          },
          select: { id: true },
        });
        const changedIds = result.map((r) => toWireId(r.id));
        const changedSet = new Set(result.map((r) => r.id));
        const restIds = ids.filter((id) => !changedSet.has(id));
        const existingSet = new Set(
          restIds.length > 0
            ? (await tx.product.findMany({ where: { id: { in: restIds } }, select: { id: true } })).map(
                (r) => r.id,
              )
            : [],
        );
        const skipped = restIds.map((id) => ({
          id: toWireId(id),
          reason: existingSet.has(id) ? BATCH_SKIP_REASON.ALREADY : BATCH_SKIP_REASON.MISSING,
        }));
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_BATCH_CATEGORY,
            targetDesc: `商品批量改分类（${changedIds.length} 个）`,
            detail: {
              count: changedIds.length,
              categoryId: dto.categoryId,
              ids: changedIds,
              skipped: skipped.length,
            },
          },
          { tx },
        );
        return { updated: changedIds.length, skipped };
      },
    );
  }

  async batchStatus(
    dto: ProductBatchStatusDto,
    operator: AuthUser,
  ): Promise<ProductBatchStatusResult> {
    return runBatchStatus({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      status: dto.status,
      statusLabel: PRODUCT_STATUS_NAMES[dto.status],
      context: 'productBatchStatus',
      label: '商品',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_STATUS,
      markChanged: (tx, ids, status) =>
        tx.product.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: status } },
          data: { status, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.product.findMany({ where: { id: { in: rest } }, select: { id: true } }),
    });
  }

  private async loadBatchDeleteFacts(
    tx: Prisma.TransactionClient,
    targets: bigint[],
  ): Promise<{
    lockedById: Map<bigint, ProductAuditRow & { id: bigint }>;
    recordCount: Map<string, number>;
    stockQty: Map<string, string>;
    refCounts: Map<bigint, number>;
  }> {
    const recordCount = new Map<string, number>();
    const stockQty = new Map<string, string>();
    const refCounts = new Map<bigint, number>();
    const lockedById = new Map<bigint, ProductAuditRow & { id: bigint }>();

    if (targets.length === 0) {
      return { lockedById, recordCount, stockQty, refCounts };
    }

    const idList = Prisma.join(targets.map((id) => Prisma.sql`${id}::bigint`));
    const locked = await tx.$queryRaw<Array<ProductAuditRow & { id: bigint }>>`
      SELECT id, code, name, spec, aliases,
             category_id AS "categoryId",
             brand_id AS "brandId",
             unit_id AS "unitId",
             min_stock::text AS "minStock",
             max_stock::text AS "maxStock",
             sale_price::text AS "salePrice",
             purchase_price::text AS "purchasePrice",
             status::text AS "status",
             remark
      FROM products WHERE id IN (${idList}) ORDER BY id FOR UPDATE
    `;
    for (const row of locked) lockedById.set(row.id, row);
    const lockedQty = await this.inventory.lockExistingStockRows(tx, targets);
    for (const [id, qty] of lockedQty) stockQty.set(id, qty);

    const aliveIds = locked.map((r) => r.id);
    if (aliveIds.length > 0) {
      const recorded = await tx.inventoryRecord.groupBy({
        by: ['productId'],
        where: { productId: { in: aliveIds } },
        _count: { _all: true },
      });
      for (const r of recorded) recordCount.set(r.productId.toString(), r._count._all);

      const refed = await findReferencedProductIds(tx, aliveIds);
      for (const [id, count] of refed) refCounts.set(id, count);
    }

    return { lockedById, recordCount, stockQty, refCounts };
  }

  async batchDelete(
    dto: ProductBatchIdsDto,
    operator: AuthUser,
  ): Promise<ProductBatchDeleteResult> {
    const targets = [...new Set(dto.ids.map((n) => toDbId(n)))].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );

    return withWriteTx(
      this.prisma,
      {
        fk: {
          code: ERR.PRODUCT.IN_USE,
          message:
            '部分商品在删除瞬间被新的库存或单据挂上，本次未删除任何商品，请刷新后重试；长期不用可改为停用',
        },
        context: 'productBatchDelete',
      },
      async (tx) => {
        const attempted = dto.ids.length;
        const { lockedById, recordCount, stockQty, refCounts } =
          await this.loadBatchDeleteFacts(tx, targets);

        const skipped: ProductBatchDeleteResult['skipped'] = [];
        const deletable: bigint[] = [];
        const candidates: Array<{ id: string; snapshot: ReturnType<typeof productAuditSnapshot> }> =
          [];
        for (const id of targets) {
          const locked = lockedById.get(id);
          if (!locked) {
            skipped.push({
              id: toWireId(id),
              name: `#${id}`,
              reason: PRODUCT_NOT_FOUND.message,
              reasonCode: PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING,
            });
            continue;
          }
          const key = String(id);
          const facts = toProductInUseFacts(
            stockQty.get(key) ?? null,
            recordCount.get(key) ?? 0,
            refCounts.get(id) ?? 0,
          );
          const reason = classifyProductInUse(facts);
          if (reason) {
            skipped.push({
              id: toWireId(id),
              name: locked.name,
              reason: productInUseFactText(reason, facts),
              reasonCode: reason,
            });
          } else {
            deletable.push(id);
            candidates.push({ id: toWireId(id), snapshot: productAuditSnapshot(locked) });
          }
        }

        let deleted = 0;
        if (deletable.length > 0) {
          await this.inventory.purgeZeroStockRows(tx, deletable);
          const result = await tx.product.deleteMany({ where: { id: { in: deletable } } });
          deleted = result.count;
        }

        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_BATCH_DELETE,
            targetDesc: `商品批量删除（${deleted} 个，跳过 ${skipped.length} 个）`,
            detail: { attempted, deleted, candidates, skipped },
          },
          { tx },
        );
        return { deleted, skipped };
      },
    );
  }
}
