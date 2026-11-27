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
import {
  classifyProductInUse,
  findReferencedProductIds,
  productDeleteLine,
  type ProductDeleteLineRow,
} from './product-data.js';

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
    const ids = dto.ids.map((n) => toDbId(n));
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
    locked: ProductDeleteLineRow[];
    skipped: ProductBatchDeleteResult['skipped'];
    recordCount: Map<string, number>;
    stockQty: Map<string, string>;
    refCounts: Map<bigint, number>;
  }> {
    const skipped: ProductBatchDeleteResult['skipped'] = [];
    const recordCount = new Map<string, number>();
    const stockQty = new Map<string, string>();
    const refCounts = new Map<bigint, number>();
    let locked: ProductDeleteLineRow[] = [];

    if (targets.length === 0) {
      return { locked, skipped, recordCount, stockQty, refCounts };
    }

    const idList = Prisma.join(targets.map((id) => Prisma.sql`${id}::bigint`));
    locked = await tx.$queryRaw<ProductDeleteLineRow[]>`
      SELECT id, code, name, spec,
             unit_id AS "unitId",
             sale_price::text AS "salePrice",
             purchase_price::text AS "purchasePrice"
      FROM products WHERE id IN (${idList}) ORDER BY id FOR UPDATE
    `;
    const lockedQty = await this.inventory.lockExistingStockRows(tx, targets);
    for (const [id, qty] of lockedQty) stockQty.set(id, qty);

    const alive = new Set(locked.map((r) => String(r.id)));
    for (const id of targets) {
      if (!alive.has(String(id))) {
        skipped.push({
          id: toWireId(id),
          name: `#${id}`,
          reason: '不存在或已被删除',
          reasonCode: PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING,
        });
      }
    }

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

    return { locked, skipped, recordCount, stockQty, refCounts };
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
        const { locked, skipped, recordCount, stockQty, refCounts } =
          await this.loadBatchDeleteFacts(tx, targets);

        const deletable: bigint[] = [];
        const candidates: ReturnType<typeof productDeleteLine>[] = [];
        for (const r of locked) {
          const key = String(r.id);
          const records = recordCount.get(key) ?? 0;
          const refs = refCounts.get(r.id) ?? 0;
          const qty = stockQty.get(key) ?? null;
          const reason = classifyProductInUse({ qty, recordCount: records, refCount: refs });
          if (reason === PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED) {
            skipped.push({
              id: toWireId(r.id),
              name: r.name,
              reason: `已被 ${refs} 条单据明细引用（销售/退货）`,
              reasonCode: PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED,
            });
          } else if (reason === PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK) {
            skipped.push({
              id: toWireId(r.id),
              name: r.name,
              reason: '仍有库存',
              reasonCode: PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK,
            });
          } else if (reason === PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS) {
            skipped.push({
              id: toWireId(r.id),
              name: r.name,
              reason: `有 ${records} 条历史流水`,
              reasonCode: PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS,
            });
          } else {
            deletable.push(r.id);
            candidates.push(productDeleteLine(r));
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
