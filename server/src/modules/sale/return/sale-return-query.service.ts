import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { SALE_DOC_STATUS, type SaleReturnListQuery, type Settlement } from '@butler/api-contracts';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { pagedOffset } from '../../../common/db/page-query.js';
import { exactMoney } from '@butler/money-kernel';
import { saleReturnHeadDto, saleReturnToDto, type SaleReturnDetailRow } from './sale-return-dto.js';
import { buildReturnKeywordWhere, withSearchMatched } from '../sale-search-core.js';
import { buildSearchPlan, runSearchLadder } from '../../../common/search/engine.js';
import { SALE_RETURN_NOT_FOUND } from '../sale-guard.js';

type ReturnItemRaw = {
  id: bigint | number;
  productId: bigint | number | null;
  productName: string;
  productCode: string | null;
  brandName: string | null;
  spec: string | null;
  unitName: string;
  searchText: string;
  qty: string;
  preDiscountUnitPrice: string;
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

type ReturnDetailRaw = {
  id: bigint;
  returnNo: string;
  salesOrderId: bigint | null;
  salesOrderNo: string | null;
  customerId: bigint | null;
  customerName: string | null;
  status: string;
  settlement: Settlement;
  returnAmount: string;
  returnDate: Date;
  remark: string | null;
  operatorName: string;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  cancelReason: string | null;
  items: ReturnItemRaw[];
};

function headRowOf(raw: {
  id: bigint;
  returnNo: string;
  salesOrderId: bigint | null;
  salesOrderNo: string | null;
  customerId: bigint | null;
  customerName: string | null;
  status: string;
  settlement: Settlement;
  returnAmount: string;
  returnDate: Date;
  remark: string | null;
  operatorName: string;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  cancelReason: string | null;
}) {
  return {
    id: raw.id,
    returnNo: raw.returnNo,
    salesOrderId: raw.salesOrderId,
    salesOrderNo: raw.salesOrderNo,
    customerId: raw.customerId,
    customerName: raw.customerName,
    status: raw.status,
    settlement: raw.settlement,
    returnAmount: raw.returnAmount,
    returnDate: raw.returnDate,
    remark: raw.remark,
    operatorName: raw.operatorName,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    version: raw.version,
    cancelReason: raw.cancelReason,
  };
}

@Injectable()
export class SaleReturnQueryService {
  constructor(private readonly prisma: PrismaService) {}

  private baseConditions(query: SaleReturnListQuery): Prisma.Sql[] {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.salesOrderId != null) conditions.push(Prisma.sql`ro.sales_order_id = ${toDbId(query.salesOrderId)}`);
    if (query.customerId != null) conditions.push(Prisma.sql`ro.customer_id = ${toDbId(query.customerId)}`);
    if (query.operatorId != null) conditions.push(Prisma.sql`ro.operator_id = ${toDbId(query.operatorId)}`);
    if (query.hideCancelled) conditions.push(Prisma.sql`ro.status <> ${SALE_DOC_STATUS.CANCELLED}::"SaleReturnStatus"`);
    if (query.dateFrom) conditions.push(Prisma.sql`ro.return_date >= ${query.dateFrom}::date`);
    if (query.dateTo) conditions.push(Prisma.sql`ro.return_date <= ${query.dateTo}::date`);
    return conditions;
  }

  async list(query: SaleReturnListQuery) {
    const base = Prisma.join(this.baseConditions(query), ' AND ');
    const keyword = query.keyword?.trim() ?? '';
    if (!keyword) return this.fetchPage(query, base);
    const plan = buildSearchPlan(keyword);
    return (
      (await runSearchLadder(plan, async (phase) =>
        this.fetchPage(query, Prisma.sql`${base} AND ${await buildReturnKeywordWhere(this.prisma, plan, phase)}`),
      )) ?? this.fetchPage(query, base)
    );
  }

  private async fetchPage(
    query: SaleReturnListQuery,
    whereSql: Prisma.Sql,
    db: Pick<Prisma.TransactionClient, '$queryRaw'> = this.prisma,
  ) {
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
        LIMIT ${query.pageSize} OFFSET ${pagedOffset(query.page, query.pageSize)}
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
      .map((row) =>
        saleReturnHeadDto(
          headRowOf({
            id: row.id,
            returnNo: row.returnNo!,
            salesOrderId: row.salesOrderId,
            salesOrderNo: row.salesOrderNo,
            customerId: row.customerId,
            customerName: row.customerName,
            status: row.status!,
            settlement: row.settlement!,
            returnAmount: row.returnAmount ?? '0',
            returnDate: row.returnDate!,
            remark: row.remark,
            operatorName: row.operatorName!,
            createdAt: row.createdAt!,
            updatedAt: row.updatedAt!,
            version: row.version!,
            cancelReason: row.cancelReason,
          }),
        ),
      );
    return {
      list,
      total,
      totals: [
        { label: '单数', value: String(total) },
        { label: '退款金额', value: exactMoney(rows[0]?.sumReturn ?? '0') },
      ],
    };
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
             ) ORDER BY sri.id) FILTER (WHERE sri.id IS NOT NULL), '[]'::jsonb) AS items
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
    const row: SaleReturnDetailRow = {
      ...headRowOf(raw),
      items: raw.items,
    };
    const base = saleReturnToDto(row);
    return {
      ...base,
      items: withSearchMatched(raw.items, base.items, keyword),
    };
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
