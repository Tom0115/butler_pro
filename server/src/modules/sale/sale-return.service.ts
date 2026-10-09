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
import { add, lineAmount, taxOf, neg, dec, moneyText, qtyText } from '../../common/utils/money.js';
import { formatDateTime, formatDate, parseDate } from '../../common/utils/date.js';
import { OperationLogService } from '../system/operation-log.service.js';
import { hasPermission, type JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 销售退货（REQUIREMENTS 3.3 / 5.2 / D6/D7；2026-10-09 换货退役定稿）：
 * - 纯退货单：退回商品库存回增（sale_return 流水），退款金额记账（价税合计口径）；
 *   换货业务 = 退货单 + 重开销售单两步表达
 * - 单事务（D6）：建单 + 逐品回库存（商品 id 序防死锁）；原销售单不改状态（D7），
 *   "已退 X 件"由本表聚合
 * - 超退拦截：关联原单时按商品校验 可退余量 = 原售量 − 已退量（仅 completed 退货计入）；
 *   原单行 FOR UPDATE 锁串行化同单并发退货（B7：check-then-act 需要锁防线）
 * - 无单退货仅管理员（3.3）；作废（管理员）：全部退回行反向扣回（reverse）
 * - 恒现结（2026-10-04 精简）：退款在系统外完成，系统只记金额
 * - 字段对齐销售单（2026-10-09）：returnDate 业务日期可补录（列表日期窗按此过滤）、
 *   printed 凭证打印状态（打印动作回写）、明细商品身份快照（行创建时点定格，档案改名不回填）
 */

const returnInclude = {
  salesOrder: { select: { orderNo: true } },
  customer: { select: { name: true } },
  operator: { select: { name: true } },
  items: {
    include: {
      // 档案回退值（存量空快照行的展示兜底）：快照优先，档案兜底在 toDto 解析
      product: {
        select: {
          name: true,
          code: true,
          spec: true,
          brand: { select: { name: true } },
          unit: { select: { name: true } },
        },
      },
    },
    orderBy: { id: 'asc' as const },
  },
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
    // keyword 模糊（退货单号/客户名/原销售单号）+ salesOrderId 精确（超退追溯）+ 折叠区
    // 结构化筛选（客户精确/经办人/打印状态）——AND 组合；退货日期窗（YYYY-MM-DD 闭区间，
    // returnDate 是 @db.Date 纯日期列与销售 saleDate 同口径，无时分秒边界问题）
    const returnDateRange = {
      ...(query.dateFrom ? { gte: parseDate(query.dateFrom) } : {}),
      ...(query.dateTo ? { lte: parseDate(query.dateTo) } : {}),
    };
    const where = {
      ...(query.salesOrderId != null ? { salesOrderId: BigInt(query.salesOrderId) } : {}),
      ...(query.customerId != null ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.operatorId != null ? { operatorId: BigInt(query.operatorId) } : {}),
      ...(query.printed != null ? { printed: query.printed } : {}),
      ...(query.hideCancelled ? { status: { not: 'cancelled' as const } } : {}),
      ...(Object.keys(returnDateRange).length > 0 ? { returnDate: returnDateRange } : {}),
      ...(query.keyword
        ? {
            OR: [
              { returnNo: { contains: query.keyword } },
              { customer: { name: { contains: query.keyword } } },
              { salesOrder: { orderNo: { contains: query.keyword } } },
            ],
          }
        : {}),
    };
    const [rows, total, agg] = await Promise.all([
      this.prisma.saleReturnOrder.findMany({
        where,
        include: returnInclude,
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.saleReturnOrder.count({ where }),
      // 表尾合计（当前筛选全量，非当前页）：单数 / 退款金额
      this.prisma.saleReturnOrder.aggregate({ where, _sum: { returnAmount: true } }),
    ]);
    return {
      list: rows.map((r) => this.toDto(r)),
      total,
      totals: [
        { label: '单数', value: String(total) },
        { label: '退款金额', value: moneyText(agg._sum.returnAmount ?? '0') },
      ],
    };
  }

  async detail(id: number) {
    const row = await this.prisma.saleReturnOrder.findUnique({
      where: { id: BigInt(id) },
      include: returnInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
    return this.toDto(row);
  }

  /** 按商品聚合 dto 明细数量（同品多行合并校验），Decimal 比较防字符串形态坑 */
  private requestedQtyByProduct(dto: SaleReturnCreateDto): Map<number, ReturnType<typeof add>> {
    const m = new Map<number, ReturnType<typeof add>>();
    for (const i of dto.items) {
      m.set(i.productId, add(m.get(i.productId) ?? '0', i.qty));
    }
    return m;
  }

  async create(dto: SaleReturnCreateDto, operator: JwtUserPayload, ip: string) {
    await assertProductsExist(this.prisma, dto.items.map((i) => i.productId));
    // 无单退货仅管理员（3.3）：无原单即无超退防线，仅管理员可信
    if (dto.salesOrderId == null && !hasPermission(operator, 'sale.void')) {
      throw new BizException(ERR.AUTH.FORBIDDEN, '无原单退货仅管理员可操作');
    }
    // 明细快照数据源（错误文案 + 行身份快照共用；assertProductsExist 已保证齐全）——
    // 行创建时点的档案形态定格，与销售行快照同款行为（档案后续改名不回填）
    const products = await this.prisma.product.findMany({
      where: { id: { in: dto.items.map((i) => BigInt(i.productId)) } },
      select: {
        id: true,
        name: true,
        code: true,
        spec: true,
        brand: { select: { name: true } },
        unit: { select: { name: true } },
      },
    });
    const productOf = new Map(
      products.map((p) => [
        Number(p.id),
        {
          name: p.name,
          code: p.code,
          spec: p.spec,
          brandName: p.brand?.name ?? null,
          unitName: p.unit?.name ?? null,
        },
      ]),
    );
    const requested = this.requestedQtyByProduct(dto);
    // 退款金额（价税合计口径，2026-09-26）= Σ行(金额 + 税额)——客户付过税退回一并退；
    // 行金额唯一取整点 lineAmount（half-up），税额 = round2(金额 × 税率)
    const lineGross = (i: (typeof dto.items)[number]) => {
      const amount = moneyText(lineAmount(i.unitPrice, i.qty));
      return add(amount, moneyText(taxOf(amount, i.taxRate)));
    };
    const returnAmount = add(...dto.items.map(lineGross));

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { returnNo, createdId } = await this.prisma.$transaction(async (tx) => {
          if (dto.salesOrderId != null) {
            // 原单行锁：串行化同一原单的并发退货（超退校验的 check-then-act 防线，B7）
            const soRows = await tx.$queryRaw<Array<{ id: bigint; status: string }>>`
              SELECT id, status::text AS status FROM sales_orders WHERE id = ${BigInt(dto.salesOrderId!)} FOR UPDATE
            `;
            if (soRows.length === 0) {
              throw new BizException(ERR.ORDER.NOT_EDITABLE, '关联的原销售单不存在');
            }
            if (soRows[0].status === SALES_ORDER_STATUS.CANCELLED) {
              throw new BizException(ERR.ORDER.NOT_EDITABLE, '原销售单已作废，不可退货');
            }
            await this.assertReturnableQty(tx, dto.salesOrderId!, requested, productOf);
          }
          const returnNo = await nextOrderNo(tx, 'sale_return_orders', 'TH');
          const created = await tx.saleReturnOrder.create({
            data: {
              returnNo,
              salesOrderId: dto.salesOrderId != null ? BigInt(dto.salesOrderId) : null,
              customerId: dto.customerId != null ? BigInt(dto.customerId) : null,
              status: 'completed',
              returnAmount: moneyText(returnAmount),
              returnDate: parseDate(dto.returnDate),
              remark: dto.remark,
              operatorId: BigInt(operator.sub),
              items: {
                create: dto.items.map((i) => {
                  const amount = moneyText(lineAmount(i.unitPrice, i.qty));
                  const snap = productOf.get(i.productId)!;
                  return {
                    productId: i.productId,
                    productName: snap.name,
                    productCode: snap.code,
                    brandName: snap.brandName,
                    spec: snap.spec,
                    unitName: snap.unitName,
                    qty: qtyText(i.qty),
                    unitPrice: moneyText(i.unitPrice),
                    amount,
                    // 行级税率（原单带入的行继承原行、手选行默认 0）；税额服务端算
                    taxRate: i.taxRate.toFixed(2),
                    taxAmount: moneyText(taxOf(amount, i.taxRate)),
                  };
                }),
              },
            },
            select: { id: true },
          });

          // 退回回库存（sale_return 流水；商品 id 序防死锁）
          const ordered = [...requested.entries()].sort((a, b) => a[0] - b[0]);
          for (const [productId, qty] of ordered) {
            await this.inventory.changeStock(tx, {
              productId,
              changeQty: qty,
              bizType: INVENTORY_BIZ_TYPES.SALE_RETURN,
              bizId: Number(created.id),
              operatorId: Number(operator.sub),
            });
          }
          return { returnNo, createdId: created.id };
        });
        await this.opLog.log({
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.SALE,
          action: LOG_ACTIONS.SALES_RETURN_CREATE,
          targetId: createdId,
          targetDesc: `退货单 ${returnNo}`,
          detail: {
            returnAmount: moneyText(returnAmount),
            returnDate: dto.returnDate,
            salesOrderId: dto.salesOrderId,
          },
          ip,
        });
        return { returnNo, id: Number(createdId) };
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
  }

  /** 超退拦截：本次退回 + 已退 > 原售 即拒（已退仅计 completed 退货单——作废单的回滚
   *  已反向冲正，其数量不占余量）。原单上的自定义行（productId 空）无库存语义，
   *  天然不在 sold 集合里 = 不可退 */
  private async assertReturnableQty(
    tx: Prisma.TransactionClient,
    salesOrderId: number,
    requested: Map<number, ReturnType<typeof add>>,
    productOf: Map<number, { name: string }>,
  ) {
    const [soldRows, returnedRows] = await Promise.all([
      tx.salesOrderItem.groupBy({
        by: ['productId'],
        where: { salesOrderId: BigInt(salesOrderId), productId: { not: null } },
        _sum: { qty: true },
      }),
      tx.saleReturnItem.groupBy({
        by: ['productId'],
        where: { returnOrder: { salesOrderId: BigInt(salesOrderId), status: 'completed' } },
        _sum: { qty: true },
      }),
    ]);
    const sold = new Map(soldRows.map((r) => [Number(r.productId), dec(r._sum.qty ?? '0')]));
    const returned = new Map(returnedRows.map((r) => [Number(r.productId), dec(r._sum.qty ?? '0')]));
    for (const [productId, qty] of requested) {
      const soldQty = sold.get(productId) ?? dec('0');
      const returnedQty = returned.get(productId) ?? dec('0');
      const remainQty = soldQty.minus(returnedQty);
      if (qty.gt(remainQty)) {
        const name = productOf.get(productId)?.name ?? `商品 ${productId}`;
        throw new BizException(
          ERR.ORDER.RETURN_QTY_EXCEEDED,
          `${name} 超出可退余量：原售 ${qtyText(soldQty)}，已退 ${qtyText(returnedQty)}，本次最多可退 ${qtyText(remainQty)}`,
        );
      }
    }
  }

  /** 作废（管理员）：全部退回行反向扣回（reverse 流水），状态 cancelled */
  async cancel(dto: SaleReturnCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: bigint; status: string }>>`
        SELECT id, status::text AS status FROM sale_return_orders WHERE id = ${BigInt(dto.id)} FOR UPDATE
      `;
      if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
      if (rows[0].status !== 'completed') {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该退货单已作废');
      }
      const items = await tx.saleReturnItem.findMany({
        where: { returnOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      for (const item of items) {
        await this.inventory.changeStock(tx, {
          productId: Number(item.productId),
          changeQty: neg(item.qty),
          bizType: INVENTORY_BIZ_TYPES.REVERSE,
          bizId: dto.id,
          operatorId: Number(operator.sub),
          remark: '作废退货回滚',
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
      targetDesc: `退货单 ${dto.id}`,
      detail: { cancelReason: dto.cancelReason },
      ip,
    });
    return { success: true as const };
  }

  /** 退货经办人选项（筛选用，2026-10-09）：退货单经办人去重——数据来自单据本身，
   *  无需系统用户管理权限，且天然只列真正办过退货的人（与销售 creator-options 同模式） */
  async operatorOptions() {
    const rows = await this.prisma.saleReturnOrder.findMany({
      distinct: ['operatorId'],
      select: { operator: { select: { id: true, name: true } } },
      orderBy: { operatorId: 'asc' },
    });
    return { list: rows.map((r) => ({ id: Number(r.operator.id), name: r.operator.name })) };
  }

  /** 标记凭证已打印（2026-10-09，与销售 mark-printed 同口径）：开打印页即回写（浏览器
   *  打印无回执按意图口径）；幂等；作废单不可标记。单布尔位无并发危害（与销售同判），
   *  不引事务锁 */
  async markPrinted(id: number) {
    const row = await this.prisma.saleReturnOrder.findUnique({
      where: { id: BigInt(id) },
      include: returnInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
    if (row.status === 'cancelled') {
      throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的退货单不可标记打印');
    }
    if (!row.printed) {
      await this.prisma.saleReturnOrder.update({
        where: { id: BigInt(id) },
        data: { printed: true },
      });
    }
    return this.toDto({ ...row, printed: true });
  }

  private toDto(row: ReturnRow) {
    return {
      id: Number(row.id),
      returnNo: row.returnNo,
      salesOrderId: row.salesOrderId != null ? Number(row.salesOrderId) : null,
      salesOrderNo: row.salesOrder?.orderNo ?? null,
      customerId: row.customerId != null ? Number(row.customerId) : null,
      customerName: row.customer?.name ?? null,
      status: row.status,
      returnAmount: moneyText(row.returnAmount),
      returnDate: formatDate(row.returnDate),
      printed: row.printed,
      remark: row.remark,
      operatorName: row.operator.name,
      createdAt: formatDateTime(row.createdAt),
      canCancel: row.status === 'completed',
      items: row.items.map((i) => ({
        id: Number(i.id),
        productId: Number(i.productId),
        // 快照优先，存量空快照回退当前档案值（展示兜底，不回填数据）
        productName: i.productName ?? i.product.name,
        productCode: i.productCode ?? i.product.code,
        brand: i.brandName ?? i.product.brand?.name ?? null,
        spec: i.spec ?? i.product.spec,
        unitName: i.unitName ?? i.product.unit?.name ?? null,
        qty: qtyText(i.qty),
        unitPrice: moneyText(i.unitPrice),
        amount: moneyText(i.amount),
        taxRate: Number(i.taxRate),
        taxAmount: moneyText(i.taxAmount),
      })),
    };
  }
}
