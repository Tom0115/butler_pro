import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import type { RangeQuery } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { round2, add, sub, mul, moneyText, qtyText, dec } from '../../common/utils/money.js';
import { collectDescendantIds } from '../../common/utils/category-descendants.js';
import { formatDateTime, formatDate, addDays } from '../../common/utils/date.js';

/**
 * 报表模块（REQUIREMENTS 3.6 / 3.7，A1/A2/A4/A5）：
 * - 全部数字由单据与流水实时推导（余额零存储口径一致）
 * - 库存金额按商品当前移动加权均价估值（A2：库存金额 = 库存数量 × 当前均价）
 * - 销售成本 = Σ(qty × cost_price 快照)（A4）；毛利 = 销售额 − 成本（A5），
 *   含成本的数字仅对具备 report.profit 权限的角色输出（铁律 12）
 *
 * 时间窗口（api.md 时区约定）：与 @db.Date / timestamp 列比较一律传 'YYYY-MM-DD'
 * 字符串参数并在 SQL 里显式 ::date / ::timestamp 收口——禁止把 JS Date 对象交给
 * 驱动序列化（东八区零点经 UTC 往返后日期退回一天，"今日"会变成"昨日"）。
 */
@Injectable()
export class ReportService {
  constructor(private readonly prisma: PrismaService) {}

  /** 时间段起止（字符串日期；end 含当天：列值 < endDate + 1day） */
  private bounds(range: RangeQuery) {
    const endExcl = formatDate(addDays(new Date(`${range.endDate}T00:00:00`), 1));
    return { start: range.startDate, endExcl };
  }

  /** 进销存汇总（时间段 × 商品）：流水分列聚合，金额按当前均价估值 */
  async inventorySummary(range: RangeQuery, categoryId: number | undefined) {
    const { start, endExcl } = this.bounds(range);
    let categoryIds: bigint[] | undefined;
    if (categoryId != null) {
      const rows = await this.prisma.category.findMany({ select: { id: true, parentId: true } });
      // 多级树：连带全部子孙
      categoryIds = collectDescendantIds(rows, BigInt(categoryId));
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
        COALESCE(SUM(CASE WHEN r.created_at < ${start}::timestamp THEN r.change_qty ELSE 0 END), 0)::text AS opening_before,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start}::timestamp AND r.created_at < ${endExcl}::timestamp AND r.biz_type = 'init' THEN r.change_qty ELSE 0 END), 0)::text AS init_in_range,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start}::timestamp AND r.created_at < ${endExcl}::timestamp AND r.biz_type = 'purchase_in' THEN r.change_qty ELSE 0 END), 0)::text AS purchase_in,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start}::timestamp AND r.created_at < ${endExcl}::timestamp AND r.biz_type IN ('sale_out', 'exchange') THEN r.change_qty ELSE 0 END), 0)::text AS sale_out,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start}::timestamp AND r.created_at < ${endExcl}::timestamp AND r.biz_type = 'sale_return' THEN r.change_qty ELSE 0 END), 0)::text AS sale_return,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start}::timestamp AND r.created_at < ${endExcl}::timestamp AND r.biz_type = 'purchase_return' THEN r.change_qty ELSE 0 END), 0)::text AS purchase_return,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start}::timestamp AND r.created_at < ${endExcl}::timestamp AND r.biz_type = 'stocktake' THEN r.change_qty ELSE 0 END), 0)::text AS stocktake,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start}::timestamp AND r.created_at < ${endExcl}::timestamp AND r.biz_type = 'adjust' THEN r.change_qty ELSE 0 END), 0)::text AS adjust,
        COALESCE(SUM(CASE WHEN r.created_at >= ${start}::timestamp AND r.created_at < ${endExcl}::timestamp AND r.biz_type = 'reverse' THEN r.change_qty ELSE 0 END), 0)::text AS reverse
      FROM products p
      LEFT JOIN inventory_records r ON r.product_id = p.id
      LEFT JOIN units u ON u.id = p.unit_id
      ${categoryIds ? Prisma.sql`WHERE p.category_id IN (${Prisma.join(categoryIds)})` : Prisma.empty}
      GROUP BY p.id, p.code, p.name, u.name, p.avg_cost
      ORDER BY p.code ASC
    `;

    const list = rows.map((r) => {
      const avg = r.avg_cost == null ? '0.00' : r.avg_cost;
      const openingQty = add(r.opening_before, r.init_in_range);
      const purchaseIn = round2(r.purchase_in);
      // sale_out/purchase_return 流水自带负号：退货净额 = 退回(+) + 采购退货(负) 符号直加
      const saleOutQty = round2(r.sale_out); // 带符号流水（负 = 出库）
      const saleOut = saleOutQty.neg(); // 出库量（正数展示）
      const returnNet = add(r.sale_return, r.purchase_return);
      const adjustNet = add(r.stocktake, r.adjust, r.reverse);
      // 期末 = 期初 + 入库 − 出库 + 退货净 + 调整：出库必须按带符号流水相加
      const closingQty = add(openingQty, purchaseIn, saleOutQty, returnNet, adjustNet);
      return {
        productId: Number(r.id),
        productCode: r.code,
        productName: r.name,
        unitName: r.unit_name,
        openingQty: qtyText(openingQty),
        openingAmount: moneyText(mul(openingQty, avg)),
        purchaseIn: qtyText(purchaseIn),
        saleOut: qtyText(saleOut),
        returnNet: qtyText(returnNet),
        adjustNet: qtyText(adjustNet),
        closingQty: qtyText(closingQty),
        closingAmount: moneyText(mul(closingQty, avg)),
      };
    });
    return { list };
  }

  /** 销售报表：维度分组聚合；成本/毛利仅 report.profit 角色。
   *  价税口径（2026-09-26）：销售额 = 不含税净额 Σ(total_amount − tax_total)——税是代收
   *  代付不是收入，毛利 = 不含税销售额 − 成本；taxAmount 列单列税额。product 维度从明细
   *  聚合：Σ行不含税金额（折前，整单优惠无法按商品归集，维持既有口径）+ Σ行税额 */
  async salesReport(
    range: RangeQuery,
    groupBy: 'day' | 'product' | 'customer' | 'paymentMethod',
    canSeeProfit: boolean,
  ) {
    const { start, endExcl } = this.bounds(range);
    // 分组键 + 不含税净额/税额（单头聚合）
    let headRows: Array<{ k: string | null; cnt: number; total: string; tax: string }> = [];
    if (groupBy === 'day') {
      headRows = await this.prisma.$queryRaw`
        SELECT sale_date::text AS k, COUNT(*)::int AS cnt,
          COALESCE(SUM(total_amount - tax_total),0)::text AS total,
          COALESCE(SUM(tax_total),0)::text AS tax
        FROM sales_orders WHERE status = 'completed'
          AND sale_date >= ${start}::date AND sale_date < ${endExcl}::date
        GROUP BY sale_date ORDER BY sale_date ASC`;
    } else if (groupBy === 'customer') {
      headRows = await this.prisma.$queryRaw`
        SELECT COALESCE(c.name, '散客') AS k, COUNT(*)::int AS cnt,
          COALESCE(SUM(o.total_amount - o.tax_total),0)::text AS total,
          COALESCE(SUM(o.tax_total),0)::text AS tax
        FROM sales_orders o LEFT JOIN customers c ON c.id = o.customer_id
        WHERE o.status = 'completed' AND o.sale_date >= ${start}::date AND o.sale_date < ${endExcl}::date
        GROUP BY c.name ORDER BY total DESC`;
    } else if (groupBy === 'paymentMethod') {
      headRows = await this.prisma.$queryRaw`
        SELECT payment_method::text AS k, COUNT(*)::int AS cnt,
          COALESCE(SUM(total_amount - tax_total),0)::text AS total,
          COALESCE(SUM(tax_total),0)::text AS tax
        FROM sales_orders WHERE status = 'completed'
          AND sale_date >= ${start}::date AND sale_date < ${endExcl}::date
        GROUP BY payment_method ORDER BY total DESC`;
    }
    // product 维度：从明细聚合（键 = 商品；不含税金额折前 + 行税额折前）
    let productRows: Array<{ k: string; cnt: number; total: string; tax: string }> = [];
    if (groupBy === 'product') {
      productRows = await this.prisma.$queryRaw`
        SELECT p.name AS k, COUNT(*)::int AS cnt,
          COALESCE(SUM(i.amount),0)::text AS total,
          COALESCE(SUM(i.tax_amount),0)::text AS tax
        FROM sales_order_items i
        JOIN sales_orders o ON o.id = i.sales_order_id
        JOIN products p ON p.id = i.product_id
        WHERE o.status = 'completed' AND o.sale_date >= ${start}::date AND o.sale_date < ${endExcl}::date
        GROUP BY p.name ORDER BY total DESC`;
    }

    // 成本聚合（A4/A5：Σ qty × cost_price 快照）。乘法 scale 相加（12,2 × 12,4 = 6 位小数），
    // 必须 ROUND 收口到分位再 ::text，否则超 dec() 形态预检位宽直接 500（已知坑⑬）
    const costRows = canSeeProfit
      ? await this.prisma.$queryRaw<Array<{ k: string | null; cost: string }>>`
          SELECT ${groupBy === 'day' ? Prisma.sql`o.sale_date::text` : groupBy === 'product' ? Prisma.sql`p.name` : groupBy === 'customer' ? Prisma.sql`COALESCE(c.name, '散客')` : Prisma.sql`o.payment_method::text`} AS k,
            ROUND(COALESCE(SUM(i.qty * i.cost_price), 0), 2)::text AS cost
          FROM sales_order_items i
          JOIN sales_orders o ON o.id = i.sales_order_id
          LEFT JOIN customers c ON c.id = o.customer_id
          LEFT JOIN products p ON p.id = i.product_id
          WHERE o.status = 'completed' AND o.sale_date >= ${start}::date AND o.sale_date < ${endExcl}::date
          GROUP BY 1`
      : [];
    const costByKey = new Map(costRows.map((r) => [r.k ?? '', r.cost]));

    const rows =
      groupBy === 'product'
        ? productRows.map((r) => ({ k: r.k, cnt: r.cnt, total: r.total, tax: r.tax }))
        : headRows.map((r) => ({ k: r.k, cnt: r.cnt, total: r.total, tax: r.tax }));

    return {
      list: rows.map((r) => {
        const cost = canSeeProfit ? moneyText(costByKey.get(r.k ?? '') ?? '0') : null;
        return {
          key: r.k ?? '',
          orderCount: r.cnt,
          salesAmount: moneyText(r.total),
          taxAmount: moneyText(r.tax),
          costAmount: cost,
          grossProfit: cost == null ? null : moneyText(sub(r.total, cost)),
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
      WHERE po.status <> 'cancelled' AND po.order_date >= ${start}::date AND po.order_date < ${endExcl}::date
      GROUP BY po.supplier_id, s.name ORDER BY total DESC`;
    const receiptRows = await this.prisma.$queryRaw<Array<{ sid: bigint; total: string }>>`
      SELECT pr.supplier_id AS sid, COALESCE(SUM(pr.total_amount),0)::text AS total
      FROM purchase_receipts pr
      WHERE pr.status = 'normal' AND pr.created_at >= ${start}::timestamp AND pr.created_at < ${endExcl}::timestamp
      GROUP BY pr.supplier_id`;
    const receiptBySid = new Map(receiptRows.map((r) => [Number(r.sid), r.total]));
    return {
      list: orderRows.map((r) => ({
        supplierId: Number(r.sid),
        supplierName: r.name,
        orderCount: r.cnt,
        orderAmount: moneyText(r.total),
        receiptAmount: moneyText(receiptBySid.get(Number(r.sid)) ?? '0'),
      })),
    };
  }

  /** 仪表盘（3.7）：今日/本月窗口一律字符串日期收口（见类注释） */
  async dashboard(canSeeProfit: boolean) {
    const now = new Date();
    const todayStr = formatDate(now);
    const tomorrowStr = formatDate(addDays(now, 1));
    const monthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const trendStartStr = formatDate(addDays(now, -29));
    const overdueBaseStr = formatDate(addDays(now, -7));

    // 成本/毛利（快照口径 A4/A5）；毛利 = 不含税净额 − 成本（2026-09-26 价税口径：
    // 税是代收代付不是利润）。净额与成本各用标量子查询——净额是订单级值，若与明细
    // join 同查会按行数扇出重复计数（双行单净额算两次），必须分开聚合
    const costAndNetFor = async (
      gte: string,
      lt: string,
    ): Promise<{ net: string | null; cost: string | null }> => {
      if (!canSeeProfit) return { net: null, cost: null };
      const rows = await this.prisma.$queryRaw<Array<{ net: string | null; cost: string | null }>>`
        SELECT
          (SELECT COALESCE(SUM(o2.total_amount - o2.tax_total), 0)
           FROM sales_orders o2
           WHERE o2.status = 'completed' AND o2.sale_date >= ${gte}::date AND o2.sale_date < ${lt}::date)::text AS net,
          (SELECT ROUND(COALESCE(SUM(i.qty * i.cost_price), 0), 2)
           FROM sales_order_items i
           JOIN sales_orders o3 ON o3.id = i.sales_order_id
           WHERE o3.status = 'completed' AND o3.sale_date >= ${gte}::date AND o3.sale_date < ${lt}::date)::text AS cost`;
      return { net: moneyText(rows[0]?.net ?? '0'), cost: moneyText(rows[0]?.cost ?? '0') };
    };
    const [todayAgg, monthAgg, purchaseAgg, todayPN, monthPN] = await Promise.all([
      this.prisma.$queryRaw<Array<{ cnt: number; total: string }>>`
        SELECT COUNT(*)::int AS cnt, COALESCE(SUM(total_amount),0)::text AS total
        FROM sales_orders WHERE status = 'completed'
          AND sale_date >= ${todayStr}::date AND sale_date < ${tomorrowStr}::date`,
      this.prisma.$queryRaw<Array<{ total: string }>>`
        SELECT COALESCE(SUM(total_amount),0)::text AS total
        FROM sales_orders WHERE status = 'completed' AND sale_date >= ${monthStr}::date`,
      this.prisma.$queryRaw<Array<{ total: string }>>`
        SELECT COALESCE(SUM(total_amount),0)::text AS total
        FROM purchase_receipts WHERE status = 'normal'
          AND created_at >= ${todayStr}::timestamp AND created_at < ${tomorrowStr}::timestamp`,
      costAndNetFor(todayStr, tomorrowStr),
      costAndNetFor(monthStr, tomorrowStr),
    ]);
    const [pendingCount, overdueRows] = await Promise.all([
      this.prisma.salesOrder.count({ where: { status: 'pending' } }),
      this.prisma.$queryRaw<Array<{ cnt: number }>>`
        SELECT COUNT(*)::int AS cnt FROM purchase_orders
        WHERE status IN ('in_transit', 'partial')
          AND (expected_arrival_date < ${todayStr}::date
               OR (expected_arrival_date IS NULL AND order_date < ${overdueBaseStr}::date))`,
    ]);
    const overdueCount = overdueRows[0]?.cnt ?? 0;

    // 预警数（复用库存预警口径）
    const warningProducts = await this.prisma.product.findMany({
      where: { status: 'enabled', OR: [{ minStock: { not: null } }, { maxStock: { not: null } }] },
      include: { inventory: { select: { qty: true } } },
    });
    const warningCount = warningProducts.filter((p) => {
      const qty = dec(p.inventory?.qty ?? '0');
      const min = p.minStock != null ? dec(p.minStock) : null;
      const max = p.maxStock != null ? dec(p.maxStock) : null;
      return (min != null && qty.lt(min)) || (max != null && qty.gt(max));
    }).length;

    // 应收/应付总额（E1 聚合，与应收列表口径一致）：
    // 散客现结单开单即收清、无收款流水（money.md），计入 Σ销售会虚增应收——
    // 销售/换出/退回/收款一律只统计挂账客户（customerId 非空）
    const [recvAgg, exAgg, retAgg, custOpenAgg, recvPayAgg] = await Promise.all([
      this.prisma.salesOrder.aggregate({ where: { status: 'completed', customerId: { not: null } }, _sum: { totalAmount: true } }),
      this.prisma.saleReturnOrder.aggregate({ where: { status: 'completed', customerId: { not: null } }, _sum: { exchangeAmount: true } }),
      this.prisma.saleReturnOrder.aggregate({ where: { status: 'completed', customerId: { not: null } }, _sum: { returnAmount: true } }),
      this.prisma.customer.aggregate({ _sum: { openingBalance: true } }),
      this.prisma.paymentRecord.aggregate({ where: { type: 'receipt', customerId: { not: null } }, _sum: { amount: true } }),
    ]);
    const [rcptAgg, pretAgg, supOpenAgg, payAgg] = await Promise.all([
      this.prisma.purchaseReceipt.aggregate({ where: { status: 'normal' }, _sum: { totalAmount: true } }),
      this.prisma.purchaseReturnOrder.aggregate({ where: { status: 'completed' }, _sum: { totalAmount: true } }),
      this.prisma.supplier.aggregate({ _sum: { openingBalance: true } }),
      this.prisma.paymentRecord.aggregate({ where: { type: 'payment' }, _sum: { amount: true } }),
    ]);
    const receivableTotal = moneyText(
      sub(
        sub(
          add(custOpenAgg._sum.openingBalance ?? '0', recvAgg._sum.totalAmount ?? '0', exAgg._sum.exchangeAmount ?? '0'),
          retAgg._sum.returnAmount ?? '0',
        ),
        recvPayAgg._sum.amount ?? '0',
      ),
    );
    const payableTotal = moneyText(
      sub(
        sub(add(supOpenAgg._sum.openingBalance ?? '0', rcptAgg._sum.totalAmount ?? '0'), pretAgg._sum.totalAmount ?? '0'),
        payAgg._sum.amount ?? '0',
      ),
    );

    // 近 30 天趋势
    const trendRows = await this.prisma.$queryRaw<Array<{ d: Date; total: string }>>`
      SELECT sale_date AS d, COALESCE(SUM(total_amount),0)::text AS total
      FROM sales_orders WHERE status = 'completed' AND sale_date >= ${trendStartStr}::date
      GROUP BY sale_date ORDER BY sale_date ASC`;
    const trendMap = new Map(trendRows.map((r) => [formatDate(r.d), r.total]));
    const trend30d: Array<{ date: string; amount: string }> = [];
    for (let i = 29; i >= 0; i--) {
      const key = formatDate(addDays(now, -i));
      trend30d.push({ date: key, amount: moneyText(trendMap.get(key) ?? '0') });
    }

    const latest = await this.prisma.salesOrder.findMany({
      where: { status: 'completed' },
      include: { customer: { select: { name: true } } },
      orderBy: { completedAt: 'desc' },
      take: 5,
    });

    const todaySales = moneyText(todayAgg[0]?.total ?? 0);
    // 今日/本月销售 = 应收口径（含税净额，钱视角）；毛利 = 不含税净额 − 成本（同表双口径见注释）
    return {
      todaySales,
      todayProfit: todayPN.net == null ? null : moneyText(sub(todayPN.net, todayPN.cost ?? '0')),
      todayOrderCount: todayAgg[0]?.cnt ?? 0,
      monthSales: moneyText(monthAgg[0]?.total ?? 0),
      monthProfit: monthPN.net == null ? null : moneyText(sub(monthPN.net, monthPN.cost ?? '0')),
      purchaseToday: moneyText(purchaseAgg[0]?.total ?? 0),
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
        totalAmount: moneyText(o.totalAmount),
        createdAt: formatDateTime(o.completedAt ?? o.createdAt),
      })),
    };
  }
}
