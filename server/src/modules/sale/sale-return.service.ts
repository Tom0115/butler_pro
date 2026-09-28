import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  SALES_ORDER_STATUS,
} from '@butler/api-contracts';
import type {
  SaleReturnCancelDto,
  SaleReturnCreateDto,
  SaleReturnListQuery,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { assertProductsExist } from '../../common/utils/product-assert.js';
import { nextOrderNo, isUniqueConflict } from '../../common/utils/order-no.js';
import { add, sub, lineAmount, taxOf, neg, moneyText, qtyText, costText } from '../../common/utils/money.js';
import { formatDateTime } from '../../common/utils/date.js';
import { OperationLogService } from '../system/operation-log.service.js';
import { hasPermission, type JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 销售退换货（REQUIREMENTS 3.3 / 5.2 / D6/D7）：
 * - 单事务（D6）：退回回库存（sale_return，成本按当时均价扣回）→ 换出扣库存
 *   （exchange，不足拦截，成本快照 A4）→ 差价结算（refund_method 一字两用）
 * - 原销售单不改状态（D7）；"已退 X 件"由本表聚合
 * - 无单退换货仅管理员（3.3）；作废（管理员）：退回扣回 / 换出回加（reverse）
 */

const returnInclude = {
  salesOrder: { select: { orderNo: true } },
  customer: { select: { name: true } },
  operator: { select: { name: true } },
  items: { include: { product: { select: { name: true } } }, orderBy: { id: 'asc' as const } },
} satisfies Prisma.SaleReturnOrderInclude;

type ReturnRow = Prisma.SaleReturnOrderGetPayload<{ include: typeof returnInclude }>;

@Injectable()
export class SaleReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: SaleReturnListQuery) {
    // salesOrderId 精确过滤（销售单详情"关联退货单"）；keyword 模糊（退货单号/客户名）——两类条件 AND
    const where = {
      ...(query.salesOrderId != null ? { salesOrderId: BigInt(query.salesOrderId) } : {}),
      ...(query.keyword
        ? {
            OR: [
              { returnNo: { contains: query.keyword } },
              { customer: { name: { contains: query.keyword } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.saleReturnOrder.findMany({
        where,
        include: returnInclude,
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.saleReturnOrder.count({ where }),
    ]);
    return { list: rows.map((r) => this.toDto(r)), total };
  }

  async detail(id: number) {
    const row = await this.prisma.saleReturnOrder.findUnique({
      where: { id: BigInt(id) },
      include: returnInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退换货单不存在或已被删除');
    return this.toDto(row);
  }

  async create(dto: SaleReturnCreateDto, operator: JwtUserPayload, ip: string) {
    await assertProductsExist(this.prisma, dto.items.map((i) => i.productId));
    // 无单退换货仅管理员（3.3）
    if (dto.salesOrderId == null && !hasPermission(operator, 'sale.void')) {
      throw new BizException(ERR.AUTH.FORBIDDEN, '无原单退换货仅管理员可操作');
    }
    if (dto.salesOrderId != null) {
      const so = await this.prisma.salesOrder.findUnique({
        where: { id: BigInt(dto.salesOrderId) },
        select: { id: true, status: true },
      });
      if (!so) throw new BizException(ERR.ORDER.NOT_EDITABLE, '关联的原销售单不存在');
      if (so.status === SALES_ORDER_STATUS.CANCELLED) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '原销售单已作废，不可退换');
      }
    }
    // refund_method = credit（冲减应收）必须能定位客户
    if (dto.refundMethod === 'credit' && dto.customerId == null) {
      throw new BizException(ERR.VALIDATION.FAILED, '冲减应收必须选择客户');
    }
    const inLines = dto.items.filter((i) => i.direction === 'in');
    const outLines = dto.items.filter((i) => i.direction === 'out');
    // 行金额唯一取整点 lineAmount（half-up），杜绝 Math.round 浮点口径；税额 = round2(金额 × 税率)
    // 价税口径（2026-09-26）：退回/换出/差价均为价税合计口径 = Σ行(金额 + 税额)——
    // 与应收同口径（客户付过税，退回一并退；换出换入价税同基，差价即补退现款基准）
    const grossOf = (i: (typeof dto.items)[number]) => {
      const amount = moneyText(lineAmount(i.unitPrice, i.qty));
      return moneyText(add(amount, moneyText(taxOf(amount, i.taxRate))));
    };
    const returnAmount = add(...inLines.map(grossOf));
    const exchangeAmount = add(...outLines.map(grossOf));
    const diffAmount = sub(exchangeAmount, returnAmount);
    const type = outLines.length > 0 ? 'exchange' : 'return';

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { returnNo, createdId } = await this.prisma.$transaction(async (tx) => {
          const returnNo = await nextOrderNo(tx, 'sale_return_orders', 'TH');
          const created = await tx.saleReturnOrder.create({
            data: {
              returnNo,
              type,
              salesOrderId: dto.salesOrderId != null ? BigInt(dto.salesOrderId) : null,
              customerId: dto.customerId != null ? BigInt(dto.customerId) : null,
              status: 'completed',
              returnAmount: moneyText(returnAmount),
              exchangeAmount: moneyText(exchangeAmount),
              diffAmount: moneyText(diffAmount),
              refundMethod: dto.refundMethod,
              remark: dto.remark,
              operatorId: BigInt(operator.sub),
              items: {
                create: dto.items.map((i) => {
                  const amount = moneyText(lineAmount(i.unitPrice, i.qty));
                  return {
                    direction: i.direction,
                    productId: i.productId,
                    qty: qtyText(i.qty),
                    unitPrice: moneyText(i.unitPrice),
                    amount,
                    // 行级税率（退回行由前端从原单行继承带出、换出行默认 0）；税额服务端算
                    taxRate: i.taxRate.toFixed(2),
                    taxAmount: moneyText(taxOf(amount, i.taxRate)),
                  };
                }),
              },
            },
            select: { id: true },
          });

          // 退回回库存 → 换出扣库存（商品 id 序防死锁；成本快照按当时均价，A4）
          const all = dto.items
            .map((i, idx) => ({
              direction: i.direction,
              productId: i.productId,
              qty: i.qty,
              idx,
            }))
            .sort((a, b) => a.productId - b.productId);
          for (const l of all) {
            const pRows = await tx.$queryRaw<Array<{ avg_cost: string | null }>>`
              SELECT p.avg_cost::text AS avg_cost FROM products p WHERE p.id = ${BigInt(l.productId)} FOR UPDATE
            `;
            const avgCost = pRows[0]?.avg_cost ?? null; // decimal 文本直写，避免 number 往返
            await this.inventory.changeStock(tx, {
              productId: l.productId,
              changeQty: l.direction === 'in' ? l.qty : neg(l.qty),
              bizType: l.direction === 'in' ? INVENTORY_BIZ_TYPES.SALE_RETURN : INVENTORY_BIZ_TYPES.EXCHANGE,
              bizId: Number(created.id),
              operatorId: Number(operator.sub),
            });
            // 找到该行并写成本快照
            const itemRows = await tx.saleReturnItem.findMany({
              where: { returnOrderId: BigInt(created.id), productId: BigInt(l.productId), direction: l.direction },
              select: { id: true },
            });
            for (const ir of itemRows) {
              await tx.saleReturnItem.update({
                where: { id: ir.id },
                data: { costPrice: avgCost },
              });
            }
          }
          return { returnNo, createdId: created.id };
        });
        await this.opLog.log({
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.SALE,
          action: LOG_ACTIONS.SALES_RETURN_CREATE,
          targetId: createdId,
          targetDesc: `退换货单 ${returnNo}`,
          detail: {
            type,
            returnAmount: moneyText(returnAmount),
            exchangeAmount: moneyText(exchangeAmount),
            diffAmount: moneyText(diffAmount),
            refundMethod: dto.refundMethod,
            salesOrderId: dto.salesOrderId,
          },
          ip,
        });
        return { returnNo };
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
  }

  /** 作废（管理员）：退回行扣回、换出行回加（reverse 流水），状态 cancelled */
  async cancel(dto: SaleReturnCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: bigint; status: string }>>`
        SELECT id, status::text AS status FROM sale_return_orders WHERE id = ${BigInt(dto.id)} FOR UPDATE
      `;
      if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退换货单不存在或已被删除');
      if (rows[0].status !== 'completed') {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该退换货单已作废');
      }
      const items = await tx.saleReturnItem.findMany({
        where: { returnOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      for (const item of items) {
        await this.inventory.changeStock(tx, {
          productId: Number(item.productId),
          changeQty: item.direction === 'in' ? neg(item.qty) : item.qty,
          bizType: INVENTORY_BIZ_TYPES.REVERSE,
          bizId: dto.id,
          operatorId: Number(operator.sub),
          remark: '作废退换货回滚',
        });
      }
      await tx.saleReturnOrder.update({
        where: { id: BigInt(dto.id) },
        data: {
          status: 'cancelled',
          cancelReason: dto.cancelReason,
          cancelledBy: BigInt(operator.sub),
          cancelledAt: new Date(),
        },
      });
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_RETURN_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `退换货单 ${dto.id}`,
      detail: { cancelReason: dto.cancelReason },
      ip,
    });
    return { success: true as const };
  }

  private toDto(row: ReturnRow) {
    return {
      id: Number(row.id),
      returnNo: row.returnNo,
      type: row.type,
      salesOrderId: row.salesOrderId != null ? Number(row.salesOrderId) : null,
      salesOrderNo: row.salesOrder?.orderNo ?? null,
      customerId: row.customerId != null ? Number(row.customerId) : null,
      customerName: row.customer?.name ?? null,
      status: row.status,
      returnAmount: moneyText(row.returnAmount),
      exchangeAmount: moneyText(row.exchangeAmount),
      diffAmount: moneyText(row.diffAmount),
      refundMethod: row.refundMethod,
      remark: row.remark,
      operatorName: row.operator.name,
      createdAt: formatDateTime(row.createdAt),
      canCancel: row.status === 'completed',
      items: row.items.map((i) => ({
        id: Number(i.id),
        direction: i.direction as 'in' | 'out',
        productId: Number(i.productId),
        productName: i.product.name,
        qty: qtyText(i.qty),
        unitPrice: moneyText(i.unitPrice),
        costPrice: i.costPrice != null ? costText(i.costPrice) : null,
        amount: moneyText(i.amount),
        taxRate: Number(i.taxRate),
        taxAmount: moneyText(i.taxAmount),
      })),
    };
  }
}
