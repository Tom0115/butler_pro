import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES, PRODUCT_STATUS_NAMES } from '@butler/api-contracts';
import type {
  ProductBatchCategoryDto,
  ProductBatchDeleteResult,
  ProductBatchIdsDto,
  ProductBatchStatusDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { applyStatementBudget } from '../../../common/db/statement-budget.js';
import { findReferencedProductIds } from './product-reference.js';

// 商品批量操作（移至分类/启停/删除）：共用 ProductBatchIdsSchema 的 id 上限，只写 products 表不碰库存；删除与单个同口径（D2：有流水/有库存/被单据明细引用则跳过并回报原因，其余一个事务删完，批间并发由 FK 兜成 409）；不存在的 id 回报「不存在或已被删除」；每次写一条 operation_logs（detail 带实际删除/跳过集合）；改价不走批量。
@Injectable()
export class ProductBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  // 批量移至分类：categoryId = null 表示移至未分类（分类无启停态，仅存在性校验）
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
    const targetCategoryId = dto.categoryId != null ? BigInt(dto.categoryId) : null;
    const result = await guardDb(
      () =>
        this.prisma.product.updateManyAndReturn({
          // 只写「真的会变」的行（2026-11-04 商品域审查 F4）：把已经是目标分类的行也 update 一遍，
          // 会让它们白涨 version，别人开着的编辑表单随后保存就撞一个假冲突（坑 141/164）。
          // 注意 Prisma 的 not 不含 NULL：目标是具体分类时要把「当前未分类」显式带上；
          // 目标就是未分类时用 NOT(null) 取「当前有分类」。
          where: {
            id: { in: ids },
            ...(targetCategoryId == null
              ? { NOT: { categoryId: null } }
              : { OR: [{ categoryId: null }, { categoryId: { not: targetCategoryId } }] }),
          },
          data: {
            categoryId: targetCategoryId,
            // 批量改分类也涨 version：别人开着的编辑表单保存时会撞 PRODUCT_VERSION_CONFLICT，而不是把分类改动静默写回旧值
            version: { increment: 1 },
          },
          select: { id: true },
        }),
      // 预检与写入之间目标分类被并发删除：FK RESTRICT 在此兜成 409（B7：引用性交给 DB）
      {
        fk: {
          code: ERR.PRODUCT.CATEGORY_NOT_FOUND,
          message: '目标分类不存在或已被删除，请刷新后重试',
        },
      },
    );
    const changedIds = result.map((r) => Number(r.id));
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_CATEGORY,
      targetDesc: `商品批量改分类（${changedIds.length} 个）`,
      detail: { count: changedIds.length, categoryId: dto.categoryId, ids: changedIds },
      ip,
    });
    return { updated: changedIds.length };
  }

  async batchStatus(
    dto: ProductBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<{ updated: number }> {
    const ids = dto.ids.map((n) => BigInt(n));
    // guardDb 豁免：status 为枚举（契约 zod 锁定）无唯一/FK 约束路径，updateMany 零匹配不抛 P2025
    // 只写真的会变状态的行（F4）：重复点「停用」不该让整页编辑弹窗集体撞假冲突
    const changed = await this.prisma.product.updateManyAndReturn({
      where: { id: { in: ids }, status: { not: dto.status } },
      // 版本令牌自增（2026-10-31，与 batchCategory 同口径）：停用/启用也要让旧编辑表单失效
      data: { status: dto.status, version: { increment: 1 } },
      select: { id: true },
    });
    const changedIds = changed.map((r) => Number(r.id));
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_STATUS,
      targetDesc: `商品批量${PRODUCT_STATUS_NAMES[dto.status]}（${changedIds.length} 个）`,
      detail: { count: changedIds.length, status: dto.status, ids: changedIds },
      ip,
    });
    return { updated: changedIds.length };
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
      this.prisma.inventoryRecord.findMany({
        where: { productId: { in: ids } },
        distinct: ['productId'],
        select: { productId: true },
      }),
      // 非零库存即不可删（含负库存）：purgeZeroStock 只清 qty <= 0，按 qty > 0 预检会让负库存行被静默连行删除
      this.prisma.inventory.findMany({
        where: { productId: { in: ids }, qty: { not: 0 } },
        select: { productId: true },
      }),
      // 单据明细引用（尚无流水的单据）：预检跳过而非让 FK 整批回滚——用户拿到的是"谁被拦"而非"整批失败"。
      // 四类明细与单品删除共用 product-reference 的唯一口径（销售/进货/退货/盘点），避免两条删除入口各查一套表。
      findReferencedProductIds(this.prisma, ids),
    ]);
    const hasRecord = new Set(recorded.map((r) => r.productId.toString()));
    const hasStock = new Set(stocked.map((r) => r.productId.toString()));
    const nameById = new Map(products.map((p) => [p.id.toString(), p.name]));

    const deletable: bigint[] = [];
    const skipped: ProductBatchDeleteResult['skipped'] = [];
    for (const id of dto.ids) {
      const key = String(id);
      const name = nameById.get(key);
      if (name === undefined) {
        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
      } else if (hasRecord.has(key)) {
        skipped.push({ id, name, reason: '已有出入库流水或单据记录' });
      } else if (hasStock.has(key)) {
        skipped.push({ id, name, reason: '仍有库存' });
      } else if (itemRefed.has(BigInt(id))) {
        skipped.push({ id, name, reason: '已被单据明细引用（销售/进货/退货/盘点）' });
      } else {
        deletable.push(BigInt(id));
      }
    }

    // 真删了几行以 deleteMany 的 count 为准（同档案域批量删除口径）：事务内 findMany 只是「删除前还活着」，并发下另一路先提交时本路删 0 行；candidates 是本次尝试删除的集合（并发时多于 count），名字必须进日志——商品行删掉后就再也查不到了
    let deleted = 0;
    let candidates: Array<{ id: number; name: string }> = [];
    if (deletable.length) {
      const outcome = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            await applyStatementBudget(tx);
            const alive = await tx.product.findMany({
              where: { id: { in: deletable } },
              select: { id: true },
            });
            const targets = alive.map((p) => p.id);
            if (!targets.length) return { count: 0, ids: [] as bigint[] };
            await this.inventory.purgeZeroStock(tx, targets);
            const result = await tx.product.deleteMany({ where: { id: { in: targets } } });
            return { count: result.count, ids: targets };
          }),
        {
          // 预检与删除之间的并发新增引用（B7：引用性交给 DB）。并发写出的库存行也会撞
          // inventories FK，所以文案不写死「被单据引用」（2026-11-04 商品域审查 F5）
          fk: {
            code: ERR.PRODUCT.IN_USE,
            message: '部分商品在删除瞬间被新的库存或单据挂上，本次未删除任何商品，请刷新后重试；长期不用可改为停用',
          },
        },
      );
      deleted = outcome.count;
      candidates = outcome.ids.map((id) => ({
        id: Number(id),
        name: nameById.get(String(id)) ?? `#${id}`,
      }));
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_DELETE,
      targetDesc: `商品批量删除（${deleted} 个，跳过 ${skipped.length} 个）`,
      detail: { deleted, candidates, skipped },
      ip,
    });
    return { deleted, skipped };
  }
}