import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR, type SaleReturnListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { moneyText } from '../../../common/utils/money.js';
import { dateColumnWindow } from '../../../common/utils/date-window.js';
import {
  type KeywordUnit,
  phraseMatchSql,
  planKeyword,
  productBrandPhraseMatch,
  resolveKeywordBrandIds,
  unitNeedles,
} from '../../../common/utils/brand-keyword.js';
import { returnInclude, saleReturnToDto } from './sale-return-dto.js';

/**
 * 退货查询侧（2026-10-24 从 sale-return.service 拆出，纯读零事务）：退货列表
 * （整单全文检索两段式反查/极宽词降级）、详情、经办人选项。写路径（create/update
 * 冲正重出/cancel/markPrinted）仍在 SaleReturnService。
 */
@Injectable()
export class SaleReturnQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: SaleReturnListQuery) {
    // salesOrderId 精确（超退追溯）+ 折叠区结构化筛选（客户精确/经办人/打印状态）——AND
    // 组合；退货日期窗（returnDate 是 @db.Date 纯日期列与销售 saleDate 同口径）
    const returnDateRange = dateColumnWindow(query.dateFrom, query.dateTo);
    const base = {
      ...(query.salesOrderId != null ? { salesOrderId: BigInt(query.salesOrderId) } : {}),
      ...(query.customerId != null ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.operatorId != null ? { operatorId: BigInt(query.operatorId) } : {}),
      ...(query.printed != null ? { printed: query.printed } : {}),
      ...(query.hideCancelled ? { status: { not: 'cancelled' as const } } : {}),
      ...(returnDateRange ? { returnDate: returnDateRange } : {}),
    };
    // 整单全文检索（2026-10-10 对齐销售列表）：空格分词多词 AND，每词命中 = 单头
    //（退货单号/客户/原销售单号）OR 明细（行级 searchText 当时形态 + 档案 searchText
    // 现在形态，含拼音首字母）——同单全词满足（跨词可跨行）。明细维度走两段式反查拿
    // 词命中单 id 集（IN 形状吃 trgm GIN）；极宽词降级 Prisma some 形状（慢而正确）
    const keyword = query.keyword?.trim() ?? '';
    if (!keyword) return this.fetchPage(base, query, []);
    const plan = planKeyword(keyword);
    if (plan.precise.length > 0) {
      const precise = await this.fetchPage(base, query, plan.precise);
      if (precise.total > 0) return precise;
      // 分词后为空（纯符号输入）：回退阶段无词可匹配，放行等于"不过滤"（2026-11-01 统一口径）。
      if (plan.fallback.length === 0) return precise;
    }
    return this.fetchPage(base, query, plan.fallback);
  }

  // 按匹配单元取一页：单元 = 精确阶段的一段或回退阶段的一个词（构造见 brand-keyword）
  private async fetchPage(
    base: Prisma.SaleReturnOrderWhereInput,
    query: SaleReturnListQuery,
    units: KeywordUnit[],
  ) {
    let where: Prisma.SaleReturnOrderWhereInput = base;
    if (units.length > 0) {
      // 品牌两段式（方案 A）：先把全部 needle 批量解析成 needle→brandIds 映射（单查询）
      const brandIdsByNeedle = await resolveKeywordBrandIds(this.prisma, units.flatMap(unitNeedles));
      const perUnit = await Promise.all(
        units.map(async (unit) => {
          const brandIds = [...new Set(unitNeedles(unit).flatMap((n) => brandIdsByNeedle.get(n) ?? []))];
          const headerArm: Prisma.SaleReturnOrderWhereInput = {
            OR: [
              // 单元已归一（小写），单头字段存原大小写（TH…）——contains 必须 insensitive
              // （形态归一后的跨形态比较要显式声明，坑 55 同族）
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
      // 表尾合计（当前筛选全量，非当前页）：单数 / 退款金额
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

  /** 商品关键词反查（两段式第一段，与销售列表同构）：单词语义 UNION(行级支, 档案支)——
   *  每支单字段 LIKE 才能吃 trgm GIN。档案支品牌由第 1 段 brandIds 以 brand_id ∈ 收口
   *  （方案 A：品牌不进 products.search_text，见 brand-keyword.ts）。
   *  返回 null = 命中单过多（IN 列表失真），调用方降级 */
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

  /** 降级路径（极宽词）：Prisma some 形状，同行逐单元跨路 OR——语义与反查版一致仅收窄到
   *  同行（退化场景差异可忽略），慢而正确。品牌支同样按 brand_id ∈ 命中集合收口 */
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

  async detail(id: number) {
    const row = await this.prisma.saleReturnOrder.findUnique({
      where: { id: BigInt(id) },
      include: returnInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
    return saleReturnToDto(row);
  }

  /** 退货经办人选项（筛选用，2026-10-09）：退货单经办人去重——数据来自单据本身，
   *  无需系统用户管理权限，且天然只列真正办过退货的人（与销售 creator-options 同模式） */
  async operatorOptions() {
    const rows = await this.prisma.saleReturnOrder.findMany({
      distinct: ['operatorId'],
      select: { operator: { select: { id: true, name: true } } },
      orderBy: { operatorId: 'asc' },
    });
    return { list: rows.map((r) => ({ id: Number(r.operator.id), name: r.operator.name })) };
  }
}
