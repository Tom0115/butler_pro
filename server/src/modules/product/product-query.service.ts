import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import { ERR, INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import type {
  ProductDuplicateCheckDto,
  ProductDuplicateCheckResult,
  ProductDto,
  ProductListQuery,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { collectDescendantIds } from '../../common/utils/category-descendants.js';
import { formatDateTime } from '../../common/utils/date.js';
import { hasPermission, type JwtUserPayload } from '../auth/auth.decorators.js';
import { moneyText } from '../../common/utils/money.js';
import { splitKeywords } from './search-text.js';
import { relevanceOrderSql } from './product-search-rank.js';
import { findDuplicates } from './product-duplicate.js';
import { maxNumericCode } from './product-code.js';
import { toProductDto } from './product-dto.js';

/**
 * 商品读侧用例（REQUIREMENTS 5.4）：列表 / 关键词搜索 / 详情 / 下一编码 / 建档防重检查。
 * 写侧（建档/编辑/删除/改价）在 ProductService；读写按复杂度源切分——
 * 搜索的 raw SQL + 相关性排序是独立复杂度，防重与详情为纯只读用例，归查询服务。
 */
@Injectable()
export class ProductQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ProductListQuery, operator: JwtUserPayload) {
    const canSeeCost = hasPermission(operator, 'product.cost');
    const categoryIds = await this.resolveCategoryIds(query);

    if (query.keywords?.trim()) {
      return this.searchWithOrder({ ...query, keywords: query.keywords }, categoryIds, canSeeCost);
    }

    const where = this.buildFilterWhere(query, categoryIds);
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: {
          category: { select: { name: true } },
          brand: { select: { name: true } },
          unit: { select: { name: true } },
          inventory: { select: { qty: true } },
          defaultSupplier: { select: { name: true } },
        },
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.product.count({ where }),
    ]);
    return {
      list: rows.map((r) => toProductDto(r, canSeeCost)),
      total,
    };
  }

  // ---------------- 过滤构造（list 两条查询路径的共享私有件） ----------------

  /** 分类筛选：未分类优先；选中分类时连带全部子孙（多级树，内存 BFS） */
  private async resolveCategoryIds(
    query: Pick<ProductListQuery, 'categoryId' | 'uncategorized'>,
  ): Promise<bigint[] | undefined> {
    if (!query.uncategorized && query.categoryId != null) {
      const rows = await this.prisma.category.findMany({ select: { id: true, parentId: true } });
      return collectDescendantIds(rows, BigInt(query.categoryId));
    }
    return undefined;
  }

  /** 非关键词路径的 Prisma where（状态/品牌/库存/分类） */
  private buildFilterWhere(
    query: Omit<ProductListQuery, 'page' | 'pageSize' | 'keywords'>,
    categoryIds: bigint[] | undefined,
  ): Prisma.ProductWhereInput {
    const uncategorized = query.uncategorized === true;
    return {
      ...(query.status ? { status: query.status } : {}),
      ...(query.brandId != null ? { brandId: BigInt(query.brandId) } : {}),
      // 库存过滤（有库存 = qty > 0；零库存 = 无库存记录或 qty ≤ 0，负库存已被 B1 拦截、常态为 0）
      ...(query.stock === 'in' ? { inventory: { qty: { gt: 0 } } } : {}),
      ...(query.stock === 'zero'
        ? { OR: [{ inventory: null }, { inventory: { qty: { lte: 0 } } }] }
        : {}),
      ...(uncategorized ? { categoryId: null } : {}),
      ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
    };
  }

  /** 关键词路径的 SQL 条件（不含排序——排序只属于列表展示，范围圈定无排序语义） */
  private buildKeywordsWhere(
    query: Omit<ProductListQuery, 'page' | 'pageSize'> & { keywords: string },
    categoryIds: bigint[] | undefined,
  ): Prisma.Sql {
    const words = splitKeywords(query.keywords);
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.status) conditions.push(Prisma.sql`status::text = ${query.status}`);
    if (query.brandId != null) conditions.push(Prisma.sql`"brand_id" = ${BigInt(query.brandId)}`);
    if (query.stock === 'in') {
      conditions.push(
        Prisma.sql`EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty > 0)`,
      );
    } else if (query.stock === 'zero') {
      conditions.push(
        Prisma.sql`NOT EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty > 0)`,
      );
    }
    if (query.uncategorized) {
      conditions.push(Prisma.sql`"category_id" IS NULL`);
    } else if (categoryIds?.length) {
      conditions.push(Prisma.sql`"category_id" IN (${Prisma.join(categoryIds)})`);
    }
    for (const w of words) {
      conditions.push(Prisma.sql`search_text LIKE ${`%${w}%`}`);
    }
    return Prisma.join(conditions, ' AND ');
  }

  /**
   * 关键词搜索（5.4）：多词 AND 全命中后按词级相关性排序——
   * 名称精确 > 名称前缀 > 首词位置（名称+规格） > 命中次数 > 名称/id（构造见
   * product-search-rank.ts，口径依据与边界在其头注释）。排序口径为原始输入
   * trim 后与 name 比较；LIKE 模式对 % _ \ 转义（5.4），分词路径的词已经
   * normalize 只剩字母数字与 CJK，无通配符风险。
   */
  private async searchWithOrder(
    query: ProductListQuery & { keywords: string },
    categoryIds: bigint[] | undefined,
    canSeeCost: boolean,
  ) {
    const q = query.keywords.trim();
    const likePattern = `${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    const words = splitKeywords(query.keywords);
    const whereSql = this.buildKeywordsWhere(query, categoryIds);

    const [idRows, countRows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: bigint }>>`
        SELECT id FROM products
        WHERE ${whereSql}
        ORDER BY ${relevanceOrderSql(q, likePattern, words)}
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
      `,
      this.prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::bigint AS count FROM products WHERE ${whereSql}
      `,
    ]);

    const ids = idRows.map((r) => r.id);
    const rows = ids.length
      ? await this.prisma.product.findMany({
        where: { id: { in: ids } },
        include: {
          category: { select: { name: true } },
          brand: { select: { name: true } },
          unit: { select: { name: true } },
          inventory: { select: { qty: true } },
          defaultSupplier: { select: { name: true } },
        },
      })
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      list: ids
        .map((id) => byId.get(id))
        .filter((r) => r != null)
        .map((r) => toProductDto(r, canSeeCost)),
      total: Number(countRows[0]?.count ?? 0),
    };
  }

  async detail(id: number, operator: JwtUserPayload): Promise<ProductDto> {
    const canSeeCost = hasPermission(operator, 'product.cost');
    const row = await this.prisma.product.findUnique({
      where: { id: BigInt(id) },
      include: {
        category: { select: { name: true } },
        brand: { select: { name: true } },
        unit: { select: { name: true } },
        inventory: { select: { qty: true } },
        defaultSupplier: { select: { name: true } },
        // 期初库存来源 = INIT 流水（库存真相在流水，不在商品表）
        inventoryRecords: {
          where: { bizType: INVENTORY_BIZ_TYPES.INIT },
          orderBy: { id: 'asc' },
          take: 1,
          select: { changeQty: true },
        },
      },
    });
    if (!row) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }
    return toProductDto(row, canSeeCost);
  }

  /** 下一流水号：现有纯数字编码最大值 + 1（起始 1001）；唯一索引兜底并发重号 */
  async nextCode() {
    return { code: String((await maxNumericCode(this.prisma)) + 1n) };
  }

  /**
   * 价格变动历史（详情抽屉时间线）：倒序取最近 100 条；进货价行仅 product.cost
   * 可见（铁律 12，与列表列显隐同规则）。Decimal → canonical 文本、时间格式化
   * 字符串（铁律 11）均在服务端完成，前端纯展示。
   */
  async priceHistory(id: number, operator: JwtUserPayload) {
    const canSeeCost = hasPermission(operator, 'product.cost');
    const rows = await this.prisma.productPriceHistory.findMany({
      where: { productId: BigInt(id), ...(canSeeCost ? {} : { target: 'sale' }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        target: r.target,
        fromPrice: r.fromPrice != null ? moneyText(r.fromPrice.toString()) : null,
        toPrice: moneyText(r.toPrice.toString()),
        username: r.username,
        createdAt: formatDateTime(r.createdAt),
      })),
    };
  }

  async duplicateCheck(
    dto: ProductDuplicateCheckDto,
  ): Promise<ProductDuplicateCheckResult> {
    // 启用商品才参与比对（停用商品可重建同名，REQUIREMENTS 3.1）
    const candidates = await this.prisma.product.findMany({
      where: { status: 'enabled' },
      select: {
        id: true,
        code: true,
        name: true,
        spec: true,
        brand: { select: { name: true } },
      },
    });
    return findDuplicates(
      candidates.map((c) => ({ ...c, brandName: c.brand?.name ?? null })),
      { name: dto.name, spec: dto.spec, brandName: dto.brandName },
    );
  }
}
