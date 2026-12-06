import {
  LOG_ACTIONS,
  LOG_MODULES,
  PRODUCT_BATCH_DELETE_SKIP_REASON,
  PRODUCT_STATUS_NAMES,
} from '@butler/api-contracts';
import type {
  BatchStatusResult,
  ProductBatchCategoryDto,
  ProductBatchDeleteResult,
  ProductBatchIdsDto,
  ProductBatchStatusDto,
} from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/db/write-tx.js';
import { runBatchStatus } from '../../../common/crud/batch-status.js';
import { toDbId, toDbIds, toWireId } from '../../../common/utils/wire-id.js';
import { lockCategoryRow } from '../dictionaries/reference-lock.js';
import {
  PRODUCT_CATEGORY_FK_GUARD,
  PRODUCT_DELETE_GUARD,
  PRODUCT_NOT_FOUND,
} from './product-guard.js';
import {
  classifyProductInUse,
  loadProductUsageFacts,
  productInUseFactText,
} from './product-in-use.js';
import {
  categoryChangeWhere,
  productAuditSnapshot,
  productBatchCategoryLogEntry,
  productBatchDeleteLogEntry,
} from './product-plan.js';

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
  ): Promise<BatchStatusResult> {
    const target = dto.categoryId;
    const targetCategoryId = target != null ? toDbId(target) : null;

    return runBatchStatus({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      context: 'productBatchCategory',
      errorMap: PRODUCT_CATEGORY_FK_GUARD,
      beforeWrite: target == null ? undefined : (tx) => lockCategoryRow(tx, target),
      markChanged: (tx, ids) =>
        tx.product.updateManyAndReturn({
          where: { id: { in: ids }, ...categoryChangeWhere(targetCategoryId) },
          data: { categoryId: targetCategoryId, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.product.findMany({ where: { id: { in: rest } }, select: { id: true } }),
      logEntry: ({ changed, skipped }) =>
        productBatchCategoryLogEntry(operator, { categoryId: target, changed, skipped }),
    });
  }

  async batchStatus(
    dto: ProductBatchStatusDto,
    operator: AuthUser,
  ): Promise<BatchStatusResult> {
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
      markChanged: (tx, ids) =>
        tx.product.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: dto.status } },
          data: { status: dto.status, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.product.findMany({ where: { id: { in: rest } }, select: { id: true } }),
    });
  }

  async batchDelete(
    dto: ProductBatchIdsDto,
    operator: AuthUser,
  ): Promise<ProductBatchDeleteResult> {
    const targets = toDbIds(dto.ids);

    return withWriteTx(
      this.prisma,
      { ...PRODUCT_DELETE_GUARD, context: 'productBatchDelete' },
      async (tx) => {
        const attempted = dto.ids.length;
        const factsById = await loadProductUsageFacts(tx, targets);

        const skipped: ProductBatchDeleteResult['skipped'] = [];
        const deletable: bigint[] = [];
        const candidates: Array<{ id: string; snapshot: ReturnType<typeof productAuditSnapshot> }> =
          [];
        for (const id of targets) {
          const facts = factsById.get(id);
          if (!facts) {
            skipped.push({
              id: toWireId(id),
              name: `#${id}`,
              reason: PRODUCT_NOT_FOUND.message,
              reasonCode: PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING,
            });
            continue;
          }
          const reason = classifyProductInUse(facts);
          if (reason) {
            skipped.push({
              id: toWireId(id),
              name: facts.row.name,
              reason: productInUseFactText(reason, facts),
              reasonCode: reason,
            });
          } else {
            deletable.push(id);
            candidates.push({ id: toWireId(id), snapshot: productAuditSnapshot(facts.row) });
          }
        }

        let deleted = 0;
        if (deletable.length > 0) {
          await this.inventory.purgeZeroStockRows(tx, deletable);
          const result = await tx.product.deleteMany({ where: { id: { in: deletable } } });
          deleted = result.count;
        }

        await this.opLog.log(
          productBatchDeleteLogEntry(operator, { attempted, deleted, candidates, skipped }),
          { tx },
        );
        return { deleted, skipped };
      },
    );
  }
}
