import { Injectable } from '@nestjs/common';
import type Decimal from 'decimal.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  PRODUCT_STATUS,
} from '@butler/api-contracts';
import type {
  InventoryBizType,
  StocktakeCancelDto,
  StocktakeConfirmDto,
  StocktakeCreateDto,
  StocktakeSaveActualDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { loadCategorySubtreeIds } from '../../../common/utils/category-subtree.js';
import { nextOrderNo } from '../../../common/utils/order-no.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { instantDayWindow } from '../../../common/utils/date-window.js';
import { PRODUCT_DELETED_ON_WRITE } from '../../../common/utils/product-assert.js';
import { sub, qtyText } from '../../../common/utils/money.js';
import {
  applyStatementBudget,
  businessTxOptions,
} from '../../../common/db/statement-budget.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import type { StocktakeListQuery } from '@butler/api-contracts';



@Injectable()
export class StocktakeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: StocktakeListQuery) {

    const createdWindow = instantDayWindow(query.dateFrom, query.dateTo);
    const where = {
      ...(query.hideCancelled ? { status: { not: 'cancelled' as const } } : {}),
      ...(createdWindow ? { createdAt: createdWindow } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.stocktaking.findMany({
        where,
        include: { operator: { select: { name: true } }, _count: { select: { items: true } } },
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.stocktaking.count({ where }),
    ]);
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        stocktakeNo: r.stocktakeNo,
        status: r.status,
        remark: r.remark,
        operatorName: r.operator.name,
        createdAt: formatDateTime(r.createdAt),
        itemCount: r._count.items,
        canSave: r.status === 'draft',
        canConfirm: r.status === 'draft',
        canCancel: r.status === 'draft',
      })),
      total,
    };
  }

  async detail(id: number) {
    const row = await this.prisma.stocktaking.findUnique({
      where: { id: BigInt(id) },
      include: {
        operator: { select: { name: true } },
        confirmer: { select: { name: true } },
        items: {
          include: { product: { include: { unit: { select: { name: true } } } } },
          orderBy: [{ productId: 'asc' }],
        },
      },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '盘点单不存在');
    return {
      id: Number(row.id),
      stocktakeNo: row.stocktakeNo,
      status: row.status,
      remark: row.remark,
      operatorName: row.operator.name,
      confirmedByName: row.confirmer?.name ?? null,
      confirmedAt: row.confirmedAt ? formatDateTime(row.confirmedAt) : null,
      createdAt: formatDateTime(row.createdAt),
      canSave: row.status === 'draft',
      canConfirm: row.status === 'draft',
      canCancel: row.status === 'draft',
      items: row.items.map((i) => ({
        id: Number(i.id),
        productId: Number(i.productId),
        productName: i.product.name,
        productCode: i.product.code,
        spec: i.product.spec ?? null,
        unitName: i.product.unit?.name ?? null,
        bookQty: qtyText(i.bookQty),
        actualQty: i.actualQty != null ? qtyText(i.actualQty) : null,
        diffQty: i.diffQty != null ? qtyText(i.diffQty) : null,
      })),
    };
  }


  async create(dto: StocktakeCreateDto, operator: JwtUserPayload, ip: string) {
    if (dto.scope === 'category' && dto.categoryId == null) {
      throw new BizException(ERR.VALIDATION.FAILED, '请选择盘点分类');
    }

    const draft = await this.prisma.stocktaking.findFirst({
      where: { status: 'draft' },
      select: { stocktakeNo: true },
    });
    if (draft) {
      throw new BizException(
        ERR.ORDER.DRAFT_EXISTS,
        `已有录入中的盘点单 ${draft.stocktakeNo}，请先确认或作废后再新建`,
      );
    }
    let categoryIds: bigint[] | undefined;
    if (dto.scope === 'category' && dto.categoryId != null) {

      categoryIds = await loadCategorySubtreeIds(this.prisma, BigInt(dto.categoryId));
    }


    const stocktakeNo = await nextOrderNo(this.prisma, 'stocktakings');


    const stocktakeId = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
          const products = await tx.product.findMany({
            where: {
              status: PRODUCT_STATUS.ENABLED,
              ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
            },
            include: { inventory: { select: { qty: true } } },
            orderBy: { id: 'asc' },
          });
          const created = await tx.stocktaking.create({
            data: {
              stocktakeNo,
              status: 'draft',
              remark: dto.remark,
              operatorId: BigInt(operator.sub),
              items: {
                create: products.map((p) => ({
                  productId: p.id,
                  bookQty: qtyText(p.inventory?.qty ?? '0'),
                })),
              },
            },
            select: { id: true },
          });
          return created.id;
        }, businessTxOptions()),
      {
        unique: {
          code: ERR.ORDER.DRAFT_EXISTS,
          message: '已有录入中的盘点单（并发创建被拦截），请刷新后确认或作废后再新建',
        },

        fk: PRODUCT_DELETED_ON_WRITE,
        context: 'stocktakeCreate',
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.INVENTORY,
      action: LOG_ACTIONS.STOCKTAKE_CREATE,
      targetId: stocktakeId,
      targetDesc: `盘点单 ${stocktakeNo}`,
      detail: { scope: dto.scope, categoryId: dto.categoryId ?? null },
      ip,
    });
    return { id: Number(stocktakeId), stocktakeNo };
  }


  async saveActual(dto: StocktakeSaveActualDto, operator: JwtUserPayload, ip: string) {

    await this.prisma.$transaction(
      async (tx) => {
        await applyStatementBudget(tx);
        const st = await tx.stocktaking.findUnique({
          where: { id: BigInt(dto.id) },
          select: { status: true },
        });
        if (!st || st.status !== 'draft') {
          throw new BizException(ERR.ORDER.NOT_EDITABLE, '盘点单不在录入中状态');
        }


        const itemIds = dto.items.map((item) => BigInt(item.itemId));
        const owned = await tx.$queryRaw<Array<{ id: bigint }>>`
          SELECT id FROM stocktaking_items
          WHERE stocktake_id = ${BigInt(dto.id)} AND id IN (${Prisma.join(itemIds.map((id) => Prisma.sql`${id}::bigint`))})
        `;
        if (owned.length !== itemIds.length) {
          const ownedSet = new Set(owned.map((r) => String(r.id)));
          const outsider = dto.items.find((item) => !ownedSet.has(String(item.itemId)));
          throw new BizException(
            ERR.VALIDATION.FAILED,
            `盘点明细 ${outsider?.itemId ?? '(未知)'} 不属于当前盘点单`,
            [{ field: 'items', message: '明细不属于当前盘点单' }],
          );
        }

        const values = Prisma.join(
          dto.items.map(
            (item) => Prisma.sql`(${BigInt(item.itemId)}::bigint, ${qtyText(item.actualQty)}::numeric)`,
          ),
        );
        await tx.$executeRaw`
          UPDATE stocktaking_items AS s SET actual_qty = v.actual_qty
          FROM (VALUES ${values}) AS v(id, actual_qty)
          WHERE s.id = v.id AND s.stocktake_id = ${BigInt(dto.id)}
        `;
      },

      { timeout: 30_000, maxWait: 5_000 },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.INVENTORY,
      action: LOG_ACTIONS.STOCKTAKE_SAVE,
      targetId: BigInt(dto.id),
      targetDesc: `盘点单 ${dto.id} 录入实盘 ${dto.items.length} 行`,
      ip,
    });
    return { success: true as const };
  }


  async confirm(dto: StocktakeConfirmDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(
      async (tx) => {
        await applyStatementBudget(tx);
        const locked = await tx.$queryRaw<Array<{ id: bigint; status: string; order_no: string }>>`
          SELECT id, status::text AS status, stocktake_no AS "orderNo"
          FROM stocktakings WHERE id = ${BigInt(dto.id)} FOR UPDATE
        `;
        if (locked.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '盘点单不存在');
        if (locked[0].status !== 'draft') {
          throw new BizException(ERR.ORDER.NOT_EDITABLE, '盘点单已确认或已作废');
        }
        const items = await tx.stocktakingItem.findMany({
          where: { stocktakeId: BigInt(dto.id) },
          orderBy: { productId: 'asc' },
        });


        const taken = items.filter((item) => item.actualQty != null);
        const lockedQty = await this.inventory.lockStockRows(
          tx,
          taken.map((item) => Number(item.productId)),
        );


        const changes: Array<{
          productId: number;
          changeQty: Decimal;
          bizType: InventoryBizType;
          bizId: number;
          operatorId: number;
          remark: string;
        }> = [];
        const itemUpdates: Array<{ id: bigint; bookQty: string; diffQty: string }> = [];
        for (const item of taken) {
          const bookNow = lockedQty.get(String(item.productId)) ?? '0';
          const diff = sub(item.actualQty!, bookNow);
          if (!diff.isZero()) {
            changes.push({
              productId: Number(item.productId),
              changeQty: diff,
              bizType: INVENTORY_BIZ_TYPES.STOCKTAKE,

              bizId: Number(dto.id),
              operatorId: Number(operator.sub),
              remark: '盘点调整',
            });
          }
          itemUpdates.push({ id: item.id, bookQty: qtyText(bookNow), diffQty: qtyText(diff) });
        }

        await this.inventory.changeStockBatch(tx, changes);

        if (itemUpdates.length > 0) {
          const values = Prisma.join(
            itemUpdates.map(
              (u) =>
                Prisma.sql`(${u.id}::bigint, ${u.bookQty}::numeric, ${u.diffQty}::numeric)`,
            ),
          );
          await tx.$executeRaw`
            UPDATE stocktaking_items AS s SET book_qty = v.book_qty, diff_qty = v.diff_qty
            FROM (VALUES ${values}) AS v(id, book_qty, diff_qty)
            WHERE s.id = v.id
          `;
        }

        await tx.stocktaking.update({
          where: { id: BigInt(dto.id) },
          data: {
            status: 'confirmed',
            confirmedBy: BigInt(operator.sub),
            confirmedAt: new Date(),
          },
        });
      },

      { timeout: 30_000, maxWait: 5_000 },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.INVENTORY,
      action: LOG_ACTIONS.STOCKTAKE_CONFIRM,
      targetId: BigInt(dto.id),
      targetDesc: `盘点单 ${dto.id} 确认`,
      ip,
    });
    return { success: true as const };
  }


  async cancel(dto: StocktakeCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      const st = await tx.stocktaking.findUnique({ where: { id: BigInt(dto.id) }, select: { status: true } });
      if (!st) throw new BizException(ERR.ORDER.NOT_EDITABLE, '盘点单不存在');
      if (st.status !== 'draft') throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '仅录入中的盘点单可作废');
      await tx.stocktaking.update({ where: { id: BigInt(dto.id) }, data: { status: 'cancelled' } });
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.INVENTORY,
      action: LOG_ACTIONS.STOCKTAKE_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `盘点单 ${dto.id} 作废`,
      ip,
    });
    return { success: true as const };
  }
}



