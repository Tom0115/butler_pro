import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  SaleLastPriceQuery,
  SalesCancelDto,
  SalesCreateDto,
  SalesExecuteDto,
  SalesInvoiceUpdateDto,
  SalesItemSummaryQuery,
  SalesListQuery,
  SalesUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { nextOrderNo, isUniqueConflict } from '../../common/utils/order-no.js';
import { add, lineAmount, taxOf, dec, moneyText, qtyText, costText, invoiceReference, type DecInput } from '../../common/utils/money.js';
import { formatDate, formatDateTime, parseDate } from '../../common/utils/date.js';
import { assertNoDuplicateProductIds } from '../../common/utils/order-items.js';
import { assertProductsExist } from '../../common/utils/product-assert.js';
import { OperationLogService } from '../system/operation-log.service.js';
import { FundLedgerService } from '../fund/fund-ledger.service.js';
import { SaleOutboundService, type SaleOutboundLine } from './sale-outbound.service.js';
import { settlePayment } from './sale-payment.rules.js';
import { applyOrderDiscount } from './sale-discount.rules.js';
import { lastPriceRowsSql } from './sale-last-price.js';
import { hasPermission, type JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 销售模块（REQUIREMENTS 3.3 / 5.2 / 规则 D 组）：
 * - 即时开单（completed）：单事务 = 锁单出号 → 逐商品（id 序）
 *   锁商品行读均价快照 → changeStock 扣库存（sale_out，不足拦截 D2）→ 成本快照（A4）
 * - 预开单（pending）：不动库存不记账，执行出库时走同一出库管道（D1）
 * - 赊账/部分收款必须选客户（D3，结算规则见 sale-payment.rules）；应收差额由流水推导
 * - 编辑：pending 自由改；completed 自动冲正重出（reverse 回加库存 → 按新明细立即重出，
 *   新 cost 快照按重出时点，成本向前演进——与采购冲正同口径）
 * - 作废（管理员 sale.void）：completed 整单回滚库存（reverse）；pending 直接取消
 * - 现结收款经资金记账唯一入口 FundLedgerService 写流水并 FIFO 重算（3.5/E5）
 */

type Tx = Prisma.TransactionClient;

@Injectable()
export class SaleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly ledger: FundLedgerService,
    private readonly outboundSvc: SaleOutboundService,
  ) {}

  // ---------------- 查询 ----------------

  /** 列表/明细汇总共用的筛选项（hideCancelled 仅在未显式筛状态时生效；itemSummary 契约
   *  继承 ListQuery 仅去分页，开票筛选同样可用） */
  private listWhere(query: SalesListQuery | SalesItemSummaryQuery) {
    return {
      ...(query.status ? { status: query.status } : {}),
      ...(query.hideCancelled && !query.status ? { status: { not: 'cancelled' as const } } : {}),
      ...(query.keyword
        ? {
            OR: [
              { orderNo: { contains: query.keyword } },
              { customer: { name: { contains: query.keyword } } },
              { invoiceNo: { contains: query.keyword } }, // 按发票号追溯（D11）
            ],
          }
        : {}),
      ...(query.invoiceType ? { invoiceType: query.invoiceType } : {}),
      // 开票状态为推导口径（不落库），SQL 用字段组合表达：待开票 = 已选类型且未出票
      ...(query.invoiceStatus === 'none'
        ? { invoiceType: 'none' as const }
        : query.invoiceStatus === 'pending'
          ? { invoiceType: { not: 'none' as const }, invoiceNo: null }
          : query.invoiceStatus === 'invoiced'
            ? { invoiceNo: { not: null } }
            : {}),
    };
  }

  async list(query: SalesListQuery) {
    const where = this.listWhere(query);
    const [rows, total, agg] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where,
        include: { customer: { select: { name: true } }, creator: { select: { name: true } } },
        orderBy: [{ saleDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.salesOrder.count({ where }),
      // 表尾合计：当前筛选全量（非当前页）
      this.prisma.salesOrder.aggregate({ _sum: { totalAmount: true, paidAmount: true }, where }),
    ]);
    const receivable = dec(agg._sum.totalAmount ?? '0');
    const received = dec(agg._sum.paidAmount ?? '0');
    return {
      list: rows.map((r) => ({ ...this.headDto(r), items: undefined })),
      total,
      totals: [
        { label: '应收合计', value: moneyText(receivable) },
        { label: '实收合计', value: moneyText(received) },
        { label: '待收合计', value: moneyText(receivable.sub(received)) },
      ],
    };
  }

  /** 商品明细视图：当前筛选下按商品汇总数量/金额（自定义行无商品维度，不参与汇总） */
  async itemSummary(query: SalesItemSummaryQuery) {
    const grouped = await this.prisma.salesOrderItem.groupBy({
      by: ['productId'],
      _sum: { qty: true, amount: true },
      where: { salesOrder: this.listWhere(query), productId: { not: null } },
      orderBy: { _sum: { amount: 'desc' } },
    });
    const products = await this.prisma.product.findMany({
      where: {
        id: { in: grouped.map((g) => g.productId).filter((id): id is bigint => id !== null) },
      },
      select: { id: true, code: true, name: true, spec: true, unit: { select: { name: true } } },
    });
    const byId = new Map(products.map((p) => [Number(p.id), p]));
    const list = grouped
      .map((g) => {
        const p = g.productId != null ? byId.get(Number(g.productId)) : undefined;
        if (!p) return null;
        return {
          productId: Number(g.productId),
          code: p.code,
          name: p.name,
          spec: p.spec,
          unitName: p.unit.name,
          qty: qtyText(g._sum?.qty ?? '0'),
          amount: moneyText(g._sum?.amount ?? '0'),
        };
      })
      .filter((r) => r != null);
    return { list };
  }

  async detail(id: number, canSeeCost: boolean) {
    const row = await this.prisma.salesOrder.findUnique({
      where: { id: BigInt(id) },
      include: {
        customer: { select: { name: true } },
        creator: { select: { name: true } },
        items: {
          include: { product: { include: { unit: { select: { name: true } } } } },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    // 已退数量（D7：原单不改状态，"已退 X 件"由退换货单聚合；仅计有效单）
    const agg = await this.prisma.saleReturnItem.aggregate({
      where: {
        direction: 'in',
        returnOrder: { salesOrderId: BigInt(id), status: 'completed' },
      },
      _sum: { qty: true },
    });
    const dto = this.toDto(row, canSeeCost) as ReturnType<SaleService['toDto']> & {
      returnedQty: string;
      invoiceSummary: { netAmount: string; taxAmount: string; amountWithTax: string };
    };
    dto.returnedQty = qtyText(agg._sum.qty ?? '0');
    dto.invoiceSummary = this.invoiceSummaryOf(row.items, row.discountAmount);
    return dto;
  }

  /** 开票参考（2026-09-26 价税口径，纯展示派生不落库，前后端同源 money-core
   *  invoiceReference）：应收（totalAmount）即价税合计，参考回答"其中多少是税"——
   *  无优惠 = 行快照直取（Σ不含税 / Σ税额）；有优惠 = 税基按净额，优惠按行价税
   *  占比摊到行、行内倒挤，net + tax ≡ amountWithTax ≡ 应收 一分不差 */
  private invoiceSummaryOf(
    items: Array<{ amount: DecInput; taxAmount: DecInput; taxRate: { toNumber(): number } }>,
    discountAmount: DecInput,
  ): { netAmount: string; taxAmount: string; amountWithTax: string } {
    const ref = invoiceReference(
      items.map((i) => ({ amount: i.amount, taxAmount: i.taxAmount, taxRate: i.taxRate.toNumber() })),
      discountAmount,
    );
    return { netAmount: ref.net, taxAmount: ref.tax, amountWithTax: ref.gross };
  }

  /**
   * 最近成交价参考（开单单价格下拉，3.3）：客户×商品集 → 每品最近一行成交。
   * 口径与性能锚点见 sale-last-price.ts 头注释（仅 completed、明细行倒序、折后价）；
   * 格式化在服务端完成（铁律 11 / money 口径），前端纯展示。
   */
  async lastPrice(query: SaleLastPriceQuery) {
    const rows = await this.prisma.$queryRaw<
      Array<{
        product_id: bigint;
        unit_price: Prisma.Decimal;
        qty: Prisma.Decimal;
        sale_date: Date;
        order_no: string;
      }>
    >(lastPriceRowsSql(query.customerId, query.productIds));
    return {
      list: rows.map((r) => ({
        productId: Number(r.product_id),
        unitPrice: moneyText(r.unit_price.toString()),
        qty: qtyText(r.qty.toString()),
        saleDate: formatDate(r.sale_date),
        orderNo: r.order_no,
      })),
    };
  }

  // ---------------- 开单 ----------------

  async create(dto: SalesCreateDto, operator: JwtUserPayload, ip: string) {
    await assertProductsExist(
      this.prisma,
      dto.items.filter((i) => i.productId != null).map((i) => i.productId as number),
    );
    if (dto.customerId != null) await this.assertCustomerUsable(dto.customerId);
    const lines = await this.buildLines(dto.items);
    // 价税口径（2026-09-26）：应收 = Σ行(金额 + 税额) − 整单优惠（totalAmount 存含税净额，
    // 收款/FIFO/余额全下游自动含税）；优惠额存档；税额合计快照
    const { gross, taxTotal } = this.computeTotals(lines);
    const { discount, net } = applyOrderDiscount(gross, dto.discountAmount);
    const totalAmount = net;
    const { paidAmount, paymentStatus } = settlePayment({
      method: dto.paymentMethod,
      paidInput: dto.paidAmount,
      total: totalAmount,
      hasCustomer: dto.customerId != null,
    });

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const row = await this.prisma.$transaction(async (tx) => {
          const orderNo = await nextOrderNo(tx, 'sales_orders', 'XS');
          const created = await tx.salesOrder.create({
            data: {
              orderNo,
              customerId: dto.customerId != null ? BigInt(dto.customerId) : null,
              status: dto.targetStatus,
              totalAmount,
              taxTotal,
              discountAmount: discount,
              paidAmount: moneyText(paidAmount),
              paymentMethod: dto.paymentMethod,
              paymentStatus,
              saleDate: parseDate(dto.saleDate),
              completedAt: dto.targetStatus === 'completed' ? new Date() : null,
              remark: dto.remark,
              creatorId: BigInt(operator.sub),
              items: {
                create: lines.map((l) => ({
                  productId: l.productId != null ? BigInt(l.productId) : null,
                  productName: l.productName ?? null,
                  unitName: l.unitName ?? null,
                  listPrice: l.listPrice ?? null,
                  qty: qtyText(l.qty),
                  unitPrice: moneyText(l.unitPrice),
                  discountRate: l.discountRate.toFixed(2),
                  taxRate: l.taxRate.toFixed(2),
                  amount: l.amount,
                  taxAmount: l.taxAmount,
                  remark: l.remark,
                })),
              },
            },
          });
          if (dto.targetStatus === 'completed') {
            await this.outboundSvc.outbound(tx, Number(created.id), lines, Number(operator.sub));
            // 现结收款经资金记账唯一入口写入流水并 FIFO 重算（3.5/E5）
            if (dto.customerId != null && dec(paidAmount).gt(0)) {
              await this.ledger.recordSettlement(tx, {
                orderNo,
                customerId: dto.customerId,
                amount: paidAmount,
                method: dto.paymentMethod,
                bizDate: dto.saleDate,
                operatorId: Number(operator.sub),
              });
            }
          }
          return created;
        });
        await this.opLog.log({
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.SALE,
          action: LOG_ACTIONS.SALES_CREATE,
          targetId: row.id,
          targetDesc: `销售单 ${row.orderNo}`,
          detail: { totalAmount, discountAmount: discount, paidAmount, targetStatus: dto.targetStatus, lines: lines.length },
          ip,
        });
        return this.detail(Number(row.id), this.canSeeCost(operator));
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
  }

  // ---------------- 执行出库（待出库 → 已出库） ----------------

  async execute(dto: SalesExecuteDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, dto.id);
      if (order.status !== 'pending') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅待出库单可执行出库');
      }
      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      const lines: SaleOutboundLine[] = items.map((i) => ({
        productId: i.productId != null ? Number(i.productId) : null,
        qty: qtyText(i.qty),
        unitPrice: moneyText(i.unitPrice),
        discountRate: Number(i.discountRate),
        taxRate: Number(i.taxRate),
        amount: moneyText(i.amount),
        taxAmount: moneyText(i.taxAmount),
        remark: i.remark,
      }));
      await this.outboundSvc.outbound(tx, dto.id, lines, Number(operator.sub));
      await tx.salesOrder.update({
        where: { id: BigInt(dto.id) },
        data: { status: 'completed', completedAt: new Date() },
      });
      // 执行出库产生应收与现结收款（3.5/E5）
      if (order.customerId != null) {
        await this.ledger.recordSettlement(tx, {
          orderNo: order.orderNo,
          customerId: Number(order.customerId),
          amount: order.paidAmount,
          method: order.paymentMethod,
          bizDate: formatDate(order.saleDate),
          operatorId: Number(operator.sub),
        });
        await this.ledger.recalcCustomerOrders(tx, Number(order.customerId));
      }
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_EXECUTE,
      targetId: BigInt(dto.id),
      targetDesc: `销售单 ${dto.id} 执行出库`,
      ip,
    });
    return this.detail(dto.id, this.canSeeCost(operator));
  }

  // ---------------- 编辑（pending 自由改；completed 冲正重出） ----------------

  async update(dto: SalesUpdateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildLines(dto.items);
    // 价税口径（2026-09-26）：与 create 同口径，含税净额为应收（冲正重出后现结流水按新净额重建）
    const { gross, taxTotal } = this.computeTotals(lines);
    const { discount, net } = applyOrderDiscount(gross, dto.discountAmount);
    const totalAmount = net;
    const { paidAmount, paymentStatus } = settlePayment({
      method: dto.paymentMethod,
      paidInput: dto.paidAmount,
      total: totalAmount,
      hasCustomer: dto.customerId != null,
    });
    // 客户校验在事务前（retained = 沿用原单客户放行：编辑挂停用客户的历史单不被拦，与品牌同构）
    if (dto.customerId != null) {
      const before = await this.prisma.salesOrder.findUnique({
        where: { id: BigInt(dto.id) },
        select: { customerId: true },
      });
      const retained = before != null && before.customerId === BigInt(dto.customerId);
      await this.assertCustomerUsable(dto.customerId, retained);
    }

    let reversedCount = 0;
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status === 'cancelled') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的销售单不可编辑');
      }
      const fresh = await tx.salesOrder.findUniqueOrThrow({
        where: { id: BigInt(dto.id) },
        select: { updatedAt: true },
      });
      if (formatDateTime(fresh.updatedAt) !== dto.expectedUpdatedAt) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }

      // 已出库单：冲正重出（成本向前演进，reverse 回加库存后立即按新明细重出并取新成本快照）
      const wasCompleted = locked.status === 'completed';
      if (wasCompleted) {
        // 旧现结流水随冲正删除，按新实收重建
        await this.ledger.deleteSettlements(tx, locked.orderNo);
        const items = await tx.salesOrderItem.findMany({
          where: { salesOrderId: BigInt(dto.id) },
          orderBy: { productId: 'asc' },
        });
        for (const i of items) {
          // 自定义行（productId 空）非库存商品，冲正不出入库
          if (i.productId == null) continue;
          await this.inventory.changeStock(tx, {
            productId: Number(i.productId),
            changeQty: i.qty,
            bizType: INVENTORY_BIZ_TYPES.REVERSE,
            bizId: dto.id,
            operatorId: Number(operator.sub),
            remark: '单据修改冲正重出',
          });
        }
        reversedCount = items.length;
      }

      await tx.salesOrderItem.deleteMany({ where: { salesOrderId: BigInt(dto.id) } });
      await tx.salesOrder.update({
        where: { id: BigInt(dto.id) },
        data: {
          customerId: dto.customerId != null ? BigInt(dto.customerId) : null,
          totalAmount,
          taxTotal,
          discountAmount: discount,
          paidAmount: moneyText(paidAmount),
          paymentStatus,
          paymentMethod: dto.paymentMethod,
          saleDate: parseDate(dto.saleDate),
          remark: dto.remark,
          items: {
            create: lines.map((l) => ({
              productId: l.productId != null ? BigInt(l.productId) : null,
              productName: l.productName ?? null,
              unitName: l.unitName ?? null,
              listPrice: l.listPrice ?? null,
              qty: qtyText(l.qty),
              unitPrice: moneyText(l.unitPrice),
              discountRate: l.discountRate.toFixed(2),
              taxRate: l.taxRate.toFixed(2),
              amount: l.amount,
              taxAmount: l.taxAmount,
              remark: l.remark,
            })),
          },
        },
      });

      // 已出库单冲正重出：按新明细立即重新出库（写新成本快照，A4）
      if (wasCompleted) {
        await this.outboundSvc.outbound(tx, dto.id, lines, Number(operator.sub));
        if (dto.customerId != null && dec(paidAmount).gt(0)) {
          await this.ledger.recordSettlement(tx, {
            orderNo: locked.orderNo,
            customerId: dto.customerId,
            amount: paidAmount,
            method: dto.paymentMethod,
            bizDate: dto.saleDate,
            operatorId: Number(operator.sub),
          });
        }
      }
      if (dto.customerId != null) {
        await this.ledger.recalcCustomerOrders(tx, dto.customerId);
      }
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `销售单 ${dto.id}`,
      detail: { totalAmount, lines: lines.length, reversedLines: reversedCount },
      ip,
    });
    return this.detail(dto.id, this.canSeeCost(operator));
  }

  // ---------------- 作废（管理员） ----------------

  async cancel(dto: SalesCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status === 'cancelled') {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该销售单已作废');
      }
      if (locked.status === 'completed') {
        const items = await tx.salesOrderItem.findMany({
          where: { salesOrderId: BigInt(dto.id) },
          orderBy: { productId: 'asc' },
        });
        for (const i of items) {
          // 自定义行（productId 空）非库存商品，作废回滚不出入库
          if (i.productId == null) continue;
          await this.inventory.changeStock(tx, {
            productId: Number(i.productId),
            changeQty: i.qty,
            bizType: INVENTORY_BIZ_TYPES.REVERSE,
            bizId: dto.id,
            operatorId: Number(operator.sub),
            remark: '销售单作废回滚',
          });
        }
      }
      await tx.salesOrder.update({
        where: { id: BigInt(dto.id) },
        data: {
          status: 'cancelled',
          cancelReason: dto.cancelReason,
          cancelledBy: BigInt(operator.sub),
          cancelledAt: new Date(),
        },
      });
      // 作废冲掉该单现结收款并重算客户其余单据（应收回滚）
      await this.ledger.deleteSettlements(tx, locked.orderNo);
      if (locked.customerId != null) {
        await this.ledger.recalcCustomerOrders(tx, Number(locked.customerId));
      }
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `销售单 ${dto.id}`,
      detail: { cancelReason: dto.cancelReason },
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 开票补录 / 开票清单（D11，2026-09-26） ----------------

  /** 开票补录：轻量专径——只改发票三字段（联动校验契约层把关），不动单据其余内容、
   *  不冲正不重出（开票记录与金额链完全解耦）；乐观锁与编辑同款（B3） */
  async invoiceUpdate(dto: SalesInvoiceUpdateDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status === 'cancelled') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的销售单不可补录开票');
      }
      const fresh = await tx.salesOrder.findUniqueOrThrow({
        where: { id: BigInt(dto.id) },
        select: { updatedAt: true },
      });
      if (formatDateTime(fresh.updatedAt) !== dto.expectedUpdatedAt) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }
      await tx.salesOrder.update({
        where: { id: BigInt(dto.id) },
        data: {
          invoiceType: dto.invoiceType,
          invoiceNo: dto.invoiceNo,
          invoiceDate: dto.invoiceDate != null ? parseDate(dto.invoiceDate) : null,
        },
      });
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `销售单 ${dto.id} 开票补录`,
      detail: { invoiceType: dto.invoiceType, invoiceNo: dto.invoiceNo, invoiceDate: dto.invoiceDate },
      ip,
    });
    return this.detail(dto.id, this.canSeeCost(operator));
  }

  /** 开票清单（D11）：服务端组交接文本发会计——抬头四要素（客户档案）+ 明细行净额折算
   *  （整单优惠按行价税占比摊、行内倒挤，与 detail invoiceSummary 同源）+ 合计核对行。
   *  格式化在服务端完成（铁律 11 同哲学），前端只负责复制粘贴；税额 0 行税率显示 0% */
  async invoiceSheet(id: number) {
    const row = await this.prisma.salesOrder.findUnique({
      where: { id: BigInt(id) },
      include: {
        customer: { select: { name: true, taxNo: true, address: true, bankName: true, bankAccount: true } },
        items: { include: { product: { select: { name: true } } }, orderBy: { id: 'asc' } },
      },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    const ref = invoiceReference(
      row.items.map((i) => ({ amount: i.amount, taxAmount: i.taxAmount, taxRate: i.taxRate.toNumber() })),
      row.discountAmount,
    );
    const typeName =
      row.invoiceType === 'general' ? '普票' : row.invoiceType === 'special' ? '专票' : '专票/普票（票种未选）';
    const c = row.customer;
    const detailLines = row.items.map((i, idx) => {
      const name = i.productId != null ? (i.product?.name ?? '') : (i.productName ?? '');
      const l = ref.lines[idx]!;
      const qty = String(Number(i.qty.toString())); // canonical 两位 → 最简（20.00 → 20）
      return `${idx + 1}. ${name} ×${qty}  金额 ${l.net}  税率 ${i.taxRate.toNumber()}%  税额 ${l.tax}`;
    });
    const hasDiscount = dec(row.discountAmount).gt(0);
    const text = [
      `【开票清单】${row.orderNo} · ${formatDate(row.saleDate)} · ${typeName}`,
      `抬头：${c?.name ?? '散客'}`,
      `税号：${c?.taxNo ?? '—'}`,
      `地址：${c?.address ?? '—'}`,
      `开户行：${c?.bankName ?? '—'}  账号：${c?.bankAccount ?? '—'}`,
      '',
      '明细：',
      ...detailLines,
      '',
      `合计：不含税 ${ref.net} + 税额 ${ref.tax} = 价税合计 ${ref.gross}${hasDiscount ? '（整单优惠已按净额折算）' : ''}`,
    ].join('\n');
    return { text };
  }

  // ---------------- 私有 ----------------

  /** 客户引用校验（开单/编辑，2026-09-24）：不存在直接 409；停用仅拦"新引用/换绑"——
   *  retained = 沿用原单客户放行（编辑挂停用客户的历史单不被拦，历史引用不受影响，与品牌同构） */
  private async assertCustomerUsable(customerId: number, retained = false): Promise<void> {
    const c = await this.prisma.customer.findUnique({
      where: { id: BigInt(customerId) },
      select: { id: true, status: true },
    });
    if (!c) {
      throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除，请重新选择');
    }
    if (c.status === 'disabled' && !retained) {
      throw new BizException(ERR.PARTNER.CUSTOMER_DISABLED, '该客户已停用，请启用后再开单');
    }
  }

  private canSeeCost(operator: JwtUserPayload): boolean {
    return hasPermission(operator, 'product.cost');
  }

  /** 事务内行锁销售单 */
  private async lockOrder(
    tx: Tx,
    id: number,
  ): Promise<{ status: string; orderNo: string; customerId: bigint | null; paidAmount: string; paymentMethod: string; saleDate: Date }> {
    const rows = await tx.$queryRaw<
      Array<{ status: string; order_no: string; customer_id: bigint | null; paid_amount: string; payment_method: string; sale_date: Date }>
    >`
      SELECT status::text AS status, order_no, customer_id, paid_amount::text AS paid_amount, payment_method::text AS payment_method, sale_date
      FROM sales_orders WHERE id = ${BigInt(id)} FOR UPDATE
    `;
    if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    const r = rows[0];
    return {
      status: r.status,
      orderNo: r.order_no,
      customerId: r.customer_id,
      paidAmount: r.paid_amount,
      paymentMethod: r.payment_method,
      saleDate: r.sale_date,
    };
  }

  /** 折算行金额与税额（money.md：行金额唯一取整点；税额 = round2(金额 × 税率/100)，
   *  计算收口服务端算落库，前端只传税率）。qty/unitPrice 为契约 canonical 文本，出口
   *  SaleOutboundLine 金额字段均为 canonical 文本。自定义行（productId 空）：非库存
   *  商品——名称必填（服务端校验），不出库不扣库存不记成本，名称/单位快照落库 */  private async buildLines(
    items: Array<{
      productId: number | null;
      name: string | null;
      unit: string | null;
      qty: string;
      unitPrice: string;
      discountRate: number;
      taxRate: number;
      remark: string | null;
    }>,
  ): Promise<SaleOutboundLine[]> {
    const standard = items.filter((i) => i.productId != null);
    assertNoDuplicateProductIds(standard.map((i) => i.productId as number));
    const products = await this.prisma.product.findMany({
      where: { id: { in: standard.map((i) => BigInt(i.productId as number)) } },
      select: { id: true, name: true, salePrice: true },
    });
    const byId = new Map(products.map((p) => [Number(p.id), p]));
    return items.map((i) => {
      const amount = lineAmount(i.unitPrice, i.qty);
      const taxAmount = moneyText(taxOf(amount, i.taxRate));
      if (i.productId == null) {
        const name = (i.name ?? '').trim();
        if (name === '') throw new BizException(ERR.VALIDATION.FAILED, '自定义商品需填写名称');
        return {
          productId: null,
          productName: name,
          unitName: (i.unit ?? '').trim() || null,
          listPrice: null,
          qty: i.qty,
          unitPrice: i.unitPrice,
          discountRate: i.discountRate,
          taxRate: i.taxRate,
          amount: moneyText(amount),
          taxAmount,
          remark: i.remark,
        };
      }
      const p = byId.get(i.productId);
      if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${i.productId} 不存在`);
      return {
        productId: i.productId,
        productName: null,
        unitName: null,
        listPrice: moneyText(p.salePrice),
        qty: i.qty,
        unitPrice: i.unitPrice,
        discountRate: i.discountRate,
        taxRate: i.taxRate,
        amount: moneyText(amount),
        taxAmount,
        remark: i.remark,
      };
    });
  }

  /** 单头合计（价税口径，2026-09-26）：折前价税合计 = Σ行(金额 + 税额)（两位精确加法）；
   *  应收 = 折前价税合计 − 整单优惠；taxTotal = Σ行税额快照（表头冗余，可由明细重算校验） */
  private computeTotals(lines: SaleOutboundLine[]): { gross: string; taxTotal: string } {
    return {
      gross: moneyText(add(...lines.map((l) => add(l.amount, l.taxAmount)))),
      taxTotal: moneyText(add(...lines.map((l) => l.taxAmount))),
    };
  }

  /** 单头 DTO（列表与详情共用，操作位服务端算好供前端显隐） */
  private headDto(r: {
    id: bigint;
    orderNo: string;
    customerId: bigint | null;
    customer: { name: string } | null;
    status: string;
    totalAmount: DecInput;
    taxTotal: DecInput;
    discountAmount: DecInput;
    paidAmount: DecInput;
    paymentMethod: string;
    paymentStatus: string;
    invoiceType: string;
    invoiceNo: string | null;
    invoiceDate: Date | null;
    saleDate: Date;
    completedAt: Date | null;
    cancelReason: string | null;
    remark: string | null;
    creator: { name: string };
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: Number(r.id),
      orderNo: r.orderNo,
      customerId: r.customerId != null ? Number(r.customerId) : null,
      customerName: r.customer?.name ?? null,
      status: r.status,
      totalAmount: moneyText(r.totalAmount),
      taxTotal: moneyText(r.taxTotal),
      discountAmount: moneyText(r.discountAmount),
      paidAmount: moneyText(r.paidAmount),
      paymentMethod: r.paymentMethod,
      paymentStatus: r.paymentStatus,
      // 开票记录（D11）：状态推导不落库——未开票 / 待开票（已选类型未出票）/ 已开票
      invoiceType: r.invoiceType,
      invoiceNo: r.invoiceNo,
      invoiceDate: r.invoiceDate != null ? formatDate(r.invoiceDate) : null,
      invoiceStatus: r.invoiceType === 'none' ? 'none' : r.invoiceNo != null ? 'invoiced' : 'pending',
      saleDate: formatDate(r.saleDate),
      completedAt: r.completedAt ? formatDateTime(r.completedAt) : null,
      cancelReason: r.cancelReason,
      remark: r.remark,
      creatorName: r.creator.name,
      createdAt: formatDateTime(r.createdAt),
      updatedAt: formatDateTime(r.updatedAt),
      canEdit: r.status !== 'cancelled',
      canExecute: r.status === 'pending',
      canCancel: r.status !== 'cancelled',
    };
  }

  private toDto(
    row: Prisma.SalesOrderGetPayload<{
      include: {
        customer: { select: { name: true } };
        creator: { select: { name: true } };
        items: { include: { product: { include: { unit: { select: { name: true } } } } } };
      };
    }>,
    canSeeCost: boolean,
  ) {
    return {
      ...this.headDto(row),
      items: row.items.map((i) => ({
        id: Number(i.id),
        productId: i.productId != null ? Number(i.productId) : null,
        productName: i.productId != null ? (i.product?.name ?? '') : (i.productName ?? ''),
        productCode: i.product?.code ?? null,
        spec: i.product?.spec ?? null,
        unitName: i.productId != null ? (i.product?.unit?.name ?? null) : (i.unitName ?? null),
        qty: qtyText(i.qty),
        listPrice: i.listPrice != null ? moneyText(i.listPrice) : null,
        unitPrice: moneyText(i.unitPrice),
        discountRate: Number(i.discountRate),
        costPrice: canSeeCost && i.costPrice != null ? costText(i.costPrice) : null,
        amount: moneyText(i.amount),
        taxRate: Number(i.taxRate),
        taxAmount: moneyText(i.taxAmount),
        remark: i.remark,
      })),
    };
  }
}
