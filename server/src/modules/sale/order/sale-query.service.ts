import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { ERR, type SaleLastPriceQuery, type SalesListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec, moneyText, qtyText, invoiceReference } from '../../../common/utils/money.js';
import { formatDate } from '../../../common/utils/date.js';
import { lastPriceRowsSql } from '../rules/sale-last-price.js';
import { invoiceSummaryOf, saleToDto, saleHeadDto, type SaleDetailRow, type SaleHeadRow } from './sale-dto.js';
import { buildSaleKeywordWhere, buildSaleSearchPlan } from './sale-search-core.js';
import { isCompletedSalesOrder } from './sale-status.js';

type SalePageRaw = {
  id: bigint | null;
  orderNo: string | null;
  customerId: bigint | null;
  customerName: string | null;
  status: string | null;
  settlement: 'cash' | 'credit' | null;
  totalAmount: string | null;
  taxTotal: string | null;
  discountAmount: string | null;
  invoiceType: string | null;
  saleDate: Date | null;
  completedAt: Date | null;
  cancelReason: string | null;
  remark: string | null;
  creatorName: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  version: number | null;
  totalCount: bigint | number;
  sumTotal: string | null;
  sumDiscount: string | null;
};

type SaleDetailItemRaw = {
  id: bigint;
  productId: bigint | null;
  productName: string | null;
  unitName: string | null;
  spec: string | null;
  brandName: string | null;
  productCode: string | null;
  searchText: string | null;
  qty: string;
  preDiscountUnitPrice: string | null;
  finalUnitPrice: string;
  discountRate: string | number;
  lineAmount: string;
  taxRate: string | number;
  taxAmount: string;
  remark: string | null;
};

type SaleDetailRaw = {
  id: bigint;
  orderNo: string;
  customerId: bigint | null;
  customerName: string | null;
  status: string;
  settlement: 'cash' | 'credit';
  totalAmount: string;
  taxTotal: string;
  discountAmount: string;
  invoiceType: string;
  saleDate: Date;
  completedAt: Date | null;
  cancelReason: string | null;
  remark: string | null;
  creatorName: string;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  items: SaleDetailItemRaw[];
};

type InvoiceSheetItemRow = {
  productName: string | null;
  qty: string;
  lineAmount: string;
  taxAmount: string;
  taxRate: string;
};

type InvoiceSheetRow = {
  orderNo: string;
  status: string;
  discountAmount: string;
  saleDate: Date;
  customerName: string | null;
  taxNo: string | null;
  address: string | null;
  bankName: string | null;
  bankAccount: string | null;
  items: InvoiceSheetItemRow[];
};

@Injectable()
export class SaleQueryService {
  constructor(private readonly prisma: PrismaService) {}

  private listBaseConditions(query: SalesListQuery): Prisma.Sql[] {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.status) {
      conditions.push(Prisma.sql`so.status = ${query.status}::"SalesOrderStatus"`);
    } else if (query.hideCancelled) {
      conditions.push(Prisma.sql`so.status <> 'cancelled'::"SalesOrderStatus"`);
    }
    if (query.dateFrom) conditions.push(Prisma.sql`so.sale_date >= ${query.dateFrom}::date`);
    if (query.dateTo) conditions.push(Prisma.sql`so.sale_date <= ${query.dateTo}::date`);
    if (query.customerId != null) conditions.push(Prisma.sql`so.customer_id = ${BigInt(query.customerId)}`);
    if (query.creatorId != null) conditions.push(Prisma.sql`so.creator_id = ${BigInt(query.creatorId)}`);
    if (query.invoiceStatus === 'none') {
      conditions.push(Prisma.sql`so.invoice_type = 'none'::"SalesInvoiceType"`);
    } else if (query.invoiceStatus === 'invoiced') {
      conditions.push(Prisma.sql`so.invoice_type <> 'none'::"SalesInvoiceType"`);
    }
    return conditions;
  }

  async list(query: SalesListQuery) {
    const base = Prisma.join(this.listBaseConditions(query), ' AND ');
    const keyword = query.keyword?.trim() ?? '';
    if (!keyword) return this.fetchPage(query, base);
    const plan = buildSaleSearchPlan(keyword);
    if (plan.phrases.length > 0) {
      const keywordWhere = await buildSaleKeywordWhere(this.prisma, plan, 'precise');
      const precise = await this.fetchPage(query, Prisma.sql`${base} AND ${keywordWhere}`);
      if (precise.total > 0) return precise;
      if (plan.words.length === 0) return precise;
    }
    const keywordWhere = await buildSaleKeywordWhere(this.prisma, plan, 'fallback');
    return this.fetchPage(query, Prisma.sql`${base} AND ${keywordWhere}`);
  }

  private async fetchPage(query: SalesListQuery, whereSql: Prisma.Sql) {
    const offset = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<SalePageRaw[]>`
      WITH filtered AS (
        SELECT so.id, so.sale_date, so.total_amount, so.discount_amount
        FROM sales_orders so
        LEFT JOIN customers c ON c.id = so.customer_id
        WHERE ${whereSql}
      ),
      page AS (
        SELECT f.id, f.sale_date, row_number() OVER (ORDER BY f.sale_date DESC, f.id DESC) AS rn
        FROM filtered f
        ORDER BY f.sale_date DESC, f.id DESC
        LIMIT ${query.pageSize} OFFSET ${offset}
      ),
      totals AS (
        SELECT count(*)::bigint AS total_count,
               COALESCE(SUM(f.total_amount), 0) AS sum_total,
               COALESCE(SUM(f.discount_amount), 0) AS sum_discount
        FROM filtered f
      )
      SELECT so.id, so.order_no AS "orderNo", so.customer_id AS "customerId",
             c.name AS "customerName", so.status::text AS status, so.settlement::text AS settlement,
             so.total_amount::text AS "totalAmount", so.tax_total::text AS "taxTotal",
             so.discount_amount::text AS "discountAmount", so.invoice_type::text AS "invoiceType",
             so.sale_date AS "saleDate", so.completed_at AS "completedAt",
             so.cancel_reason AS "cancelReason", so.remark,
             cr.name AS "creatorName", so.created_at AS "createdAt",
             so.updated_at AS "updatedAt", so.version,
             t.total_count AS "totalCount", t.sum_total::text AS "sumTotal",
             t.sum_discount::text AS "sumDiscount"
      FROM totals t
      LEFT JOIN page p ON TRUE
      LEFT JOIN sales_orders so ON so.id = p.id
      LEFT JOIN customers c ON c.id = so.customer_id
      LEFT JOIN users cr ON cr.id = so.creator_id
      ORDER BY p.rn
    `;
    const total = Number(rows[0]?.totalCount ?? 0);
    const list = rows
      .filter((row): row is SalePageRaw & { id: bigint } => row.id != null)
      .map((row) => saleHeadDto({
        id: row.id,
        orderNo: row.orderNo!,
        customerId: row.customerId,
        customer: row.customerName == null ? null : { name: row.customerName },
        status: row.status!,
        settlement: row.settlement!,
        totalAmount: row.totalAmount ?? '0',
        taxTotal: row.taxTotal ?? '0',
        discountAmount: row.discountAmount ?? '0',
        invoiceType: row.invoiceType ?? 'none',
        saleDate: row.saleDate!,
        completedAt: row.completedAt,
        cancelReason: row.cancelReason,
        remark: row.remark,
        creator: { name: row.creatorName! },
        createdAt: row.createdAt!,
        updatedAt: row.updatedAt!,
        version: row.version!,
      } as SaleHeadRow));
    return {
      list,
      total,
      totals: [
        { label: '单数', value: String(total) },
        { label: '应收', value: moneyText(dec(rows[0]?.sumTotal ?? '0')) },
        { label: '优惠', value: moneyText(dec(rows[0]?.sumDiscount ?? '0')) },
      ],
    };
  }

  async creatorOptions() {
    const rows = await this.prisma.salesOrder.findMany({
      distinct: ['creatorId'],
      select: { creator: { select: { id: true, name: true } } },
      orderBy: { creatorId: 'asc' },
    });
    return { list: rows.map((r) => ({ id: toWireId(r.creator.id), name: r.creator.name })) };
  }

  async detail(id: bigint, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const rows = await db.$queryRaw<SaleDetailRaw[]>`
      SELECT so.id, so.order_no AS "orderNo", so.customer_id AS "customerId",
             c.name AS "customerName", so.status::text AS status, so.settlement::text AS settlement,
             so.total_amount::text AS "totalAmount", so.tax_total::text AS "taxTotal",
             so.discount_amount::text AS "discountAmount", so.invoice_type::text AS "invoiceType",
             so.sale_date AS "saleDate", so.completed_at AS "completedAt",
             so.cancel_reason AS "cancelReason", so.remark,
             cr.name AS "creatorName", so.created_at AS "createdAt",
             so.updated_at AS "updatedAt", so.version,
             COALESCE(jsonb_agg(jsonb_build_object(
               'id', soi.id, 'productId', soi.product_id, 'productName', soi.product_name,
               'unitName', soi.unit_name, 'spec', soi.spec, 'brandName', soi.brand_name,
               'productCode', soi.product_code, 'searchText', soi.search_text,
               'qty', soi.qty::text,
               'preDiscountUnitPrice', soi.pre_discount_unit_price::text,
               'finalUnitPrice', soi.final_unit_price::text,
               'discountRate', soi.discount_rate, 'lineAmount', soi.line_amount::text,
               'taxRate', soi.tax_rate, 'taxAmount', soi.tax_amount::text, 'remark', soi.remark
             ) ORDER BY soi.id) FILTER (WHERE soi.id IS NOT NULL), '[]'::jsonb) AS items
      FROM sales_orders so
      LEFT JOIN customers c ON c.id = so.customer_id
      LEFT JOIN users cr ON cr.id = so.creator_id
      LEFT JOIN sales_order_items soi ON soi.sales_order_id = so.id
      WHERE so.id = ${id}
      GROUP BY so.id, c.name, cr.name
    `;
    const raw = rows[0];
    if (!raw) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    const row = {
      ...raw,
      customer: raw.customerName == null ? null : { name: raw.customerName },
      creator: { name: raw.creatorName },
    } as unknown as SaleDetailRow;
    const dto = saleToDto(row) as ReturnType<typeof saleToDto> & {
      invoiceSummary: { netAmount: string; taxAmount: string; amountWithTax: string };
    };
    dto.invoiceSummary = invoiceSummaryOf(
      row.items.map((i) => ({ amount: i.lineAmount, taxAmount: i.taxAmount, taxRate: i.taxRate })),
      row.discountAmount,
    );
    return dto;
  }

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
        productId: toWireId(r.product_id),
        unitPrice: moneyText(r.unit_price.toString()),
        qty: qtyText(r.qty.toString()),
        saleDate: formatDate(r.sale_date),
        orderNo: r.order_no,
      })),
    };
  }

  async invoiceSheet(id: number) {
    const rows = await this.prisma.$queryRaw<InvoiceSheetRow[]>`
      SELECT so.order_no AS "orderNo", so.status::text AS status,
             so.discount_amount::text AS "discountAmount", so.sale_date AS "saleDate",
             c.name AS "customerName", c.tax_no AS "taxNo", c.address,
             c.bank_name AS "bankName", c.bank_account AS "bankAccount",
             COALESCE(its.items, '[]'::jsonb) AS items
      FROM sales_orders so
      LEFT JOIN customers c ON c.id = so.customer_id
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object(
          'productName', soi.product_name, 'qty', soi.qty::text,
          'lineAmount', soi.line_amount::text, 'taxAmount', soi.tax_amount::text,
          'taxRate', soi.tax_rate::text
        ) ORDER BY soi.id) AS items
        FROM sales_order_items soi WHERE soi.sales_order_id = so.id
      ) its ON TRUE
      WHERE so.id = ${BigInt(id)}
    `;
    const row = rows[0];
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    if (!isCompletedSalesOrder(row.status)) {
      throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的销售单不可生成开票清单');
    }
    const ref = invoiceReference(
      row.items.map((i) => ({ amount: i.lineAmount, taxAmount: i.taxAmount, taxRate: Number(i.taxRate) })),
      row.discountAmount,
    );
    const detailLines = row.items.map((i, idx) => {
      const name = i.productName ?? '';
      const l = ref.lines[idx]!;
      const qty = String(Number(i.qty));
      return `${idx + 1}. ${name} ×${qty}  金额 ${l.net}  税率 ${Number(i.taxRate)}%  税额 ${l.tax}`;
    });
    const hasDiscount = dec(row.discountAmount).gt(0);
    const text = [
      `【开票清单】${row.orderNo} · ${formatDate(row.saleDate)}`,
      `抬头：${row.customerName ?? '散客'}`,
      `税号：${row.taxNo ?? '—'}`,
      `地址：${row.address ?? '—'}`,
      `开户行：${row.bankName ?? '—'}  账号：${row.bankAccount ?? '—'}`,
      '',
      '明细：',
      ...detailLines,
      '',
      hasDiscount ? `整单优惠 −${moneyText(row.discountAmount)}（已按行价税占比摊入上方净额）` : '',
      `合计：净额 ${ref.net}  税额 ${ref.tax}  价税合计 ${ref.gross}`,
      '注：净额/税额按行折算后合计，与单据应收一分不差。',
    ]
      .filter((x) => x !== '')
      .join('\n');
    return { text };
  }
}
