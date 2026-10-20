import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import type { RangeQuery } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { round2, add, moneyText, qtyText, dec } from '../../common/utils/money.js';
import { collectDescendantIds } from '../../common/utils/category-descendants.js';
import { formatDateTime, formatDate, addDays, beijingDayStart } from '../../common/utils/date.js';

/**
 * 报表模块（REQUIREMENTS 3.6 / 3.7）：
 * - 全部数字由单据与流水实时推导
 * - 无成本/毛利/采购维度：库存变动汇总为纯数量口径；销售报表无成本/毛利与
 *   支付方式维度；仪表盘无毛利/采购/应收应付
 *
 * 时间窗口（api.md 时区约定，坑 447/72/73）：时刻列（timestamptz，瞬间语义）与
 * 业务日期列（@db.Date）是两种比较形态——前者传东八区零点折算的瞬间
 * （beijingDayStart，raw SQL 以 ISO 带 Z 串 + ::timestamptz 收口），后者传
 * 'YYYY-MM-DD' 字符串；禁止用进程本地时区推日界，raw SQL 禁用 ::timestamp
 * （裸 timestamp 字面量按会话时区解释，日界漂移 8 小时）。
 */
@Injectable()
export class ReportService {
  constructor(private readonly prisma: PrismaService) {}

  // 业务日界（入参为东八区业务日）：date 形态与 @db.Date 列比较；ts 形态
  // （ISO 8601 带 Z 串）+ SQL 侧 ::timestamptz 与 timestamptz 列比较——带 Z
  // 的串解释为绝对瞬间，会话时区无关（坑 73）
  private bounds(range: RangeQuery) {
    const start0 = beijingDayStart(range.startDate);
    const end0 = addDays(beijingDayStart(range.endDate), 1);
    return {
      dateStart: range.startDate,
      dateEndExcl: formatDate(end0),
      tsStart: start0.toISOString(),
      tsEndExcl: end0.toISOString(),
    };
  }

  /** 库存变动汇总（时间段 × 商品）：流水分列聚合，纯数量口径 */
  async inventorySummary(range: RangeQuery, categoryId: number | undefined) {
    const { tsStart, tsEndExcl } = this.bounds(range);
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
      opening_before: string;
      init_in_range: string;
      purchase_in: string;
      sale_out: string;
      sale_return: string;
      stocktake: string;
      adjust: string;
      reverse: string;
    }>>`
      SELECT p.id, p.code, p.name, u.name AS unit_name,
        COALESCE(SUM(CASE WHEN r.created_at < ${tsStart}::timestamptz THEN r.change_qty ELSE 0 END), 0)::text AS opening_before,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = 'init' THEN r.change_qty ELSE 0 END), 0)::text AS init_in_range,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = 'purchase_in' THEN r.change_qty ELSE 0 END), 0)::text AS purchase_in,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = 'sale_out' THEN r.change_qty ELSE 0 END), 0)::text AS sale_out,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = 'sale_return' THEN r.change_qty ELSE 0 END), 0)::text AS sale_return,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = 'stocktake' THEN r.change_qty ELSE 0 END), 0)::text AS stocktake,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = 'adjust' THEN r.change_qty ELSE 0 END), 0)::text AS adjust,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = 'reverse' THEN r.change_qty ELSE 0 END), 0)::text AS reverse
      FROM products p
      LEFT JOIN inventory_records r ON r.product_id = p.id
      LEFT JOIN units u ON u.id = p.unit_id
      ${categoryIds ? Prisma.sql`WHERE p.category_id IN (${Prisma.join(categoryIds)})` : Prisma.empty}
      GROUP BY p.id, p.code, p.name, u.name
      ORDER BY p.code ASC
    `;

    const list = rows.map((r) => {
      const openingQty = add(r.opening_before, r.init_in_range);
      // sale_out 流水自带负号（2026-10-09 换货退役：换出不再有独立 biz_type，换货 = 退货单 + 新销售单）
      const saleOutQty = round2(r.sale_out); // 带符号流水（负 = 出库）
      const saleOut = saleOutQty.neg(); // 出库量（正数展示）
      const purchaseIn = add(r.purchase_in, '0'); // 采购入库（2026-10-13 采购域最小回归）
      const returnNet = add(r.sale_return, '0');
      const adjustNet = add(r.stocktake, r.adjust, r.reverse);
      // 期末 = 期初 − 出库 + 采购入库 + 退货净 + 调整：出库必须按带符号流水相加
      const closingQty = add(openingQty, saleOutQty, purchaseIn, returnNet, adjustNet);
      return {
        productId: Number(r.id),
        productCode: r.code,
        productName: r.name,
        unitName: r.unit_name,
        openingQty: qtyText(openingQty),
        purchaseIn: qtyText(purchaseIn),
        saleOut: qtyText(saleOut),
        returnNet: qtyText(returnNet),
        adjustNet: qtyText(adjustNet),
        closingQty: qtyText(closingQty),
      };
    });
    return { list };
  }

  /** 销售报表：维度分组聚合。
   *  价税口径（2026-09-26）：销售额 = 不含税净额 Σ(total_amount − tax_total)——税是代收
   *  代付不是收入；taxAmount 列单列税额。product 维度从明细聚合：Σ行不含税金额（折前，
   *  整单优惠无法按商品归集，维持既有口径）+ Σ行税额 */
  async salesReport(range: RangeQuery, groupBy: 'day' | 'product' | 'customer') {
    const { dateStart, dateEndExcl } = this.bounds(range);
    // 分组键 + 不含税净额/税额（单头聚合）
    let headRows: Array<{ k: string | null; cnt: number; total: string; tax: string }> = [];
    if (groupBy === 'day') {
      headRows = await this.prisma.$queryRaw`
        SELECT sale_date::text AS k, COUNT(*)::int AS cnt,
          COALESCE(SUM(total_amount - tax_total),0)::text AS total,
          COALESCE(SUM(tax_total),0)::text AS tax
        FROM sales_orders WHERE status = 'completed'
          AND sale_date >= ${dateStart}::date AND sale_date < ${dateEndExcl}::date
        GROUP BY sale_date ORDER BY sale_date ASC`;
    } else if (groupBy === 'customer') {
      headRows = await this.prisma.$queryRaw`
        SELECT COALESCE(c.name, '散客') AS k, COUNT(*)::int AS cnt,
          COALESCE(SUM(o.total_amount - o.tax_total),0)::text AS total,
          COALESCE(SUM(o.tax_total),0)::text AS tax
        FROM sales_orders o LEFT JOIN customers c ON c.id = o.customer_id
        WHERE o.status = 'completed' AND o.sale_date >= ${dateStart}::date AND o.sale_date < ${dateEndExcl}::date
        GROUP BY c.name ORDER BY total DESC`;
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
        WHERE o.status = 'completed' AND o.sale_date >= ${dateStart}::date AND o.sale_date < ${dateEndExcl}::date
        GROUP BY p.name ORDER BY total DESC`;
    }

    const rows =
      groupBy === 'product'
        ? productRows.map((r) => ({ k: r.k, cnt: r.cnt, total: r.total, tax: r.tax }))
        : headRows.map((r) => ({ k: r.k, cnt: r.cnt, total: r.total, tax: r.tax }));

    return {
      list: rows.map((r) => ({
        key: r.k ?? '',
        orderCount: r.cnt,
        salesAmount: moneyText(r.total),
        taxAmount: moneyText(r.tax),
      })),
    };
  }

  // 仪表盘（3.7）：业务日一律东八区日历日（formatDate 固定 +08，坑 72），
  // 与 sale_date（@db.Date）按裸日期串比较
  async dashboard() {
    const now = new Date();
    const todayStr = formatDate(now);
    const tomorrowStr = formatDate(addDays(now, 1));
    const monthStr = `${todayStr.slice(0, 8)}01`;
    const trendStartStr = formatDate(addDays(now, -29));

    const [todayAgg, monthAgg] = await Promise.all([
      this.prisma.$queryRaw<Array<{ cnt: number; total: string }>>`
        SELECT COUNT(*)::int AS cnt, COALESCE(SUM(total_amount),0)::text AS total
        FROM sales_orders WHERE status = 'completed'
          AND sale_date >= ${todayStr}::date AND sale_date < ${tomorrowStr}::date`,
      this.prisma.$queryRaw<Array<{ total: string }>>`
        SELECT COALESCE(SUM(total_amount),0)::text AS total
        FROM sales_orders WHERE status = 'completed' AND sale_date >= ${monthStr}::date`,
    ]);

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

    // 今日/本月销售 = 应收口径（含税净额，钱视角）
    return {
      todaySales: moneyText(todayAgg[0]?.total ?? 0),
      todayOrderCount: todayAgg[0]?.cnt ?? 0,
      monthSales: moneyText(monthAgg[0]?.total ?? 0),
      warningCount,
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
