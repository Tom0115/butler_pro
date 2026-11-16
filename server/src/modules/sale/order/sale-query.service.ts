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
  listPrice: string | null;
  purchasePrice: string | null;
  unitPrice: string;
  discountRate: string | number;
  amount: string;
  taxRate: string | number;
  taxAmount: string;
  remark: string | null;
  currentName: string | null;
  currentCode: string | null;
  currentSpec: string | null;
  currentUnitName: string | null;
  currentBrandName: string | null;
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
  returnedQty: string;
  items: SaleDetailItemRaw[];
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
             so.updated_at AS "updatedAt", so.version, rr.returned_qty AS "returnedQty",
             COALESCE(jsonb_agg(jsonb_build_object(
               'id', soi.id, 'productId', soi.product_id, 'productName', soi.product_name,
               'unitName', soi.unit_name, 'spec', soi.spec, 'brandName', soi.brand_name,
               'productCode', soi.product_code, 'searchText', soi.search_text,
               'qty', soi.qty::text, 'listPrice', soi.list_price::text,
               'purchasePrice', soi.purchase_price::text, 'unitPrice', soi.unit_price::text,
               'discountRate', soi.discount_rate, 'amount', soi.amount::text,
               'taxRate', soi.tax_rate, 'taxAmount', soi.tax_amount::text, 'remark', soi.remark,
               'currentName', p.name, 'currentCode', p.code, 'currentSpec', p.spec,
               'currentUnitName', pu.name, 'currentBrandName', pb.name
             ) ORDER BY soi.id) FILTER (WHERE soi.id IS NOT NULL), '[]'::jsonb) AS items
      FROM sales_orders so
      LEFT JOIN customers c ON c.id = so.customer_id
      LEFT JOIN users cr ON cr.id = so.creator_id
      LEFT JOIN sales_order_items soi ON soi.sales_order_id = so.id
      LEFT JOIN products p ON p.id = soi.product_id
      LEFT JOIN units pu ON pu.id = p.unit_id
      LEFT JOIN brands pb ON pb.id = p.brand_id
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(sri.qty), 0)::text AS returned_qty
        FROM sale_return_items sri
        JOIN sale_return_orders sro ON sro.id = sri.return_order_id
        WHERE sro.sales_order_id = so.id AND sro.status = 'completed'::"SaleReturnStatus"
          AND sri.product_id IS NOT NULL
      ) rr ON TRUE
      WHERE so.id = ${id}
      GROUP BY so.id, c.name, cr.name, rr.returned_qty
    `;
    const raw = rows[0];
    if (!raw) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    const items = raw.items.map((i) => ({
      ...i,
      product: i.productId == null ? null : {
        name: i.currentName,
        code: i.currentCode,
        spec: i.currentSpec,
        unit: i.currentUnitName == null ? null : { name: i.currentUnitName },
        brand: i.currentBrandName == null ? null : { name: i.currentBrandName },
      },
    }));
    const row = {
      ...raw,
      customer: raw.customerName == null ? null : { name: raw.customerName },
      creator: { name: raw.creatorName },
      items,
    } as unknown as SaleDetailRow;
    const dto = saleToDto(row) as ReturnType<typeof saleToDto> & {
      returnedQty: string;
      invoiceSummary: { netAmount: string; taxAmount: string; amountWithTax: string };
    };
    dto.returnedQty = qtyText(raw.returnedQty);
    dto.invoiceSummary = invoiceSummaryOf(row.items, row.discountAmount);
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
    const row = await this.prisma.salesOrder.findUnique({
      where: { id: BigInt(id) },
      include: {
        customer: { select: { name: true, taxNo: true, address: true, bankName: true, bankAccount: true } },
        items: { include: { product: { select: { name: true } } }, orderBy: { id: 'asc' } },
      },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    if (!isCompletedSalesOrder(row.status)) {
      throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的销售单不可生成开票清单');
    }
    const ref = invoiceReference(
      row.items.map((i) => ({ amount: i.amount, taxAmount: i.taxAmount, taxRate: i.taxRate.toNumber() })),
      row.discountAmount,
    );
    const c = row.customer;
    const detailLines = row.items.map((i, idx) => {
      const name = i.productId != null ? (i.product?.name ?? '') : (i.productName ?? '');
      const l = ref.lines[idx]!;
      const qty = String(Number(i.qty.toString()));
      return `${idx + 1}. ${name} ×${qty}  金额 ${l.net}  税率 ${i.taxRate.toNumber()}%  税额 ${l.tax}`;
    });
    const hasDiscount = dec(row.discountAmount).gt(0);
    const text = [
      `【开票清单】${row.orderNo} · ${formatDate(row.saleDate)}`,
      `抬头：${c?.name ?? '散客'}`,
      `税号：${c?.taxNo ?? '—'}`,
      `地址：${c?.address ?? '—'}`,
      `开户行：${c?.bankName ?? '—'}  账号：${c?.bankAccount ?? '—'}`,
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
