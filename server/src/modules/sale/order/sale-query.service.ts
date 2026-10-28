import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR, type SaleLastPriceQuery, type SalesListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec, moneyText, qtyText, invoiceReference } from '../../../common/utils/money.js';
import { formatDate } from '../../../common/utils/date.js';
import { dateColumnWindow } from '../../../common/utils/date-window.js';
import { splitKeywords } from '../../../common/utils/search-text.js';
import {
  keywordWordSql,
  productBrandWordMatch,
  resolveKeywordBrandIds,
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
    // 全文检索（2026-10-08 定稿：融合商品维度，原 keyword + productKeyword 双框并一）：
    // 空格分词多词 AND，每词命中 = 单头（单号/客户名）OR 明细（行级/档案
    // searchText）——同单全词满足（跨词可跨行，"客户名 商品"交叉检索自然成立）。
    // 明细维度走两段式反查拿词命中单 id 集（IN 形状吃 trgm GIN）；极宽词降级
    // Prisma some 形状（慢而正确）。纯符号输入分词为空 = 不约束
    let where: Prisma.SalesOrderWhereInput = base;
    const words = query.keyword?.trim() ? splitKeywords(query.keyword) : [];
    if (words.length > 0) {
      // 品牌两段式（方案 A）：先把全部词批量解析成 word→brandIds 映射（单查询），再逐词收口
      const brandIdsByWord = await resolveKeywordBrandIds(this.prisma, words);
      const perWord = await Promise.all(
        words.map(async (w) => {
          // 档案支用 brand_id ∈ 命中集合收口（无命中 = 退化纯 LIKE）
          const brandIds = brandIdsByWord.get(w) ?? [];
          const headerArm: Prisma.SalesOrderWhereInput = {
            OR: [
              // 词经 splitKeywords 已统一小写，单头字段存原大小写（XS…）——contains
              // 必须 insensitive（坑 55 同族：形态归一后的跨形态比较要显式声明）
              { orderNo: { contains: w, mode: 'insensitive' } },
              { customer: { name: { contains: w, mode: 'insensitive' } } },
            ],
          };
          const ids = await this.productOrderIds(w, brandIds);
          const itemArm: Prisma.SalesOrderWhereInput =
            ids === null ? this.productFallbackWhere(w, brandIds) : { id: { in: ids } };
          return { OR: [headerArm, itemArm] } satisfies Prisma.SalesOrderWhereInput;
        }),
      );
      where = { AND: [base, ...perWord] };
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

  /** 商品关键词反查（两段式第一段）：单词语义 UNION(行级支, 档案支)——每支单字段 LIKE
   *  才能吃 trgm GIN（基准实测 100 万行窄词 8ms vs Prisma items.some 跨表 OR ~142ms 废索引）。
   *  档案支 = 现在形态（名称/编码/规格/别名 + 品牌）：品牌不进 products.search_text（方案 A），
   *  由第 1 段解析出的 brandIds 以 brand_id ∈ 收口（keywordWordSql）。词经 splitKeywords 归一
   *  （符号已除，无 LIKE 通配注入）。返回 null = 命中单过多（IN 列表失真），调用方降级。 */
  private async productOrderIds(word: string, brandIds: bigint[]): Promise<bigint[] | null> {
    const TOO_MANY = 20000;
    const like = `%${word}%`;
    const rows = await this.prisma.$queryRaw<{ id: bigint }[]>(
      Prisma.sql`SELECT DISTINCT sales_order_id AS id FROM (
        SELECT sales_order_id FROM sales_order_items WHERE search_text LIKE ${like}
        UNION
        SELECT i.sales_order_id FROM sales_order_items i
        JOIN products p ON p.id = i.product_id WHERE ${keywordWordSql('p', word, brandIds)}
      ) t`,
    );
    return rows.length > TOO_MANY ? null : rows.map((r) => r.id);
  }

  /** 降级路径（极宽词）：Prisma some 形状，同行逐词跨路 OR——语义与反查版一致仅收窄到
   *  同行（退化场景差异可忽略），慢而正确。品牌支同样按 brand_id ∈ 命中集合收口 */
  private productFallbackWhere(word: string, brandIds: bigint[]): Prisma.SalesOrderWhereInput {
    const productMatch = productBrandWordMatch(word, brandIds);
    return {
      items: {
        some: {
          OR: [{ searchText: { contains: word } }, { product: productMatch }],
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
