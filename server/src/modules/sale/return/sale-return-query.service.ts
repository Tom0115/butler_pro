import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { SALE_RETURN_STATUS, type SaleReturnListQuery, type Settlement } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { exactMoney } from '@butler/money-kernel';
import { saleReturnHeadDto, saleReturnToDto, type ReturnRow } from './sale-return-dto.js';
import { buildReturnKeywordWhere, buildSaleSearchPlan, detailMatchNeedles } from '../order/sale-search-core.js';
import { SALE_RETURN_NOT_FOUND } from './sale-return-support.js';

type ReturnItemRaw = {
  id: bigint;
  productId: bigint | null;
  productName: string | null;
  productCode: string | null;
  brandName: string | null;
  spec: string | null;
  unitName: string | null;
  searchText: string | null;
  qty: string;
  preDiscountUnitPrice: string | null;
  finalUnitPrice: string;
  discountRate: string;
  lineAmount: string;
  taxRate: string;
  taxAmount: string;
  remark: string | null;
};

type ReturnPageRaw = {
  id: bigint | null;
  returnNo: string | null;
  salesOrderId: bigint | null;
  salesOrderNo: string | null;
  customerId: bigint | null;
  customerName: string | null;
  status: string | null;
  settlement: Settlement | null;
  returnAmount: string | null;
  returnDate: Date | null;
  remark: string | null;
  operatorName: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  version: number | null;
  cancelReason: string | null;
  totalCount: bigint | number;
  sumReturn: string | null;
};

type ReturnDetailRaw = Omit<ReturnPageRaw, 'totalCount' | 'sumReturn'> & {
  items: ReturnItemRaw[];
};

@Injectable()
export class SaleReturnQueryService {
  constructor(private readonly prisma: PrismaService) {}

  private baseConditions(query: SaleReturnListQuery): Prisma.Sql[] {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.salesOrderId != null) conditions.push(Prisma.sql`ro.sales_order_id = ${toDbId(query.salesOrderId)}`);
    if (query.customerId != null) conditions.push(Prisma.sql`ro.customer_id = ${toDbId(query.customerId)}`);
    if (query.operatorId != null) conditions.push(Prisma.sql`ro.operator_id = ${toDbId(query.operatorId)}`);
    if (query.hideCancelled) conditions.push(Prisma.sql`ro.status <> ${SALE_RETURN_STATUS.CANCELLED}::"SaleReturnStatus"`);
    if (query.dateFrom) conditions.push(Prisma.sql`ro.return_date >= ${query.dateFrom}::date`);
    if (query.dateTo) conditions.push(Prisma.sql`ro.return_date <= ${query.dateTo}::date`);
    return conditions;
  }

  async list(query: SaleReturnListQuery) {
    const base = Prisma.join(this.baseConditions(query), ' AND ');
    const keyword = query.keyword?.trim() ?? '';
    if (!keyword) return this.fetchPage(query, base);
    const plan = buildSaleSearchPlan(keyword);
    if (plan.phrases.length > 0) {
      const keywordWhere = await buildReturnKeywordWhere(this.prisma, plan, 'precise');
      const precise = await this.fetchPage(query, Prisma.sql`${base} AND ${keywordWhere}`);
      if (precise.total > 0) return precise;
      if (plan.words.length === 0) return precise;
    }
    const keywordWhere = await buildReturnKeywordWhere(this.prisma, plan, 'fallback');
    const fallback = await this.fetchPage(query, Prisma.sql`${base} AND ${keywordWhere}`);
    if (fallback.total > 0 || plan.looseWords == null) return fallback;
    const splitWhere = await buildReturnKeywordWhere(this.prisma, plan, 'fallback-split');
    return this.fetchPage(query, Prisma.sql`${base} AND ${splitWhere}`);
  }

  private async fetchPage(
    query: SaleReturnListQuery,
    whereSql: Prisma.Sql,
    db: Pick<Prisma.TransactionClient, '$queryRaw'> = this.prisma,
  ) {
    const offset = (query.page - 1) * query.pageSize;
    const rows = await db.$queryRaw<ReturnPageRaw[]>`
      WITH filtered AS (
        SELECT ro.id, ro.return_date, ro.return_amount
        FROM sale_return_orders ro
        LEFT JOIN customers c ON c.id = ro.customer_id
        LEFT JOIN sales_orders sro ON sro.id = ro.sales_order_id
        WHERE ${whereSql}
      ),
      page AS (
        SELECT f.id, f.return_date, row_number() OVER (ORDER BY f.return_date DESC, f.id DESC) AS rn
        FROM filtered f
        ORDER BY f.return_date DESC, f.id DESC
        LIMIT ${query.pageSize} OFFSET ${offset}
      ),
      totals AS (
        SELECT count(*)::bigint AS total_count, COALESCE(SUM(f.return_amount), 0) AS sum_return
        FROM filtered f
      )
      SELECT ro.id, ro.return_no AS "returnNo", ro.sales_order_id AS "salesOrderId",
             sro.order_no AS "salesOrderNo", ro.customer_id AS "customerId",
             c.name AS "customerName", ro.status::text AS status, ro.settlement::text AS settlement,
             ro.return_amount::text AS "returnAmount", ro.return_date AS "returnDate",
             ro.remark, op.name AS "operatorName", ro.created_at AS "createdAt",
             ro.updated_at AS "updatedAt", ro.version, ro.cancel_reason AS "cancelReason",
             t.total_count AS "totalCount", t.sum_return::text AS "sumReturn"
      FROM totals t
      LEFT JOIN page p ON TRUE
      LEFT JOIN sale_return_orders ro ON ro.id = p.id
      LEFT JOIN customers c ON c.id = ro.customer_id
      LEFT JOIN sales_orders sro ON sro.id = ro.sales_order_id
      LEFT JOIN users op ON op.id = ro.operator_id
      ORDER BY p.rn
    `;
    const total = Number(rows[0]?.totalCount ?? 0);
    const list = rows
      .filter((row): row is ReturnPageRaw & { id: bigint } => row.id != null)
      .map((row) => saleReturnHeadDto(this.toRow(row)));
    return {
      list,
      total,
      totals: [
        { label: '单数', value: String(total) },
        { label: '退款金额', value: exactMoney(rows[0]?.sumReturn ?? '0') },
      ],
    };
  }

  private toRow(row: (ReturnPageRaw | ReturnDetailRaw) & { id: bigint; items?: ReturnItemRaw[] }): ReturnRow {
    return {
      ...row,
      salesOrder: row.salesOrderNo == null ? null : { orderNo: row.salesOrderNo },
      customer: row.customerName == null ? null : { name: row.customerName },
      operator: { name: row.operatorName! },
      items: row.items ?? [],
    } as unknown as ReturnRow;
  }

  async detail(
    id: bigint,
    db: Pick<Prisma.TransactionClient, '$queryRaw'> = this.prisma,
    keyword?: string,
  ) {
    const rows = await db.$queryRaw<ReturnDetailRaw[]>`
      SELECT ro.id, ro.return_no AS "returnNo", ro.sales_order_id AS "salesOrderId",
             sro.order_no AS "salesOrderNo", ro.customer_id AS "customerId",
             c.name AS "customerName", ro.status::text AS status, ro.settlement::text AS settlement,
             ro.return_amount::text AS "returnAmount", ro.return_date AS "returnDate",
             ro.remark, op.name AS "operatorName", ro.created_at AS "createdAt",
             ro.updated_at AS "updatedAt", ro.version, ro.cancel_reason AS "cancelReason",
             COALESCE(jsonb_agg(jsonb_build_object(
               'id', sri.id, 'productId', sri.product_id, 'productName', sri.product_name,
               'productCode', sri.product_code, 'brandName', sri.brand_name, 'spec', sri.spec,
               'unitName', sri.unit_name, 'searchText', sri.search_text, 'qty', sri.qty::text,
               'preDiscountUnitPrice', sri.pre_discount_unit_price::text,
               'finalUnitPrice', sri.final_unit_price::text,
               'discountRate', sri.discount_rate::text, 'lineAmount', sri.line_amount::text,
               'taxRate', sri.tax_rate::text, 'taxAmount', sri.tax_amount::text, 'remark', sri.remark
             ) ORDER BY sri.id), '[]'::jsonb) AS items
      FROM sale_return_orders ro
      LEFT JOIN customers c ON c.id = ro.customer_id
      LEFT JOIN sales_orders sro ON sro.id = ro.sales_order_id
      LEFT JOIN users op ON op.id = ro.operator_id
      LEFT JOIN sale_return_items sri ON sri.return_order_id = ro.id
      WHERE ro.id = ${id}
      GROUP BY ro.id, c.name, sro.order_no, op.name
    `;
    const raw = rows[0];
    if (!raw) throw new BizException(SALE_RETURN_NOT_FOUND.code, SALE_RETURN_NOT_FOUND.message);
    const dto = saleReturnToDto(this.toRow(raw as ReturnDetailRaw & { id: bigint }));
    const needles = detailMatchNeedles(keyword ?? '');
    dto.items = raw.items.map((item, idx) => ({
      ...dto.items[idx],
      searchMatched: needles.some((n) => (item.searchText ?? '').includes(n)),
    }));
    return dto;
  }

  async operatorOptions() {
    const rows = await this.prisma.saleReturnOrder.findMany({
      distinct: ['operatorId'],
      select: { operator: { select: { id: true, name: true } } },
      orderBy: { operatorId: 'asc' },
    });
    return { list: rows.map((r) => ({ id: toWireId(r.operator.id), name: r.operator.name })) };
  }
}
