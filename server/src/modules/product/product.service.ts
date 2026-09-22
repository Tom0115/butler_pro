import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  ProductCreateDto,
  ProductDuplicateCheckDto,
  ProductDuplicateCheckResult,
  ProductDto,
  ProductListQuery,
  ProductUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { formatDate, formatDateTime } from '../../common/utils/date.js';
import { dec, moneyText, qtyText, costText, type DecInput } from '../../common/utils/money.js';
import { collectDescendantIds } from '../../common/utils/category-descendants.js';
import { buildSearchText, splitKeywords } from './search-text.js';
import { normalizeForDup } from './product-duplicate.js';
import { OperationLogService } from '../system/operation-log.service.js';
import { hasPermission, type JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 商品管理（REQUIREMENTS 3.1 / 5.4）：
 * - search_text 多关键词 AND 全命中搜索（5.4）
 * - 建档防重两级提示（强=名称+规格+品牌全同 / 弱=仅同名），confirmed=false 时拦截
 * - 编码任意字符组合（自动生成为纯数字流水，1001 起），唯一性由 DB unique + guardDb 兜底（规则 B7）
 * - 成本字段（均价/最近进价/最近入库/默认供应商）按 product.cost 权限过滤（铁律 12）
 * - 期初库存随建档事务走库存服务 initStock（规则 B1：库存唯一入口）
 * - 删除保护：有库存/有流水不可删，只能停用（规则 F2）
 */

@Injectable()
export class ProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) { }

  // ---------------- 查询 ----------------

  async list(query: ProductListQuery, operator: JwtUserPayload) {
    const canSeeCost = hasPermission(operator, 'product.cost');

    // 分类筛选：未分类优先；选中分类时连带全部子孙（多级树，内存 BFS）
    let categoryIds: bigint[] | undefined;
    if (!query.uncategorized && query.categoryId != null) {
      const rows = await this.prisma.category.findMany({ select: { id: true, parentId: true } });
      categoryIds = collectDescendantIds(rows, BigInt(query.categoryId));
    }
    const uncategorized = query.uncategorized === true;

    if (query.keywords?.trim()) {
      return this.searchWithOrder({ ...query, keywords: query.keywords }, categoryIds, canSeeCost);
    }

    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.brandId != null ? { brandId: BigInt(query.brandId) } : {}),
      // 库存过滤（有库存 = qty > 0；零库存 = 无库存记录或 qty ≤ 0，负库存已被 B1 拦截、常态为 0）
      ...(query.stock === 'in' ? { inventory: { qty: { gt: 0 } } } : {}),
      ...(query.stock === 'zero' ? { OR: [{ inventory: null }, { inventory: { qty: { lte: 0 } } }] } : {}),
      ...(uncategorized ? { categoryId: null } : {}),
      ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
    };
    const rows = await this.prisma.product.findMany({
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
    });
    const total = await this.prisma.product.count({ where });
    return {
      list: rows.map((r) => this.toDto(r, canSeeCost)),
      total,
    };
  }

  /**
   * 关键词搜索（5.4）：多词 AND 全命中后按相关性排序——
   * 名称精确相等 > 名称前缀 > 名称升序（id 兜底稳定分页）。
   * 排序口径为原始输入 trim 后与 name 比较；LIKE 模式对 % _ \ 转义（5.4），
   * 分词路径的词已经 normalize 只剩字母数字与 CJK，无通配符风险。
   */
  private async searchWithOrder(
    query: ProductListQuery & { keywords: string },
    categoryIds: bigint[] | undefined,
    canSeeCost: boolean,
  ) {
    const words = splitKeywords(query.keywords);
    const q = query.keywords.trim();
    const likePattern = `${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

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
    const whereSql = Prisma.join(conditions, ' AND ');

    const [idRows, countRows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: bigint }>>`
        SELECT id FROM products
        WHERE ${whereSql}
        ORDER BY CASE WHEN name = ${q} THEN 0
                      WHEN name LIKE ${likePattern} ESCAPE '\\' THEN 1
                      ELSE 2 END,
                 name ASC, id ASC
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
        .map((r) => this.toDto(r, canSeeCost)),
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
    return this.toDto(row, canSeeCost);
  }

  /** 下一流水号：现有纯数字编码最大值 + 1（起始 1001）；唯一索引兜底并发重号 */
  async nextCode() {
    const rows = await this.prisma.$queryRaw<Array<{ max: string | null }>>`
      SELECT COALESCE(MAX(code::bigint)::text, '1000') AS max
      FROM products WHERE code ~ '^[0-9]+$'
    `;
    return { code: String(BigInt(rows[0].max ?? '1000') + 1n) };
  }

  // ---------------- 建档防重（两级提示） ----------------

  async duplicateCheck(
    dto: ProductDuplicateCheckDto,
  ): Promise<ProductDuplicateCheckResult> {
    const nName = normalizeForDup(dto.name);
    const nSpec = normalizeForDup(dto.spec);
    const nBrand = normalizeForDup(dto.brandName);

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

    const strong: typeof candidates = [];
    const weak: typeof candidates = [];
    for (const c of candidates) {
      const cName = normalizeForDup(c.name);
      if (cName !== nName) continue;
      const sameSpecBrand =
        normalizeForDup(c.spec) === nSpec && normalizeForDup(c.brand?.name) === nBrand;
      if (sameSpecBrand) strong.push(c);
      else weak.push(c);
    }

    const level = strong.length ? 'strong' : weak.length ? 'weak' : 'none';
    const items = [...(strong.length ? strong : weak)].map((c) => ({
      id: Number(c.id),
      code: c.code,
      name: c.name,
      spec: c.spec,
      brandName: c.brand?.name ?? null,
    }));
    return { level, items };
  }

  // ---------------- 保存 ----------------

  async create(dto: ProductCreateDto, operator: JwtUserPayload, ip: string): Promise<ProductDto> {
    // 防重后端兜底：前端漏发确认时在此拦截（details 供前端复用确认弹窗）
    if (!dto.confirmed) {
      const dup = await this.duplicateCheck({
        name: dto.name,
        spec: dto.spec ?? '',
        brandName: dto.brandId ? (await this.brandNameOf(dto.brandId)) ?? '' : '',
      });
      if (dup.level !== 'none') {
        throw new BizException(
          ERR.PRODUCT.DUPLICATE_SUSPECT,
          dup.level === 'strong'
            ? '已存在高度疑似重复的商品，请确认'
            : '已存在同名商品，请确认是否重复建档',
          dup,
        );
      }
    }

    const brandName = dto.brandId ? await this.brandNameOf(dto.brandId) : null;
    const searchText = buildSearchText({
      name: dto.name,
      code: dto.code,
      spec: dto.spec,
      brandName,
      aliases: dto.aliases,
    });
    const purchasePrice = this.purchasePriceInput(dto.purchasePrice, operator);
    // unit/brand 先行校验（brandId 已由 brandNameOf 校验）：unitId 撞 FK RESTRICT 会裸抛 P2003 成 500
    await this.assertUnitExists(dto.unitId);

    const row = await this.prisma.$transaction(async (tx) => {
      const created = await guardDb(
        () =>
          tx.product.create({
            data: {
              code: dto.code,
              name: dto.name,
              aliases: dto.aliases.length ? dto.aliases.join(',') : null,
              searchText,
              categoryId: dto.categoryId != null ? BigInt(dto.categoryId) : null,
              brandId: dto.brandId != null ? BigInt(dto.brandId) : null,
              spec: dto.spec,
              unitId: BigInt(dto.unitId),
              salePrice: moneyText(dto.salePrice),
              ...purchasePrice,
              minStock: dto.minStock != null ? moneyText(dto.minStock) : null,
              maxStock: dto.maxStock != null ? moneyText(dto.maxStock) : null,
              avgCost: dto.initialAvgCost != null ? costText(dto.initialAvgCost) : null,
              // 期初成本归档：建档后不再修改（A3 重算只更新 avg_cost），编辑页只读展示
              initialAvgCost: dto.initialAvgCost != null ? costText(dto.initialAvgCost) : null,
              status: dto.status,
              remark: dto.remark,
              creatorId: BigInt(operator.sub),
            },
          }),
        {
          unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '商品编码已存在，请刷新编码后重试' },
          fk: { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '所选单位/分类/品牌不存在或已被删除，请刷新后重试' },
        },
      );
      // 期初库存随建档事务入库（期初成本在 create data 里作为均价初值）
      if (dto.initialQty != null && dec(dto.initialQty).gt(0)) {
        await this.inventory.initStock(tx, {
          productId: Number(created.id),
          qty: dto.initialQty,
          operatorId: Number(operator.sub),
        });
      }
      return created;
    });

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_CREATE,
      targetId: row.id,
      targetDesc: `商品 ${row.name}（${row.code}）`,
      // confirmed=true = 建档防重弹窗确认后放行（3.1 要求留痕）
      detail: {
        ...(dto.confirmed ? { duplicateConfirmed: true } : {}),
        ...(dto.initialQty != null ? { initialQty: dto.initialQty } : {}),
      },
      ip,
    });
    return this.detail(Number(row.id), operator);
  }

  async update(id: number, dto: ProductUpdateDto, operator: JwtUserPayload, ip: string): Promise<ProductDto> {
    const before = await this.prisma.product.findUnique({
      where: { id: BigInt(id) },
      include: { brand: { select: { name: true } } },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }
    const brandName = dto.brandId ? await this.brandNameOf(dto.brandId) : null;
    const searchText = buildSearchText({
      name: dto.name,
      code: dto.code,
      spec: dto.spec,
      brandName,
      aliases: dto.aliases,
    });
    const purchasePrice = this.purchasePriceInput(dto.purchasePrice, operator);
    await this.assertUnitExists(dto.unitId);

    const row = await guardDb(
      () =>
        this.prisma.product.update({
          where: { id: BigInt(id) },
          data: {
            code: dto.code,
            name: dto.name,
            aliases: dto.aliases.length ? dto.aliases.join(',') : null,
            searchText,
            categoryId: dto.categoryId != null ? BigInt(dto.categoryId) : null,
            brandId: dto.brandId != null ? BigInt(dto.brandId) : null,
            spec: dto.spec,
            unitId: BigInt(dto.unitId),
            salePrice: moneyText(dto.salePrice),
            ...purchasePrice,
            minStock: dto.minStock != null ? moneyText(dto.minStock) : null,
            maxStock: dto.maxStock != null ? moneyText(dto.maxStock) : null,
            status: dto.status,
            remark: dto.remark,
          },
        }),
      {
        unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '商品编码已存在' },
        notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
        fk: { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '所选单位/分类/品牌不存在或已被删除，请刷新后重试' },
      },
    );

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_UPDATE,
      targetId: row.id,
      targetDesc: `商品 ${row.name}（${row.code}）`,
      detail: {
        before: { name: before.name, salePrice: before.salePrice.toString(), status: before.status },
        after: { name: row.name, salePrice: row.salePrice.toString(), status: row.status },
      },
      ip,
    });
    return this.detail(Number(row.id), operator);
  }

  async delete(id: number, operator: JwtUserPayload, ip: string) {
    const recordCount = await this.prisma.inventoryRecord.count({
      where: { productId: BigInt(id) },
    });
    if (recordCount > 0) {
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        '商品已有出入库流水或单据记录，不可删除；可停用',
      );
    }
    const inv = await this.prisma.inventory.findUnique({
      where: { productId: BigInt(id) },
      select: { qty: true },
    });
    if (inv && dec(inv.qty).gt(0)) {
      throw new BizException(ERR.PRODUCT.HAS_STOCK, '商品仍有库存，不可删除；可停用');
    }

    await this.prisma.$transaction(async (tx) => {
      if (inv) await tx.inventory.delete({ where: { productId: BigInt(id) } });
      await guardDb(
        () => tx.product.delete({ where: { id: BigInt(id) } }),
        {
          notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
        },
      );
    });

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_DELETE,
      targetId: BigInt(id),
      targetDesc: `商品 ${id}`,
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 私有 ----------------

  // 进货价写入只认 product.cost 角色（铁律 12 的写侧）：无权限端的表单本就不含该字段，
  // 万一传了也忽略，避免看不见它的人把值清空；undefined = 不改动（空对象，Prisma 不触碰该列）
  private purchasePriceInput(
    value: string | null | undefined,
    operator: JwtUserPayload,
  ): { purchasePrice?: string | null } {
    if (value === undefined || !hasPermission(operator, 'product.cost')) return {};
    return { purchasePrice: value != null ? moneyText(value) : null };
  }

  /** unitId 存在性校验：拦截"单位刚被删除、表单仍持旧 id"的提交（否则 FK RESTRICT 裸抛 500） */
  private async assertUnitExists(unitId: number): Promise<void> {
    const unit = await this.prisma.unit.findUnique({
      where: { id: BigInt(unitId) },
      select: { id: true },
    });
    if (!unit) {
      throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '所选单位不存在或已被删除，请重新选择');
    }
  }

  private async brandNameOf(brandId: number): Promise<string | null> {
    const brand = await this.prisma.brand.findUnique({
      where: { id: BigInt(brandId) },
      select: { name: true },
    });
    if (!brand) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '所选品牌不存在');
    return brand.name;
  }

  private toDto(
    r: {
      id: bigint;
      code: string;
      name: string;
      aliases: string | null;
      categoryId: bigint | null;
      category: { name: string } | null;
      brandId: bigint | null;
      brand: { name: string } | null;
      spec: string | null;
      unitId: bigint;
      unit: { name: string } | null;
      salePrice: bigint | number | string | object; // Prisma Decimal
      purchasePrice: bigint | number | string | object | null;
      minStock: bigint | number | string | object | null;
      maxStock: bigint | number | string | object | null;
      avgCost: bigint | number | string | object | null;
      initialAvgCost: bigint | number | string | object | null;
      lastCostPrice: bigint | number | string | object | null;
      lastPurchaseDate: Date | null;
      status: 'enabled' | 'disabled';
      remark: string | null;
      createdAt: Date;
    } & {
      inventory?: { qty: bigint | number | string | object } | null;
      defaultSupplier?: { name: string } | null;
      // 仅详情 include（列表行无此键 → initialQty 输出 undefined，契约允许）
      inventoryRecords?: { changeQty: bigint | number | string | object }[];
    },
    canSeeCost: boolean,
  ): ProductDto {
    // Decimal → canonical 文本（money.md string 模式）：金额两位/成本四位，契约 DTO 工厂按此校验
    const txt = (v: unknown): string => moneyText(v as DecInput);
    const txt4 = (v: unknown): string => costText(v as DecInput);
    return {
      id: Number(r.id),
      code: r.code,
      name: r.name,
      aliases: r.aliases ? r.aliases.split(',').filter(Boolean) : [],
      categoryId: r.categoryId != null ? Number(r.categoryId) : null,
      categoryName: r.category?.name ?? null,
      brandId: r.brandId != null ? Number(r.brandId) : null,
      brandName: r.brand?.name ?? null,
      spec: r.spec,
      unitId: Number(r.unitId),
      unitName: r.unit?.name ?? '',
      salePrice: txt(r.salePrice),
      minStock: r.minStock != null ? txt(r.minStock) : null,
      maxStock: r.maxStock != null ? txt(r.maxStock) : null,
      status: r.status,
      remark: r.remark,
      // 成本相关字段：仅 product.cost 角色可见（铁律 12）——档案进货价 + 系统维护的成本四件套
      purchasePrice: canSeeCost && r.purchasePrice != null ? txt(r.purchasePrice) : null,
      avgCost: canSeeCost && r.avgCost != null ? txt4(r.avgCost) : null,
      lastCostPrice: canSeeCost && r.lastCostPrice != null ? txt4(r.lastCostPrice) : null,
      lastPurchaseDate: canSeeCost && r.lastPurchaseDate ? formatDate(r.lastPurchaseDate) : null,
      defaultSupplierName: canSeeCost ? (r.defaultSupplier?.name ?? null) : null,
      qty: r.inventory ? qtyText(r.inventory.qty as DecInput) : '0.00',
      // 期初归档：库存取 INIT 流水（仅详情装载），成本为建档归档列（product.cost 权限）
      initialQty:
        r.inventoryRecords == null
          ? undefined
          : r.inventoryRecords[0] != null
            ? qtyText(r.inventoryRecords[0].changeQty as DecInput)
            : null,
      initialAvgCost: canSeeCost && r.initialAvgCost != null ? txt4(r.initialAvgCost) : null,
      canSeeCost,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
