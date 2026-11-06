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
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { findReferencedProductIds } from './product-reference.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { finishWrite } from '../../../common/crud/complete.js';
import { productDeleteLine } from './product-audit.js';
import { deleteProductsCore } from './product-delete-core.js';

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
  ): Promise<ProductBatchCategoryResult> {
    const ids = dto.ids.map((n) => BigInt(n));
    const targetCategoryId = dto.categoryId != null ? BigInt(dto.categoryId) : null;
    // 写 + 审计同事务（2026-11-06 对齐品牌/单位）：日志写不进去就整笔回滚；
    // 返回 { updated, skipped } 逐行交代「没改成的是已经就在目标分类、还是行没了」（前端按原因提示）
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
            // 批量改分类也涨 version：别人开着的编辑表单保存时会撞 PRODUCT_VERSION_CONFLICT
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
    // 写 + 审计同事务（2026-11-06）；返回逐行 skipped 原因：本来就是这个状态 vs 行已不存在
    return withWriteTx(
      this.prisma,
      { context: 'productBatchStatus' },
      async (tx) => {
        // 只写真的会变状态的行（F4）：重复点「停用」不该让整页编辑弹窗集体撞假冲突
        const changed = await tx.product.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: dto.status } },
          // 版本令牌自增（与 batchCategory 同口径）：停用/启用也要让旧编辑表单失效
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
    // 预检（事务外）：只为给出「谁被拦、为什么」，不确定性由内核的锁读 + FK 兜底（B7）。
    // 三处口径与单删一致：流水数 → 明细引用 → 非零库存（顺序也要一致：同一件商品两个入口不能给出两种拒绝原因）；跳过原因带计数，用户不必自己数
    const [products, recorded, stocked, itemRefed] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      // groupBy 而不是 findMany({ distinct })（2026-11-04 实证，坑 172）：Prisma 的 distinct 是全量取回 +
      // 内存去重，200 个商品的历史流水随经营时间线性增长，一条删除预检能把几十万行搬进 Node 堆；
      // groupBy 是一条 GROUP BY，顺手拿到流水条数
      this.prisma.inventoryRecord.groupBy({
        by: ['productId'],
        where: { productId: { in: ids } },
        _count: { _all: true },
      }),
      // 非零库存即不可删（含负库存）：purgeZeroStock 只清 qty = 0 的行，按 qty > 0 预检会让负库存行在「预检后被调成负数」的窗口里被连行删除
      this.prisma.inventory.findMany({
        where: { productId: { in: ids }, qty: { not: 0 } },
        select: { productId: true },
      }),
      // 单据明细引用（尚无流水的单据）：预检跳过而非让 FK 整批回滚——用户拿到的是"谁被拦"而非"整批失败"。
      // 四类明细与单品删除共用 product-reference 的唯一口径（销售/进货/退货/盘点），避免两条删除入口各查一套表。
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

    // 真删了几行以 deleteMany 的 count 为准（同档案域批量删除口径）。内核在事务内先锁库存行、再
    // FOR NO KEY UPDATE 锁读商品行：对方先提交的行拿不到锁 → 落进 vanished；拿到锁的行在手里，
    // deleteMany 必定全中，于是 count === 锁到的行数（可证），deleted + skipped 恒等于入参
    //（api.md「商品删除语义」的承诺）。此前是普通读 + 后删，看得见对方未提交的活行，等锁后 count=0、
    // 差集为空，算出 {deleted:0, skipped:[]} —— 与「少掉一行」是同一个洞的两面（2026-11-04 审查 F2）。
    let deleted = 0;
    let finalSkipped = skipped;
    if (deletable.length) {
      const outcome = await withWriteTx(
        this.prisma,
        {
          // 预检与删除之间的并发新增引用（B7：引用性交给 DB）。并发写出的库存行也会撞
          // inventories FK，所以文案不写死「被单据引用」（2026-11-04 商品域审查 F5）
          fk: {
            code: ERR.PRODUCT.IN_USE,
            message:
              '部分商品在删除瞬间被新的库存或单据挂上，本次未删除任何商品，请刷新后重试；长期不用可改为停用',
          },
          context: 'productBatchDelete',
        },
        async (tx) => {
            const result = await deleteProductsCore(tx, this.inventory, deletable);
            // 「预检时还在、进事务时已没了」= 并发另一路先删掉了：必须进 skipped 并回报，
            // 否则响应里 deleted + skipped 小于入参数量，用户与前端都无法解释「少的那一个去哪了」
            const skippedRows = [...skipped];
            for (const id of result.vanished) {
              skippedRows.push({
                id: Number(id),
                name: nameById.get(String(id)) ?? `#${id}`,
                reason: '不存在或已被删除',
              });
            }
            // 审计与删除同事务（2026-11-04 审查 F2）：提交之后再写日志，中间崩溃 = 一批商品没了、审计也没有；
            // 日志走 tx 分支，写失败整笔回滚（用户看到失败而商品都在，可以重试）
            await this.opLog.log(
              {
                userId: BigInt(operator.sub),
                username: operator.username,
                module: LOG_MODULES.PRODUCT,
                action: LOG_ACTIONS.PRODUCT_BATCH_DELETE,
                targetDesc: `商品批量删除（${result.deleted} 个，跳过 ${skippedRows.length} 个）`,
                // attempted 是入参条数：deleted + skipped 必须能对上它，事后核对日志时不必再回推入参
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
      // 全被预检拦下：没有删除动作也要留一条日志，否则「批量删除点过、全被拒」在审计里查不到。
      // 同样包进事务（2026-11-06）：日志写不进去就不许报成功，0 写入的重试成本为零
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
