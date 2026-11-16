import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { ERR, type SaleLastPriceQuery, type SalesListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec, moneyText, qtyText, invoiceReference } from '../../../common/utils/money.js';
import { formatDate } from '../../../common/utils/date.js';
import { dateColumnWindow } from '../../../common/utils/date-window.js';
import { planKeyword, unitNeedles, type KeywordUnit } from '../../../common/utils/search-text.js';
import {
  phraseMatchSql,
  productBrandPhraseMatch,
  resolveKeywordBrandIds,
} from '../../../common/utils/brand-keyword.js';
import { lastPriceRowsSql } from '../rules/sale-last-price.js';
import { invoiceSummaryOf, saleToDto, saleHeadDto, type SaleDetailRow } from './sale-dto.js';
import { isCompletedSalesOrder } from './sale-status.js';

@Injectable()
export class SaleQueryService {
  constructor(private readonly prisma: PrismaService) {}

  private listWhere(query: SalesListQuery) {

    const saleDateRange = dateColumnWindow(query.dateFrom, query.dateTo);
    return {
      ...(query.status ? { status: query.status } : {}),
      ...(query.hideCancelled && !query.status ? { status: { not: 'cancelled' as const } } : {}),
      ...(saleDateRange ? { saleDate: saleDateRange } : {}),
      ...(query.customerId != null ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.creatorId != null ? { creatorId: BigInt(query.creatorId) } : {}),

      ...(query.invoiceStatus === 'none'
        ? { invoiceType: 'none' as const }
        : query.invoiceStatus === 'invoiced'
          ? { invoiceType: { not: 'none' as const } }
          : {}),
    };
  }

  async list(query: SalesListQuery) {
    const base = this.listWhere(query);

    const keyword = query.keyword?.trim() ?? '';
    if (!keyword) return this.fetchPage(base, query, []);
    const plan = planKeyword(keyword);
    if (plan.precise.length > 0) {
      const precise = await this.fetchPage(base, query, plan.precise);
      if (precise.total > 0) return precise;

      if (plan.fallback.length === 0) return precise;
    }
    return this.fetchPage(base, query, plan.fallback);
  }

  private async fetchPage(
    base: Prisma.SalesOrderWhereInput,
    query: SalesListQuery,
    units: KeywordUnit[],
  ) {
    let where: Prisma.SalesOrderWhereInput = base;
    if (units.length > 0) {

      const brandIdsByNeedle = await resolveKeywordBrandIds(this.prisma, units.flatMap(unitNeedles));
      const perUnit: Prisma.SalesOrderWhereInput[] = [];
      for (const unit of units) {
        const brandIds = [...new Set(unitNeedles(unit).flatMap((n) => brandIdsByNeedle.get(n) ?? []))];
        const headerArm: Prisma.SalesOrderWhereInput = {
          OR: [
            { orderNo: { contains: unit.raw, mode: 'insensitive' } },
            { customer: { name: { contains: unit.raw, mode: 'insensitive' } } },
          ],
        };
        const ids = await this.productOrderIds(unit, brandIds);
        const itemArm: Prisma.SalesOrderWhereInput =
          ids === null ? this.productFallbackWhere(unit, brandIds) : { id: { in: ids } };
        perUnit.push({ OR: [headerArm, itemArm] });
      }
      where = { AND: [base, ...perUnit] };
    }
    const rows = await this.prisma.salesOrder.findMany({
      where,
      include: { customer: { select: { name: true } }, creator: { select: { name: true } } },
      orderBy: [{ saleDate: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    });
    const total = await this.prisma.salesOrder.count({ where });
    const agg = await this.prisma.salesOrder.aggregate({
      _sum: { totalAmount: true, discountAmount: true },
      where,
    });
    return {
      list: rows.map((r) => ({ ...saleHeadDto(r), items: undefined })),
      total,
      totals: [
        { label: '单数', value: String(total) },
        { label: '应收', value: moneyText(dec(agg._sum.totalAmount ?? '0')) },
        { label: '优惠', value: moneyText(dec(agg._sum.discountAmount ?? '0')) },
      ],
    };
  }

  private async productOrderIds(unit: KeywordUnit, brandIds: bigint[]): Promise<bigint[] | null> {
    const TOO_MANY = 20000;
    const rows = await this.prisma.$queryRaw<{ id: bigint }[]>(
      Prisma.sql`SELECT DISTINCT sales_order_id AS id FROM (
        SELECT sales_order_id FROM sales_order_items WHERE ${phraseMatchSql('sales_order_items', unit, [])}
        UNION
        SELECT i.sales_order_id FROM sales_order_items i
        JOIN products p ON p.id = i.product_id WHERE ${phraseMatchSql('p', unit, brandIds)}
      ) t`,
    );
    return rows.length > TOO_MANY ? null : rows.map((r) => r.id);
  }

  private productFallbackWhere(unit: KeywordUnit, brandIds: bigint[]): Prisma.SalesOrderWhereInput {
    const itemParts: Prisma.SalesOrderItemWhereInput[] = unitNeedles(unit).map((n) => ({
      searchText: { contains: n },
    }));
    return {
      items: {
        some: {
          OR: [...itemParts, { product: productBrandPhraseMatch(unit, brandIds) }],
        },
      },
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
    const head = await db.salesOrder.findUnique({
      where: { id },
      include: {
        customer: { select: { name: true } },
        creator: { select: { name: true } },
      },
    });
    if (!head) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');

    const items = await db.salesOrderItem.findMany({
      where: { salesOrderId: id },
      orderBy: { id: 'asc' },
    });
    const productIds = [
      ...new Set(items.map((i) => i.productId).filter((x): x is bigint => x != null)),
    ];
    const products = productIds.length
      ? await db.product.findMany({
          where: { id: { in: productIds } },
          include: { unit: { select: { name: true } }, brand: { select: { name: true } } },
        })
      : [];
    const productById = new Map(products.map((p) => [p.id.toString(), p]));
    const row = {
      ...head,
      items: items.map((i) => ({
        ...i,
        product: i.productId != null ? (productById.get(i.productId.toString()) ?? null) : null,
      })),
    } as unknown as SaleDetailRow;

    const agg = await db.saleReturnItem.aggregate({
      where: {
        returnOrder: { salesOrderId: id, status: 'completed' },
        productId: { not: null },
      },
      _sum: { qty: true },
    });
    const dto = saleToDto(row) as ReturnType<typeof saleToDto> & {
      returnedQty: string;
      invoiceSummary: { netAmount: string; taxAmount: string; amountWithTax: string };
    };
    dto.returnedQty = qtyText(agg._sum.qty ?? '0');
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
