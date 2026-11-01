import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR, type SaleLastPriceQuery, type SalesListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec, moneyText, qtyText, invoiceReference } from '../../../common/utils/money.js';
import { formatDate } from '../../../common/utils/date.js';
import { dateColumnWindow } from '../../../common/utils/date-window.js';
import {
  type KeywordUnit,
  phraseMatchSql,
  planKeyword,
  productBrandPhraseMatch,
  resolveKeywordBrandIds,
  unitNeedles,
} from '../../../common/utils/brand-keyword.js';
import { lastPriceRowsSql } from '../rules/sale-last-price.js';
import { invoiceSummaryOf, saleToDto, saleHeadDto } from './sale-dto.js';

/**
 * 销售查询侧（2026-10-24 从 sale.service 拆出，纯读零事务）：列表（全文检索两段式
 * 反查）、详情、开单人选项、最近成交价、开票清单文本。写路径（开单/编辑冲正/作废/
 * 开票标记/打印回写）仍在 SaleService——读写分离后主 service 专注事务编排。
 */
@Injectable()
export class SaleQueryService {
  constructor(private readonly prisma: PrismaService) {}

  // 筛选项由列表/明细汇总共用（hideCancelled 仅在未显式筛状态时生效；明细汇总的
  // 契约继承 ListQuery 仅去分页，开票筛选同样可用）
  private listWhere(query: SalesListQuery) {
    // 销售日期窗口（saleDate 是 @db.Date 纯日期列 → dateColumnWindow 闭区间）
    const saleDateRange = dateColumnWindow(query.dateFrom, query.dateTo);
    return {
      ...(query.status ? { status: query.status } : {}),
      ...(query.hideCancelled && !query.status ? { status: { not: 'cancelled' as const } } : {}),
      ...(saleDateRange ? { saleDate: saleDateRange } : {}),
      ...(query.customerId != null ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.creatorId != null ? { creatorId: BigInt(query.creatorId) } : {}),
      // 开票标记筛选（2026-10-08 标记终版）：内部 invoice_type 列即布尔位
      ...(query.invoiceStatus === 'none'
        ? { invoiceType: 'none' as const }
        : query.invoiceStatus === 'invoiced'
          ? { invoiceType: { not: 'none' as const } }
          : {}),
      // 打印状态（送货单"未打印"清单，2026-10-07）
      ...(query.printed != null ? { printed: query.printed } : {}),
    };
  }

  async list(query: SalesListQuery) {
    const base = this.listWhere(query);
    // 全文检索（2026-11-01 两阶段，与商品/库存/退货同一口径）：先按"段"精确匹配——`k-1`
    // 只认 `%k-1%`/`%k1%`，不拆成 k 和 1；精确阶段零命中才退回空格分词多词 AND 的老口径
    // （保召回）。每段/每词命中 = 单头（单号/客户名）OR 明细（行级/档案 searchText），
    // 同单全段满足、跨段可跨行（"客户名 商品"交叉检索自然成立）。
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
    base: Prisma.SalesOrderWhereInput,
    query: SalesListQuery,
    units: KeywordUnit[],
  ) {
    let where: Prisma.SalesOrderWhereInput = base;
    if (units.length > 0) {
      // 品牌两段式（方案 A）：先把全部 needle 批量解析成 needle→brandIds 映射（单查询），再逐单元收口
      const brandIdsByNeedle = await resolveKeywordBrandIds(this.prisma, units.flatMap(unitNeedles));
      const perUnit = await Promise.all(
        units.map(async (unit) => {
          // 档案支用 brand_id ∈ 命中集合收口（无命中 = 退化纯 LIKE）
          const brandIds = [...new Set(unitNeedles(unit).flatMap((n) => brandIdsByNeedle.get(n) ?? []))];
          const headerArm: Prisma.SalesOrderWhereInput = {
            OR: [
              // 单元已归一（小写），单头字段存原大小写（XS…）——contains 必须 insensitive
              // （坑 55 同族：形态归一后的跨形态比较要显式声明）
              { orderNo: { contains: unit.raw, mode: 'insensitive' } },
              { customer: { name: { contains: unit.raw, mode: 'insensitive' } } },
            ],
          };
          const ids = await this.productOrderIds(unit, brandIds);
          const itemArm: Prisma.SalesOrderWhereInput =
            ids === null ? this.productFallbackWhere(unit, brandIds) : { id: { in: ids } };
          return { OR: [headerArm, itemArm] } satisfies Prisma.SalesOrderWhereInput;
        }),
      );
      where = { AND: [base, ...perUnit] };
    }
    const [rows, total, agg] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where,
        include: { customer: { select: { name: true } }, creator: { select: { name: true } } },
        orderBy: [{ saleDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.salesOrder.count({ where }),
      // 合计（当前筛选全量，非当前页）：应收 + 优惠一次聚合；折前 ≡ 应收 + 优惠
      // 恒等式冗余不单列；单数即 total——对账结论区自含，不依赖分页器元数据
      this.prisma.salesOrder.aggregate({ _sum: { totalAmount: true, discountAmount: true }, where }),
    ]);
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

  /** 商品关键词反查（两段式第一段）：单段语义 UNION(行级支, 档案支)——每支单字段 LIKE
   *  才能吃 trgm GIN（基准实测 100 万行窄词 8ms vs Prisma items.some 跨表 OR ~142ms 废索引）。
   *  unit 是精确阶段的一段（raw/compact 两形态）或回退阶段的一个词，两种形态都在同一列上
   *  LIKE（phraseMatchSql）；行级支查条目表自己的 search_text 快照，品牌支只挂在档案侧。
   *  返回 null = 命中单过多（IN 列表失真），调用方降级。 */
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

  /** 降级路径（极宽词）：Prisma some 形状，同行逐单元跨路 OR——语义与反查版一致仅收窄到
   *  同行（退化场景差异可忽略），慢而正确。品牌支同样按 brand_id ∈ 命中集合收口 */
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

  /** 开单人选项（业务员筛选，2026-10-06 筛选定稿）：销售单创建者去重——数据来自单据
   *  本身（distinct creatorId），无需系统用户管理权限，且天然只列真正开过单的人 */
  async creatorOptions() {
    const rows = await this.prisma.salesOrder.findMany({
      distinct: ['creatorId'],
      select: { creator: { select: { id: true, name: true } } },
      orderBy: { creatorId: 'asc' },
    });
    return { list: rows.map((r) => ({ id: Number(r.creator.id), name: r.creator.name })) };
  }

  async detail(id: number) {
    const row = await this.prisma.salesOrder.findUnique({
      where: { id: BigInt(id) },
      include: {
        customer: { select: { name: true } },
        creator: { select: { name: true } },
        items: {
          include: {
            product: { include: { unit: { select: { name: true } }, brand: { select: { name: true } } } },
          },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    // 已退数量（C6：原单不改状态，"本单已退 X 件"由退货单按商品聚合；仅计有效单；
    // 自定义行 productId 空——只退钱不动库存，不计件）
    const agg = await this.prisma.saleReturnItem.aggregate({
      where: {
        returnOrder: { salesOrderId: BigInt(id), status: 'completed' },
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

  /**
   * 最近成交价参考（开单单价格下拉，3.2）：客户×商品集 → 每品最近一行成交。
   * 口径与性能锚点见 sale-last-price.ts 头注释（仅 completed、明细行倒序、折后价）；
   * 格式化在服务端完成（铁律 11 / money 口径），前端纯展示。
   */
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
        productId: Number(r.product_id),
        unitPrice: moneyText(r.unit_price.toString()),
        qty: qtyText(r.qty.toString()),
        saleDate: formatDate(r.sale_date),
        orderNo: r.order_no,
      })),
    };
  }

  /** 开票清单（C8）：服务端组交接文本发会计——抬头四要素（客户档案）+ 明细行净额折算
   *  （整单优惠按行价税占比摊、行内倒挤，与 detail invoiceSummary 同源）+ 合计核对行。
   *  格式化在服务端完成（铁律 11 同哲学），前端只负责复制粘贴；税额 0 行税率显示 0% */
  async invoiceSheet(id: number) {
    const row = await this.prisma.salesOrder.findUnique({
      where: { id: BigInt(id) },
      include: {
        customer: { select: { name: true, taxNo: true, address: true, bankName: true, bankAccount: true } },
        items: { include: { product: { select: { name: true } } }, orderBy: { id: 'asc' } },
      },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    const ref = invoiceReference(
      row.items.map((i) => ({ amount: i.amount, taxAmount: i.taxAmount, taxRate: i.taxRate.toNumber() })),
      row.discountAmount,
    );
    const c = row.customer;
    const detailLines = row.items.map((i, idx) => {
      const name = i.productId != null ? (i.product?.name ?? '') : (i.productName ?? '');
      const l = ref.lines[idx]!;
      const qty = String(Number(i.qty.toString())); // canonical 两位 → 最简（20.00 → 20）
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
