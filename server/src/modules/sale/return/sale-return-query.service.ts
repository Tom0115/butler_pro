import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { ERR, type SaleReturnListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { moneyText } from '../../../common/utils/money.js';
import { dateColumnWindow } from '../../../common/utils/date-window.js';
import { planKeyword, unitNeedles, type KeywordUnit } from '../../../common/utils/search-text.js';
import {
  phraseMatchSql,
  productBrandPhraseMatch,
  resolveKeywordBrandIds,
} from '../../../common/utils/brand-keyword.js';
import { returnInclude, saleReturnToDto } from './sale-return-dto.js';

@Injectable()
export class SaleReturnQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: SaleReturnListQuery) {

    const returnDateRange = dateColumnWindow(query.dateFrom, query.dateTo);
    const base = {
      ...(query.salesOrderId != null ? { salesOrderId: BigInt(query.salesOrderId) } : {}),
      ...(query.customerId != null ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.operatorId != null ? { operatorId: BigInt(query.operatorId) } : {}),
      ...(query.printed != null ? { printed: query.printed } : {}),
      ...(query.hideCancelled ? { status: { not: 'cancelled' as const } } : {}),
      ...(returnDateRange ? { returnDate: returnDateRange } : {}),
    };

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
    base: Prisma.SaleReturnOrderWhereInput,
    query: SaleReturnListQuery,
    units: KeywordUnit[],
  ) {
    let where: Prisma.SaleReturnOrderWhereInput = base;
    if (units.length > 0) {

      const brandIdsByNeedle = await resolveKeywordBrandIds(this.prisma, units.flatMap(unitNeedles));
      const perUnit = await Promise.all(
        units.map(async (unit) => {
          const brandIds = [...new Set(unitNeedles(unit).flatMap((n) => brandIdsByNeedle.get(n) ?? []))];
          const headerArm: Prisma.SaleReturnOrderWhereInput = {
            OR: [

              { returnNo: { contains: unit.raw, mode: 'insensitive' } },
              { customer: { name: { contains: unit.raw, mode: 'insensitive' } } },
              { salesOrder: { orderNo: { contains: unit.raw, mode: 'insensitive' } } },
            ],
          };
          const ids = await this.productReturnIds(unit, brandIds);
          const itemArm: Prisma.SaleReturnOrderWhereInput =
            ids === null ? this.productFallbackWhere(unit, brandIds) : { id: { in: ids } };
          return { OR: [headerArm, itemArm] } satisfies Prisma.SaleReturnOrderWhereInput;
        }),
      );
      where = { AND: [base, ...perUnit] };
    }
    const [rows, total, agg] = await Promise.all([
      this.prisma.saleReturnOrder.findMany({
        where,
        include: returnInclude,
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.saleReturnOrder.count({ where }),

      this.prisma.saleReturnOrder.aggregate({ where, _sum: { returnAmount: true } }),
    ]);
    return {
      list: rows.map((r) => saleReturnToDto(r)),
      total,
      totals: [
        { label: '单数', value: String(total) },
        { label: '退款金额', value: moneyText(agg._sum.returnAmount ?? '0') },
      ],
    };
  }

  private async productReturnIds(unit: KeywordUnit, brandIds: bigint[]): Promise<bigint[] | null> {
    const TOO_MANY = 20000;
    const rows = await this.prisma.$queryRaw<{ id: bigint }[]>(
      Prisma.sql`SELECT DISTINCT return_order_id AS id FROM (
        SELECT return_order_id FROM sale_return_items WHERE ${phraseMatchSql('sale_return_items', unit, [])}
        UNION
        SELECT i.return_order_id FROM sale_return_items i
        JOIN products p ON p.id = i.product_id WHERE ${phraseMatchSql('p', unit, brandIds)}
      ) t`,
    );
    return rows.length > TOO_MANY ? null : rows.map((r) => r.id);
  }

  private productFallbackWhere(unit: KeywordUnit, brandIds: bigint[]): Prisma.SaleReturnOrderWhereInput {
    const itemParts: Prisma.SaleReturnItemWhereInput[] = unitNeedles(unit).map((n) => ({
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

  async detail(
    id: bigint,
    db: Pick<Prisma.TransactionClient, 'saleReturnOrder'> = this.prisma,
  ) {
    const row = await db.saleReturnOrder.findUnique({
      where: { id },
      include: returnInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
    return saleReturnToDto(row);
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
