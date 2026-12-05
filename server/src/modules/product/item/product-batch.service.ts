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
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { runBatchStatus } from '../../../common/crud/batch-status.js';
import { toDbId, toWireId } from '../../../common/utils/wire-id.js';
import { lockCategoryRow } from '../dictionaries/reference-lock.js';
import { PRODUCT_DELETE_GUARD, PRODUCT_NOT_FOUND } from './product-guard.js';
import {
  classifyProductInUse,
  loadProductUsageFacts,
  productInUseFactText,
} from './product-in-use.js';
import { productAuditSnapshot } from './product-row.js';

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
    const ids = [...new Set(dto.ids.map((n) => toDbId(n)))].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const targetCategoryId = dto.categoryId != null ? toDbId(dto.categoryId) : null;

    return withWriteTx(
      this.prisma,
      {
        fk: {
          code: ERR.DICTIONARY.CATEGORY_NOT_FOUND,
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
    const targets = [...new Set(dto.ids.map((n) => toDbId(n)))].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );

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
