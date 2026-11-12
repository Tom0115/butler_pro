import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES, PRODUCT_STATUS_NAMES } from '@butler/api-contracts';
import type {
  ProductBatchCategoryDto,
  ProductBatchCategoryResult,
  ProductBatchDeleteResult,
  ProductBatchIdsDto,
  ProductBatchStatusDto,
  ProductBatchStatusResult,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { findReferencedProductIds } from './product-db.js';
import { classifyProductDeleteBlock } from './product-delete-eligibility.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';

@Injectable()
export class ProductBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async batchCategory(
    dto: ProductBatchCategoryDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductBatchCategoryResult> {
    const ids = dto.ids.map((n) => BigInt(n));
    const targetCategoryId = dto.categoryId != null ? BigInt(dto.categoryId) : null;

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
          const category = await tx.category.findUnique({
            where: { id: BigInt(dto.categoryId) },
            select: { id: true },
          });
          if (!category) {
            throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '目标分类不存在或已被删除');
          }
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
        const changedSet = new Set(changedIds);
        const rest = dto.ids.filter((id) => !changedSet.has(id));
        const existing = rest.length
          ? await tx.product.findMany({
              where: { id: { in: rest.map((id) => BigInt(id)) } },
              select: { id: true },
            })
          : [];
        const existingSet = new Set(existing.map((r) => toWireId(r.id)));
        const skipped = rest.map((id) => ({
          id,
          reason: (existingSet.has(id) ? 'already' : 'missing') as 'already' | 'missing',
        }));
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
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
            ip,
          },
          { tx },
        );
        return { updated: changedIds.length, skipped };
      },
    );
  }

  async batchStatus(
    dto: ProductBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductBatchStatusResult> {
    const ids = dto.ids.map((n) => BigInt(n));

    return withWriteTx(
      this.prisma,
      { context: 'productBatchStatus' },
      async (tx) => {

        const changed = await tx.product.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: dto.status } },

          data: { status: dto.status, version: { increment: 1 } },
          select: { id: true },
        });
        const changedIds = changed.map((r) => toWireId(r.id));
        const changedSet = new Set(changedIds);
        const rest = dto.ids.filter((id) => !changedSet.has(id));
        const existing = rest.length
          ? await tx.product.findMany({
              where: { id: { in: rest.map((id) => BigInt(id)) } },
              select: { id: true },
            })
          : [];
        const existingSet = new Set(existing.map((r) => toWireId(r.id)));
        const skipped = rest.map((id) => ({
          id,
          reason: (existingSet.has(id) ? 'already' : 'missing') as 'already' | 'missing',
        }));
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_BATCH_STATUS,
            targetDesc: `商品批量${PRODUCT_STATUS_NAMES[dto.status]}（${changedIds.length} 个）`,
            detail: {
              count: changedIds.length,
              status: dto.status,
              ids: changedIds,
              skipped: skipped.length,
            },
            ip,
          },
          { tx },
        );
        return { updated: changedIds.length, skipped };
      },
    );
  }

  async batchDelete(
    dto: ProductBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductBatchDeleteResult> {
    const targets = [...new Set(dto.ids.map((n) => BigInt(n)))].sort((a, b) =>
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
        const skipped: ProductBatchDeleteResult['skipped'] = [];
        const attempted = dto.ids.length;
        const recordCount = new Map<string, number>();
        const stocked = new Set<string>();
        const refCounts = new Map<bigint, number>();
        let locked: Array<{ id: bigint; name: string }> = [];

        if (targets.length > 0) {
          const idList = Prisma.join(targets.map((id) => Prisma.sql`${id}::bigint`));
          locked = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
            SELECT id, name FROM products WHERE id IN (${idList}) ORDER BY id FOR UPDATE
          `;
          await this.inventory.lockStockRows(tx, targets);
          const alive = new Set(locked.map((r) => String(r.id)));
          for (const id of targets) {
            if (!alive.has(String(id))) {
              skipped.push({
                id: Number(id),
                name: `#${id}`,
                reason: '不存在或已被删除',
                reasonCode: 'missing',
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

            const stockRows = await tx.inventory.findMany({
              where: { productId: { in: aliveIds }, qty: { not: 0 } },
              select: { productId: true },
            });
            for (const r of stockRows) stocked.add(r.productId.toString());

            const refed = await findReferencedProductIds(tx, aliveIds);
            for (const [id, count] of refed) refCounts.set(id, count);
          }
        }

        const deletable: bigint[] = [];
        const candidates: Array<{ id: number; name: string }> = [];
        for (const r of locked) {
          const key = String(r.id);
          const records = recordCount.get(key) ?? 0;
          const refs = refCounts.get(r.id) ?? 0;
          const block = classifyProductDeleteBlock({
            hasStock: stocked.has(key),
            recordCount: records,
            refCount: refs,
          });
          if (block === 'referenced') {
            skipped.push({
              id: toWireId(r.id),
              name: r.name,
              reason: `已被 ${refs} 条单据明细引用（销售/进货/退货）`,
              reasonCode: 'referenced',
            });
          } else if (block === 'has_stock') {
            skipped.push({
              id: toWireId(r.id),
              name: r.name,
              reason: '仍有库存',
              reasonCode: 'has_stock',
            });
          } else if (block === 'has_records') {
            skipped.push({
              id: toWireId(r.id),
              name: r.name,
              reason: `有 ${records} 条历史流水`,
              reasonCode: 'has_records',
            });
          } else {
            deletable.push(r.id);
            candidates.push({ id: toWireId(r.id), name: r.name });
          }
        }

        let deleted = 0;
        if (deletable.length > 0) {
          await this.inventory.purgeZeroStock(tx, deletable);
          const result = await tx.product.deleteMany({ where: { id: { in: deletable } } });
          deleted = result.count;
        }

        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_BATCH_DELETE,
            targetDesc: `商品批量删除（${deleted} 个，跳过 ${skipped.length} 个）`,
            detail: { attempted, deleted, candidates, skipped },
            ip,
          },
          { tx },
        );
        return { deleted, skipped };
      },
    );
  }
}
