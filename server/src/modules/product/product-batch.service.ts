import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES, PRODUCT_STATUS_NAMES } from '@butler/api-contracts';
import type {
  ProductBatchCategoryDto,
  ProductBatchDeleteResult,
  ProductBatchIdsDto,
  ProductBatchStatusDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 商品批量操作用例（商品列表多选 → 移至分类 / 启用停用 / 删除）：
 * - 三个动作共用契约 ProductBatchIdsSchema 的 id 上限，均只写 products 表（不碰库存，规则 B1 无涉）
 * - 批量删除与单个删除同口径（规则 F2）：有出入库流水或仍有库存的商品跳过并回报原因，
 *   其余在一个事务里删除；被单据行引用（外键）的整批回滚，改为停用
 * - 每次批量操作写一条 operation_logs，detail 带完整 id 集合可追溯
 */
@Injectable()
export class ProductBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  /** 批量移至分类：categoryId = null 表示移至未分类 */
  async batchCategory(
    dto: ProductBatchCategoryDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<{ updated: number }> {
    if (dto.categoryId != null) {
      const category = await this.prisma.category.findUnique({
        where: { id: BigInt(dto.categoryId) },
        select: { id: true },
      });
      if (!category) {
        throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '目标分类不存在或已被删除');
      }
    }
    const ids = dto.ids.map((n) => BigInt(n));
    const result = await this.prisma.product.updateMany({
      where: { id: { in: ids } },
      data: { categoryId: dto.categoryId != null ? BigInt(dto.categoryId) : null },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_CATEGORY,
      targetDesc: `商品批量改分类（${result.count} 个）`,
      detail: { count: result.count, categoryId: dto.categoryId, ids: dto.ids },
      ip,
    });
    return { updated: result.count };
  }

  async batchStatus(
    dto: ProductBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<{ updated: number }> {
    const ids = dto.ids.map((n) => BigInt(n));
    const result = await this.prisma.product.updateMany({
      where: { id: { in: ids } },
      data: { status: dto.status },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_STATUS,
      targetDesc: `商品批量${PRODUCT_STATUS_NAMES[dto.status]}（${result.count} 个）`,
      detail: { count: result.count, status: dto.status, ids: dto.ids },
      ip,
    });
    return { updated: result.count };
  }

  async batchDelete(
    dto: ProductBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductBatchDeleteResult> {
    const ids = dto.ids.map((n) => BigInt(n));
    const [products, recorded, stocked] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      this.prisma.inventoryRecord.findMany({
        where: { productId: { in: ids } },
        distinct: ['productId'],
        select: { productId: true },
      }),
      this.prisma.inventory.findMany({
        where: { productId: { in: ids }, qty: { gt: 0 } },
        select: { productId: true },
      }),
    ]);
    const hasRecord = new Set(recorded.map((r) => r.productId.toString()));
    const hasStock = new Set(stocked.map((r) => r.productId.toString()));

    const deletable: bigint[] = [];
    const skipped: ProductBatchDeleteResult['skipped'] = [];
    for (const p of products) {
      const key = p.id.toString();
      if (hasRecord.has(key)) {
        skipped.push({ id: Number(p.id), name: p.name, reason: '已有出入库流水或单据记录' });
      } else if (hasStock.has(key)) {
        skipped.push({ id: Number(p.id), name: p.name, reason: '仍有库存' });
      } else {
        deletable.push(p.id);
      }
    }

    let deleted = 0;
    if (deletable.length) {
      deleted = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            await this.inventory.purgeZeroStock(tx, deletable);
            const r = await tx.product.deleteMany({ where: { id: { in: deletable } } });
            return r.count;
          }),
        {
          fk: {
            code: ERR.PRODUCT.IN_USE,
            message: '部分商品已被单据引用，本次未删除任何商品；可改为停用',
          },
        },
      );
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_DELETE,
      targetDesc: `商品批量删除（${deleted} 个，跳过 ${skipped.length} 个）`,
      detail: { deleted, deletedIds: deletable.map((id) => Number(id)), skipped },
      ip,
    });
    return { deleted, skipped };
  }
}
