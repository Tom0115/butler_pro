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
import { PrismaService } from '../../../prisma/prisma.service.js';
import { InventoryService } from '../../../inventory/stock/inventory.service.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import { OperationLogService } from '../../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../../auth/auth.decorators.js';
import { findReferencedProductIds } from './product-reference.js';
import { withWriteTx } from '../../../../common/crud/write-tx.js';
import { finishWrite } from '../../../../common/crud/complete.js';
import { productDeleteLine } from '../shared/product-audit.js';
import { deleteProductsCore } from './product-delete-core.js';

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
        const changedIds = result.map((r) => Number(r.id));
        const changedSet = new Set(changedIds);
        const rest = dto.ids.filter((id) => !changedSet.has(id));
        const existing = rest.length
          ? await tx.product.findMany({
              where: { id: { in: rest.map((id) => BigInt(id)) } },
              select: { id: true },
            })
          : [];
        const existingSet = new Set(existing.map((r) => Number(r.id)));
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
        return finishWrite(tx, { updated: changedIds.length, skipped });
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
        const changedIds = changed.map((r) => Number(r.id));
        const changedSet = new Set(changedIds);
        const rest = dto.ids.filter((id) => !changedSet.has(id));
        const existing = rest.length
          ? await tx.product.findMany({
              where: { id: { in: rest.map((id) => BigInt(id)) } },
              select: { id: true },
            })
          : [];
        const existingSet = new Set(existing.map((r) => Number(r.id)));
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
        return finishWrite(tx, { updated: changedIds.length, skipped });
      },
    );
  }

  async batchDelete(
    dto: ProductBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductBatchDeleteResult> {
    const ids = dto.ids.map((n) => BigInt(n));

    const [products, recorded, stocked, itemRefed] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),

      this.prisma.inventoryRecord.groupBy({
        by: ['productId'],
        where: { productId: { in: ids } },
        _count: { _all: true },
      }),

      this.prisma.inventory.findMany({
        where: { productId: { in: ids }, qty: { not: 0 } },
        select: { productId: true },
      }),

      findReferencedProductIds(this.prisma, ids),
    ]);
    const recordCount = new Map(recorded.map((r) => [r.productId.toString(), r._count._all]));
    const hasStock = new Set(stocked.map((r) => r.productId.toString()));
    const nameById = new Map(products.map((p) => [p.id.toString(), p.name]));

    const deletable: bigint[] = [];
    const skipped: ProductBatchDeleteResult['skipped'] = [];
    for (const id of dto.ids) {
      const key = String(id);
      const name = nameById.get(key);
      const records = recordCount.get(key) ?? 0;
      const refs = itemRefed.get(BigInt(id)) ?? 0;
      if (name === undefined) {
        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
      } else if (records > 0) {
        skipped.push({ id, name, reason: `已有 ${records} 条出入库流水或单据记录` });
      } else if (refs > 0) {
        skipped.push({
          id,
          name,
          reason: `已被 ${refs} 条单据明细引用（销售/进货/退货/盘点）`,
        });
      } else if (hasStock.has(key)) {
        skipped.push({ id, name, reason: '仍有库存' });
      } else {
        deletable.push(BigInt(id));
      }
    }

    let deleted = 0;
    let finalSkipped = skipped;
    if (deletable.length) {
      const outcome = await withWriteTx(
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
            const result = await deleteProductsCore(tx, this.inventory, deletable);

            const skippedRows = [...skipped];
            for (const id of result.vanished) {
              skippedRows.push({
                id: Number(id),
                name: nameById.get(String(id)) ?? `#${id}`,
                reason: '不存在或已被删除',
              });
            }

            await this.opLog.log(
              {
                userId: BigInt(operator.sub),
                username: operator.username,
                module: LOG_MODULES.PRODUCT,
                action: LOG_ACTIONS.PRODUCT_BATCH_DELETE,
                targetDesc: `商品批量删除（${result.deleted} 个，跳过 ${skippedRows.length} 个）`,

                detail: {
                  attempted: dto.ids.length,
                  deleted: result.deleted,
                  candidates: result.rows.map((row) => productDeleteLine(row)),
                  skipped: skippedRows,
                },
                ip,
              },
              { tx },
            );
            return finishWrite(tx, { deleted: result.deleted, skipped: skippedRows });
        },
      );
      deleted = outcome.deleted;
      finalSkipped = outcome.skipped;
    } else {

      const outcome = await withWriteTx(
        this.prisma,
        { context: 'productBatchDelete' },
        async (tx) => {
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.PRODUCT_BATCH_DELETE,
              targetDesc: `商品批量删除（0 个，跳过 ${skipped.length} 个）`,
              detail: { attempted: dto.ids.length, deleted: 0, candidates: [], skipped },
              ip,
            },
            { tx },
          );
          return finishWrite(tx, { deleted: 0, skipped });
        },
      );
      deleted = outcome.deleted;
      finalSkipped = outcome.skipped;
    }
    return { deleted, skipped: finalSkipped };
  }
}
