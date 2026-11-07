import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import { INVENTORY_BIZ_TYPES, PRODUCT_STATUS } from '@butler/api-contracts';
import type { RangeQuery } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { round2, add, moneyText, qtyText, dec } from '../../common/utils/money.js';
import { loadCategorySubtreeIds } from '../../common/utils/category-subtree.js';
import { formatDateTime, formatDate, addDays, beijingDayStart } from '../../common/utils/date.js';
import {
  buildSalesReport,
  contributionsOfDiscountedOrder,
  type SalesGroupBy,
  type SalesReportContribution,
  type SalesReportPlainRow,
} from './sales-report.js';


@Injectable()
export class ReportService {
  constructor(private readonly prisma: PrismaService) {}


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


  async inventorySummary(range: RangeQuery, categoryId: number | undefined) {
    const { tsStart, tsEndExcl } = this.bounds(range);
    let categoryIds: bigint[] | undefined;
    if (categoryId != null) {

      categoryIds = await loadCategorySubtreeIds(this.prisma, BigInt(categoryId));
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
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = ${INVENTORY_BIZ_TYPES.INIT} THEN r.change_qty ELSE 0 END), 0)::text AS init_in_range,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = ${INVENTORY_BIZ_TYPES.PURCHASE_IN} THEN r.change_qty ELSE 0 END), 0)::text AS purchase_in,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = ${INVENTORY_BIZ_TYPES.SALE_OUT} THEN r.change_qty ELSE 0 END), 0)::text AS sale_out,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = ${INVENTORY_BIZ_TYPES.SALE_RETURN} THEN r.change_qty ELSE 0 END), 0)::text AS sale_return,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = ${INVENTORY_BIZ_TYPES.STOCKTAKE} THEN r.change_qty ELSE 0 END), 0)::text AS stocktake,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type = ${INVENTORY_BIZ_TYPES.ADJUST} THEN r.change_qty ELSE 0 END), 0)::text AS adjust,
        COALESCE(SUM(CASE WHEN r.created_at >= ${tsStart}::timestamptz AND r.created_at < ${tsEndExcl}::timestamptz AND r.biz_type IN (${Prisma.join([
          INVENTORY_BIZ_TYPES.REVERSE_SALE,
          INVENTORY_BIZ_TYPES.REVERSE_PURCHASE,
          INVENTORY_BIZ_TYPES.REVERSE_RETURN,
        ])}) THEN r.change_qty ELSE 0 END), 0)::text AS reverse
      FROM products p
      LEFT JOIN inventory_records r ON r.product_id = p.id
      LEFT JOIN units u ON u.id = p.unit_id
      ${categoryIds ? Prisma.sql`WHERE p.category_id IN (${Prisma.join(categoryIds)})` : Prisma.empty}
      GROUP BY p.id, p.code, p.name, u.name
      ORDER BY p.code ASC
    `;

    const list = rows.map((r) => {
      const openingQty = add(r.opening_before, r.init_in_range);

      const saleOutQty = round2(r.sale_out);
      const saleOut = saleOutQty.neg();
      const purchaseIn = add(r.purchase_in, '0');
      const returnNet = add(r.sale_return, '0');
      const adjustNet = add(r.stocktake, r.adjust, r.reverse);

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


  async salesReport(range: RangeQuery, groupBy: SalesGroupBy) {
    const { dateStart, dateEndExcl } = this.bounds(range);
    const [plain, contributions] = await Promise.all([
      this.salesPlainAggregates(groupBy, dateStart, dateEndExcl),
      this.salesDiscountedContributions(groupBy, dateStart, dateEndExcl),
    ]);
    return { list: buildSalesReport(plain, contributions, groupBy) };
  }


  private async salesPlainAggregates(
    groupBy: SalesGroupBy,
    dateStart: string,
    dateEndExcl: string,
  ): Promise<SalesReportPlainRow[]> {
    if (groupBy === 'product') {

      return this.prisma.$queryRaw<SalesReportPlainRow[]>`
        SELECT COALESCE(p.name, i.product_name, '自定义商品') AS k,
          COUNT(DISTINCT o.id)::int AS cnt,
          COALESCE(SUM(i.amount),0)::text AS net,
          COALESCE(SUM(i.tax_amount),0)::text AS tax
        FROM sales_order_items i
        JOIN sales_orders o ON o.id = i.sales_order_id
        LEFT JOIN products p ON p.id = i.product_id
        WHERE o.status = 'completed' AND o.discount_amount = 0
          AND o.sale_date >= ${dateStart}::date AND o.sale_date < ${dateEndExcl}::date
        GROUP BY 1`;
    }
    if (groupBy === 'day') {
      return this.prisma.$queryRaw<SalesReportPlainRow[]>`
        SELECT o.sale_date::text AS k, COUNT(*)::int AS cnt,
          COALESCE(SUM(o.total_amount - o.tax_total),0)::text AS net,
          COALESCE(SUM(o.tax_total),0)::text AS tax
        FROM sales_orders o
        WHERE o.status = 'completed' AND o.discount_amount = 0
          AND o.sale_date >= ${dateStart}::date AND o.sale_date < ${dateEndExcl}::date
        GROUP BY o.sale_date`;
    }
    return this.prisma.$queryRaw<SalesReportPlainRow[]>`
      SELECT COALESCE(c.name, '散客') AS k, COUNT(*)::int AS cnt,
        COALESCE(SUM(o.total_amount - o.tax_total),0)::text AS net,
        COALESCE(SUM(o.tax_total),0)::text AS tax
      FROM sales_orders o LEFT JOIN customers c ON c.id = o.customer_id
      WHERE o.status = 'completed' AND o.discount_amount = 0
        AND o.sale_date >= ${dateStart}::date AND o.sale_date < ${dateEndExcl}::date
      GROUP BY c.name`;
  }


  private async salesDiscountedContributions(
    groupBy: SalesGroupBy,
    dateStart: string,
    dateEndExcl: string,
  ): Promise<SalesReportContribution[]> {
    const heads =
      groupBy === 'product'
        ? await this.prisma.$queryRaw<Array<{ id: bigint; k: string | null; discount: string }>>`
            SELECT o.id, NULL::text AS k, o.discount_amount::text AS discount
            FROM sales_orders o
            WHERE o.status = 'completed' AND o.discount_amount <> 0
              AND o.sale_date >= ${dateStart}::date AND o.sale_date < ${dateEndExcl}::date
            ORDER BY o.id`
        : groupBy === 'day'
          ? await this.prisma.$queryRaw<Array<{ id: bigint; k: string | null; discount: string }>>`
              SELECT o.id, o.sale_date::text AS k, o.discount_amount::text AS discount
              FROM sales_orders o
              WHERE o.status = 'completed' AND o.discount_amount <> 0
                AND o.sale_date >= ${dateStart}::date AND o.sale_date < ${dateEndExcl}::date
              ORDER BY o.id`
          : await this.prisma.$queryRaw<Array<{ id: bigint; k: string | null; discount: string }>>`
              SELECT o.id, COALESCE(c.name, '散客') AS k, o.discount_amount::text AS discount
              FROM sales_orders o LEFT JOIN customers c ON c.id = o.customer_id
              WHERE o.status = 'completed' AND o.discount_amount <> 0
                AND o.sale_date >= ${dateStart}::date AND o.sale_date < ${dateEndExcl}::date
              ORDER BY o.id`;

    if (heads.length === 0) return [];
    const ids = heads.map((h) => h.id);
    const items = await this.prisma.$queryRaw<
      Array<{
        order_id: bigint;
        amount: string;
        tax_amount: string;
        tax_rate: string;
        product_key: string;
      }>
    >`
      SELECT i.sales_order_id AS order_id,
        i.amount::text AS amount,
        i.tax_amount::text AS tax_amount,
        i.tax_rate::text AS tax_rate,
        COALESCE(p.name, i.product_name, '自定义商品') AS product_key
      FROM sales_order_items i
      LEFT JOIN products p ON p.id = i.product_id
      WHERE i.sales_order_id IN (${Prisma.join(ids)})
      ORDER BY i.sales_order_id, i.id`;

    const byOrder = new Map<string, typeof items>();
    for (const it of items) {
      const key = String(it.order_id);
      const list = byOrder.get(key);
      if (list) list.push(it);
      else byOrder.set(key, [it]);
    }

    const out: SalesReportContribution[] = [];
    for (const head of heads) {
      const orderId = String(head.id);
      const lines = byOrder.get(orderId);

      if (!lines || lines.length === 0) continue;
      out.push(
        ...contributionsOfDiscountedOrder({
          orderId,
          orderKey: groupBy === 'product' ? null : (head.k ?? '散客'),
          items: lines.map((l) => ({
            amount: l.amount,
            taxAmount: l.tax_amount,

            taxRate: Number(l.tax_rate),
            productKey: l.product_key,
          })),
          discount: head.discount,
        }),
      );
    }
    return out;
  }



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


    const warningProducts = await this.prisma.product.findMany({
      where: { status: PRODUCT_STATUS.ENABLED, OR: [{ minStock: { not: null } }, { maxStock: { not: null } }] },
      include: { inventory: { select: { qty: true } } },
    });
    const warningCount = warningProducts.filter((p) => {
      const qty = dec(p.inventory?.qty ?? '0');
      const min = p.minStock != null ? dec(p.minStock) : null;
      const max = p.maxStock != null ? dec(p.maxStock) : null;
      return (min != null && qty.lt(min)) || (max != null && qty.gt(max));
    }).length;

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


    return {

      todaySales: moneyText(todayAgg[0]?.total ?? '0'),
      todayOrderCount: todayAgg[0]?.cnt ?? 0,
      monthSales: moneyText(monthAgg[0]?.total ?? '0'),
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
