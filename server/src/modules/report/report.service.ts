import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import type { RangeQuery } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { round2 } from '../../common/utils/money.js';
import { formatDateTime } from '../../common/utils/date.js';

/**
 * 报表模块（REQUIREMENTS 3.6 / 3.7，A1/A2/A4/A5）：
 * - 全部数字由单据与流水实时推导（余额零存储口径一致）
 * - 库存金额按商品当前移动加权均价估值（A2：库存金额 = 库存数量 × 当前均价）
 * - 销售成本 = Σ(qty × cost_price 快照)（A4）；毛利 = 销售额 − 成本（A5），
 *   含成本的数字仅对具备 report.profit 权限的角色输出（铁律 12）
 */
@Injectable()
export class ReportService {
  constructor(private readonly prisma: PrismaService) {}

  /** 时间段起止（end 含当天：created_at < end + 1day） */
  private bounds(range: RangeQuery) {
    const start = new Date(`${range.startDate}T00:00:00`);
    const endExcl = new Date(`${range.endDate}T00:00:00`);
    endExcl.setDate(endExcl.getDate() + 1);
    return { start, endExcl };
  }

  /** 进销存汇总（时间段 × 商品）：流水分列聚合，金额按当前均价估值 */
  async inventorySummary(range: RangeQuery, categoryId: number | undefined) {
    const { start, endExcl } = this.bounds(range);
    let categoryIds: bigint[] | undefined;
    if (categoryId != null) {
      const children = await this.prisma.category.findMany({
        where: { parentId: BigInt(categoryId) },
        select: { id: true },
      });
      categoryIds = [BigInt(categoryId), ...children.map((c) => c.id)];
    }

    const rows = await this.prisma.$queryRaw<Array<{
      id: bigint;
      code: string;
      name: string;
      unit_name: string | null;
      avg_cost: string | null;
      opening_before: string;
      init_in_range: string;
      purchase_in: string;
      sale_out: string;
      sale_return: string;
      purchase_return: string;
      stocktake: string;
      adjust: string;
      reverse: string;
    }>>`
      SELECT p.id, p.code, p.name, u.name AS unit_name,
        p.avg_cost::text AS avg_cost,
        COALESCE(SUM(CASE WHEN r.created_at < ${start} THEN r.change_qty ELSE 0 END), 0)::text AS opening_before,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start} AND r.created_at < ${endExcl} AND r.biz_type = 'init' THEN r.change_qty ELSE 0 END), 0)::text AS init_in_range,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start} AND r.created_at < ${endExcl} AND r.biz_type = 'purchase_in' THEN r.change_qty ELSE 0 END), 0)::text AS purchase_in,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start} AND r.created_at < ${endExcl} AND r.biz_type = 'sale_out' THEN r.change_qty ELSE 0 END), 0)::text AS sale_out,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start} AND r.created_at < ${endExcl} AND r.biz_type = 'sale_return' THEN r.change_qty ELSE 0 END), 0)::text AS sale_return,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start} AND r.created_at < ${endExcl} AND r.biz_type = 'purchase_return' THEN r.change_qty ELSE 0 END), 0)::text AS purchase_return,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start} AND r.created_at < ${endExcl} AND r.biz_type = 'stocktake' THEN r.change_qty ELSE 0 END), 0)::text AS stocktake,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start} AND r.created_at < ${endExcl} AND r.biz_type = 'adjust' THEN r.change_qty ELSE 0 END), 0)::text AS adjust,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start} AND r.created_at < ${endExcl} AND r.biz_type = 'reverse' THEN r.change_qty ELSE 0 END), 0)::text AS reverse
      FROM products p
      LEFT JOIN inventory_records r ON r.product_id = p.id
      LEFT JOIN units u ON u.id = p.unit_id
      ${categoryIds ? Prisma.sql`WHERE p.category_id IN (${Prisma.join(categoryIds)})` : Prisma.empty}
      GROUP BY p.id, p.code, p.name, u.name, p.avg_cost
      ORDER BY p.code ASC
    `;

    const list = rows.map((r) => {
      const avg = r.avg_cost == null ? 0 : Number(r.avg_cost);
      const num = (v: string) => Number(v);
      const openingQty = num(r.opening_before) + num(r.init_in_range);
      const purchaseIn = num(r.purchase_in);
      // sale_out/purchase_return 流水自带负号：退货净额 = 退回(+) + 采购退货(负) 符号直加
      const saleOut = -num(r.sale_out); // 出库量（正数展示）
      const returnNet = num(r.sale_return) + num(r.purchase_return);
      const adjustNet = num(r.stocktake) + num(r.adjust) + num(r.reverse);
      const closingQty = round2(openingQty + purchaseIn - saleOut + returnNet + adjustNet).toNumber();
      return {
        productId: Number(r.id),
        productCode: r.code,
        productName: r.name,
        unitName: r.unit_name,
        openingQty: round2(openingQty).toNumber(),
        openingAmount: round2(openingQty * avg),
        purchaseIn: round2(purchaseIn),
        saleOut: round2(saleOut),
        returnNet: round2(returnNet),
        adjustNet: round2(adjustNet),
        closingQty,
        closingAmount: round2(closingQty * avg),
      };
    });
    return { list };
  }

  /** 销售报表：维度分组聚合；成本/毛利仅 report.profit 角色 */
  async salesReport(
    range: RangeQuery,
    groupBy: 'day' | 'product' | 'customer' | 'paymentMethod',
    canSeeProfit: boolean,
  ) {
    const { start, endExcl } = this.bounds(range);
    // 分组键 + 销售额/单数（单头聚合）
    let headRows: Array<{ k: string | null; cnt: number; total: number }> = [];
    if (groupBy === 'day') {
      headRows = await this.prisma.$queryRaw`
        SELECT sale_date::text AS k, COUNT(*)::int AS cnt, COALESCE(SUM(total_amount),0)::text AS total
        FROM sales_orders WHERE status = 'completed'
          AND sale_date >= ${start} AND sale_date < ${endExcl}
        GROUP BY sale_date ORDER BY sale_date ASC`;
    } else if (groupBy === 'customer') {
      headRows = await this.prisma.$queryRaw`
        SELECT COALESCE(c.name, '散客') AS k, COUNT(*)::int AS cnt, COALESCE(SUM(o.total_amount),0)::text AS total
        FROM sales_orders o LEFT JOIN customers c ON c.id = o.customer_id
        WHERE o.status = 'completed' AND o.sale_date >= ${start} AND o.sale_date < ${endExcl}
        GROUP BY c.name ORDER BY total DESC`;
    } else if (groupBy === 'paymentMethod') {
      headRows = await this.prisma.$queryRaw`
        SELECT payment_method::text AS k, COUNT(*)::int AS cnt, COALESCE(SUM(total_amount),0)::text AS total
        FROM sales_orders WHERE status = 'completed'
          AND sale_date >= ${start} AND sale_date < ${endExcl}
        GROUP BY payment_method ORDER BY total DESC`;
    }
    // product 维度：从明细聚合（键 = 商品）
    let productRows: Array<{ k: string; cnt: number; total: number }> = [];
    if (groupBy === 'product') {
      productRows = await this.prisma.$queryRaw`
        SELECT p.name AS k, COUNT(*)::int AS cnt, COALESCE(SUM(i.amount),0)::text AS total
        FROM sales_order_items i
        JOIN sales_orders o ON o.id = i.sales_order_id
        JOIN products p ON p.id = i.product_id
        WHERE o.status = 'completed' AND o.sale_date >= ${start} AND o.sale_date < ${endExcl}
        GROUP BY p.name ORDER BY total DESC`;
    }

    // 成本聚合（A4/A5：Σ qty × cost_price 快照）
    const costRows = canSeeProfit
      ? await this.prisma.$queryRaw<Array<{ k: string | null; cost: string }>>`
          SELECT ${groupBy === 'day' ? Prisma.sql`o.sale_date::text` : groupBy === 'product' ? Prisma.sql`p.name` : groupBy === 'customer' ? Prisma.sql`COALESCE(c.name, '散客')` : Prisma.sql`o.payment_method::text`} AS k,
            COALESCE(SUM(i.qty * i.cost_price), 0)::text AS cost
          FROM sales_order_items i
          JOIN sales_orders o ON o.id = i.sales_order_id
          LEFT JOIN customers c ON c.id = o.customer_id
          LEFT JOIN products p ON p.id = i.product_id
          WHERE o.status = 'completed' AND o.sale_date >= ${start} AND o.sale_date < ${endExcl}
          GROUP BY 1`
      : [];
    const costByKey = new Map(costRows.map((r) => [r.k ?? '', Number(r.cost)]));

    const rows =
      groupBy === 'product'
        ? productRows.map((r) => ({ k: r.k, cnt: r.cnt, total: r.total }))
        : headRows.map((r) => ({ k: r.k, cnt: r.cnt, total: r.total }));

    return {
      list: rows.map((r) => {
        const cost = canSeeProfit ? round2(costByKey.get(r.k ?? '') ?? 0).toNumber() : null;
        return {
          key: r.k ?? '',
          orderCount: r.cnt,
          salesAmount: Number(r.total),
          costAmount: cost,
          grossProfit: cost == null ? null : round2(Number(r.total) - cost),
        };
      }),
    };
  }

  /** 采购报表：时间段 × 供应商（单数/订购金额/入库金额） */
  async purchaseReport(range: RangeQuery) {
    const { start, endExcl } = this.bounds(range);
    const orderRows = await this.prisma.$queryRaw<Array<{ sid: bigint; name: string; cnt: number; total: string }>>`
      SELECT po.supplier_id AS sid, s.name AS name, COUNT(*)::int AS cnt, COALESCE(SUM(po.total_amount),0)::text AS total
      FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
      WHERE po.status <> 'cancelled' AND po.order_date >= ${start} AND po.order_date < ${endExcl}
      GROUP BY po.supplier_id, s.name ORDER BY total DESC`;
    const receiptRows = await this.prisma.$queryRaw<Array<{ sid: bigint; total: string }>>`
      SELECT pr.supplier_id AS sid, COALESCE(SUM(pr.total_amount),0)::text AS total
      FROM purchase_receipts pr
      WHERE pr.status = 'normal' AND pr.created_at >= ${start} AND pr.created_at < ${endExcl}
      GROUP BY pr.supplier_id`;
    const receiptBySid = new Map(receiptRows.map((r) => [Number(r.sid), Number(r.total)]));
    return {
      list: orderRows.map((r) => ({
        supplierId: Number(r.sid),
        supplierName: r.name,
        orderCount: r.cnt,
        orderAmount: Number(r.total),
        receiptAmount: receiptBySid.get(Number(r.sid)) ?? 0,
      })),
    };
  }

  /** 仪表盘（3.7） */
  async dashboard(canSeeProfit: boolean) {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const tomorrowStart = new Date(todayStart);
    tomorrowStart.setDate(tomorrowStart.getDate() + 1);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const trendStart = new Date(todayStart);
    trendStart.setDate(trendStart.getDate() - 29);

    const completed = { status: 'completed' as const };

    const [todayAgg, monthAgg, purchaseAgg, pendingCount, overdueCount] =
      await Promise.all([
        this.prisma.salesOrder.aggregate({
          where: { ...completed, saleDate: { gte: todayStart, lt: tomorrowStart } },
          _sum: { totalAmount: true },
          _count: { id: true },
        }),
        this.prisma.salesOrder.aggregate({
          where: { ...completed, saleDate: { gte: monthStart } },
          _sum: { totalAmount: true },
        }),
        this.prisma.purchaseReceipt.aggregate({
          where: { status: 'normal', createdAt: { gte: todayStart, lt: tomorrowStart } },
          _sum: { totalAmount: true },
        }),
        this.prisma.salesOrder.count({ where: { status: 'pending' } }),
        this.prisma.purchaseOrder.count({
          where: {
            status: { in: ['in_transit', 'partial'] },
            OR: [
              { expectedArrivalDate: { lt: todayStart } },
              { expectedArrivalDate: null, orderDate: { lt: new Date(todayStart.getTime() - 7 * 86400000) } },
            ],
          },
        }),
      ]);

    // 成本/毛利（快照口径 A4/A5）
    const costFor = async (gte: Date, lt: Date): Promise<number | null> => {
      if (!canSeeProfit) return null;
      const rows = await this.prisma.$queryRaw<Array<{ cost: string | null }>>`
        SELECT COALESCE(SUM(i.qty * i.cost_price), 0)::text AS cost
        FROM sales_order_items i JOIN sales_orders o ON o.id = i.sales_order_id
        WHERE o.status = 'completed' AND o.sale_date >= ${gte} AND o.sale_date < ${lt}`;
      return Number(rows[0]?.cost ?? 0);
    };
    const todayCost = await costFor(todayStart, tomorrowStart);
    const monthCost = await costFor(monthStart, tomorrowStart);

    // 预警数（复用库存预警口径）
    const warningProducts = await this.prisma.product.findMany({
      where: { status: 'enabled', OR: [{ minStock: { not: null } }, { maxStock: { not: null } }] },
      include: { inventory: { select: { qty: true } } },
    });
    const warningCount = warningProducts.filter((p) => {
      const qty = p.inventory ? Number(p.inventory.qty) : 0;
      const min = p.minStock != null ? Number(p.minStock) : null;
      const max = p.maxStock != null ? Number(p.maxStock) : null;
      return (min != null && qty < min) || (max != null && qty > max);
    }).length;

    // 应收/应付总额（E1 聚合）
    const [recvAgg, exAgg, retAgg, custOpenAgg, recvPayAgg] = await Promise.all([
      this.prisma.salesOrder.aggregate({ where: completed, _sum: { totalAmount: true } }),
      this.prisma.saleReturnOrder.aggregate({ where: { status: 'completed' }, _sum: { exchangeAmount: true } }),
      this.prisma.saleReturnOrder.aggregate({ where: { status: 'completed' }, _sum: { returnAmount: true } }),
      this.prisma.customer.aggregate({ _sum: { openingBalance: true } }),
      this.prisma.paymentRecord.aggregate({ where: { type: 'receipt' }, _sum: { amount: true } }),
    ]);
    const [rcptAgg, pretAgg, supOpenAgg, payAgg] = await Promise.all([
      this.prisma.purchaseReceipt.aggregate({ where: { status: 'normal' }, _sum: { totalAmount: true } }),
      this.prisma.purchaseReturnOrder.aggregate({ where: { status: 'completed' }, _sum: { totalAmount: true } }),
      this.prisma.supplier.aggregate({ _sum: { openingBalance: true } }),
      this.prisma.paymentRecord.aggregate({ where: { type: 'payment' }, _sum: { amount: true } }),
    ]);
    const receivableTotal = round2(
      Number(custOpenAgg._sum.openingBalance ?? 0) +
        Number(recvAgg._sum.totalAmount ?? 0) +
        Number(exAgg._sum.exchangeAmount ?? 0) -
        Number(retAgg._sum.returnAmount ?? 0) -
        Number(recvPayAgg._sum.amount ?? 0),
    );
    const payableTotal = round2(
      Number(supOpenAgg._sum.openingBalance ?? 0) +
        Number(rcptAgg._sum.totalAmount ?? 0) -
        Number(pretAgg._sum.totalAmount ?? 0) -
        Number(payAgg._sum.amount ?? 0),
    );

    // 近 30 天趋势
    const trendRows = await this.prisma.$queryRaw<Array<{ d: Date; total: string }>>`
      SELECT sale_date AS d, COALESCE(SUM(total_amount),0)::text AS total
      FROM sales_orders WHERE status = 'completed' AND sale_date >= ${trendStart}
      GROUP BY sale_date ORDER BY sale_date ASC`;
    const trendMap = new Map(trendRows.map((r) => [formatDateSafe(r.d), Number(r.total)]));
    const trend30d: Array<{ date: string; amount: number }> = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(todayStart);
      d.setDate(d.getDate() - i);
      const key = formatDateSafe(d);
      trend30d.push({ date: key, amount: trendMap.get(key) ?? 0 });
    }

    const latest = await this.prisma.salesOrder.findMany({
      where: completed,
      include: { customer: { select: { name: true } } },
      orderBy: { completedAt: 'desc' },
      take: 5,
    });

    const todaySales = Number(todayAgg._sum.totalAmount ?? 0);
    return {
      todaySales,
      todayProfit: todayCost == null ? null : round2(todaySales - todayCost),
      todayOrderCount: todayAgg._count.id,
      monthSales: Number(monthAgg._sum.totalAmount ?? 0),
      monthProfit: monthCost == null ? null : round2(Number(monthAgg._sum.totalAmount ?? 0) - monthCost),
      purchaseToday: Number(purchaseAgg._sum.totalAmount ?? 0),
      pendingDeliveryCount: pendingCount,
      warningCount,
      overduePoCount: overdueCount,
      receivableTotal,
      payableTotal,
      trend30d,
      latestOrders: latest.map((o) => ({
        id: Number(o.id),
        orderNo: o.orderNo,
        customerName: o.customer?.name ?? null,
        totalAmount: Number(o.totalAmount),
        createdAt: formatDateTime(o.completedAt ?? o.createdAt),
      })),
    };
  }
}

function formatDateSafe(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
