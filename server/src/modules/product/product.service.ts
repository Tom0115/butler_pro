import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  BrandEnsureDto,
  BrandEnsureResult,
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
import { buildSearchText, splitKeywords } from './search-text.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 商品管理（REQUIREMENTS 3.1 / 5.4）：
 * - search_text 多关键词 AND 全命中搜索（5.4）
 * - 建档防重两级提示（强=名称+规格+品牌全同 / 弱=仅同名），confirmed=false 时拦截
 * - 编码纯数字流水（1001 起，可手改），唯一性由 DB unique + guardDb 兜底（规则 B7）
 * - 成本字段（均价/最近进价/最近入库/默认供应商）按 product.cost 权限过滤（铁律 12）
 * - 期初库存随建档事务走库存服务 initStock（规则 B1：库存唯一入口）
 * - 删除保护：有库存/有流水不可删，只能停用（规则 F2）
 */

/** 防重比对规范化：去空格 / 全角转半角 / 统一小写（REQUIREMENTS 3.1） */
function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .replace(/\u3000/g, ' ')
    // 全角 ASCII 区（！~）转半角
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, '')
    .toLowerCase();
}

@Injectable()
export class ProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  // ---------------- 查询 ----------------

  async list(query: ProductListQuery, operator: JwtUserPayload) {
    const canSeeCost = (operator.permissions ?? []).includes('product.cost');

    // 分类筛选：选中大类时连带其小类（两级封顶，子级一层即够）
    let categoryIds: bigint[] | undefined;
    if (query.categoryId != null) {
      const children = await this.prisma.category.findMany({
        where: { parentId: BigInt(query.categoryId) },
        select: { id: true },
      });
      categoryIds = [BigInt(query.categoryId), ...children.map((c) => c.id)];
    }

    if (query.keywords?.trim()) {
      return this.searchWithOrder({ ...query, keywords: query.keywords }, categoryIds, canSeeCost);
    }

    const where = {
      ...(query.status ? { status: query.status } : {}),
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
    if (categoryIds?.length) {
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
    const canSeeCost = (operator.permissions ?? []).includes('product.cost');
    const row = await this.prisma.product.findUnique({
      where: { id: BigInt(id) },
      include: {
        category: { select: { name: true } },
        brand: { select: { name: true } },
        unit: { select: { name: true } },
        inventory: { select: { qty: true } },
        defaultSupplier: { select: { name: true } },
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

    const row = await this.prisma.$transaction(async (tx) => {
      const created = await guardDb(
        () =>
          tx.product.create({
            data: {
              code: dto.code,
              name: dto.name,
              aliases: dto.aliases.length ? dto.aliases.join(',') : null,
              searchText,
              categoryId: BigInt(dto.categoryId),
              brandId: dto.brandId != null ? BigInt(dto.brandId) : null,
              spec: dto.spec,
              unitId: BigInt(dto.unitId),
              salePrice: dto.salePrice.toFixed(2),
              minSalePrice: dto.minSalePrice != null ? dto.minSalePrice.toFixed(2) : null,
              minStock: dto.minStock != null ? dto.minStock.toFixed(2) : null,
              maxStock: dto.maxStock != null ? dto.maxStock.toFixed(2) : null,
              avgCost: dto.initialAvgCost != null ? dto.initialAvgCost.toFixed(4) : null,
              status: dto.status,
              remark: dto.remark,
              creatorId: BigInt(operator.sub),
            },
          }),
        {
          unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '商品编码已存在，请刷新编码后重试' },
        },
      );
      // 期初库存随建档事务入库（期初成本在 create data 里作为均价初值）
      if (dto.initialQty != null && dto.initialQty > 0) {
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

    const row = await guardDb(
      () =>
        this.prisma.product.update({
          where: { id: BigInt(id) },
          data: {
            code: dto.code,
            name: dto.name,
            aliases: dto.aliases.length ? dto.aliases.join(',') : null,
            searchText,
            categoryId: BigInt(dto.categoryId),
            brandId: dto.brandId != null ? BigInt(dto.brandId) : null,
            spec: dto.spec,
            unitId: BigInt(dto.unitId),
            salePrice: dto.salePrice.toFixed(2),
            minSalePrice: dto.minSalePrice != null ? dto.minSalePrice.toFixed(2) : null,
            minStock: dto.minStock != null ? dto.minStock.toFixed(2) : null,
            maxStock: dto.maxStock != null ? dto.maxStock.toFixed(2) : null,
            status: dto.status,
            remark: dto.remark,
          },
        }),
      {
        unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '商品编码已存在' },
        notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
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
    if (inv && Number(inv.qty) > 0) {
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

  // ---------------- 品牌 / 单位选项（录商品表单） ----------------

  async brandOptions(keyword?: string) {
    const rows = await this.prisma.brand.findMany({
      where: keyword ? { name: { contains: keyword } } : undefined,
      orderBy: { id: 'asc' },
      take: 50,
      select: { id: true, name: true },
    });
    // BigInt → Number（BigInt 无法 JSON 序列化，契约 id 为 number）
    return { list: rows.map((r) => ({ id: Number(r.id), name: r.name })) };
  }

  /** 品牌联想随手建：已存在直接返回，不存在则新建并记日志（3.1） */
  async brandEnsure(dto: BrandEnsureDto, operator: JwtUserPayload, ip: string): Promise<BrandEnsureResult> {
    const existing = await this.prisma.brand.findUnique({ where: { name: dto.name } });
    if (existing) {
      return { id: Number(existing.id), name: existing.name, created: false };
    }
    try {
      const row = await this.prisma.brand.create({
        data: { name: dto.name, creatorId: BigInt(operator.sub) },
        select: { id: true, name: true },
      });
      await this.opLog.log({
        userId: BigInt(operator.sub),
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.BRAND_ENSURE,
        targetId: row.id,
        targetDesc: `品牌 ${row.name}（随手建）`,
        ip,
      });
      return { id: Number(row.id), name: row.name, created: true };
    } catch (e) {
      // 并发窗口内另一请求先建：P2002 → 回读已有行（唯一性仍由 DB 唯一索引兜底）
      if (
        e &&
        typeof e === 'object' &&
        'code' in e &&
        (e as { code: string }).code === 'P2002'
      ) {
        const row = await this.prisma.brand.findUniqueOrThrow({
          where: { name: dto.name },
          select: { id: true, name: true },
        });
        return { id: Number(row.id), name: row.name, created: false };
      }
      throw e;
    }
  }

  async unitOptions() {
    const rows = await this.prisma.unit.findMany({
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    });
    return { list: rows.map((r) => ({ id: Number(r.id), name: r.name })) };
  }

  // ---------------- Excel 批量导入（3.1） ----------------

  /**
   * 逐行独立事务导入，单行失败不影响其他行（逐行反馈成功/失败原因）。
   * 分类/单位按名称精确解析，品牌不存在则顺手新建；
   * 编码空则自动生成；同启用商品 名称+规格+品牌 全同行判失败（与建档防重同口径）。
   */
  async import(
    rows: Array<{
      code: string;
      name: string;
      aliases: string;
      categoryPath: string;
      brandName: string;
      spec: string;
      unitName: string;
      costPrice?: number;
      salePrice: number;
      initialQty?: number;
      minStock?: number;
      maxStock?: number;
    }>,
    operator: JwtUserPayload,
    ip: string,
  ) {
    // 预加载解析字典（分类两级全量 / 单位 / 品牌全量），避免逐行查库
    const [categories, units, brands] = await Promise.all([
      this.prisma.category.findMany({ select: { id: true, name: true, parentId: true } }),
      this.prisma.unit.findMany({ select: { id: true, name: true } }),
      this.prisma.brand.findMany({ select: { id: true, name: true } }),
    ]);
    const unitByName = new Map(units.map((u) => [u.name, u.id]));
    const brandByName = new Map(brands.map((b) => [b.name, b.id]));

    const norm = (s: string) => normalizeForDup(s);
    const categoryByPath = new Map<string, bigint>();
    for (const c of categories) {
      const path =
        c.parentId != null
          ? `${categories.find((p) => p.id === c.parentId)?.name ?? ''}/${c.name}`
          : c.name;
      categoryByPath.set(path, c.id);
    }

    // 已有启用商品的防重索引（name+spec+brand）
    const existing = await this.prisma.product.findMany({
      where: { status: 'enabled' },
      select: {
        name: true,
        spec: true,
        brandId: true,
        brand: { select: { name: true } },
      },
    });
    const dupKey = (name: string, spec: string | null, brandName: string | null) =>
      `${norm(name)}|${norm(spec ?? '')}|${norm(brandName ?? '')}`;
    const existingKeys = new Set(
      existing.map((e) => dupKey(e.name, e.spec, e.brand?.name ?? null)),
    );

    // 编码：起始 = 现有纯数字最大值，行内递增；已占用的手填编码进黑名单
    const maxRows = await this.prisma.$queryRaw<Array<{ max: string | null }>>`
      SELECT COALESCE(MAX(code::bigint)::text, '1000') AS max FROM products WHERE code ~ '^[0-9]+$'
    `;
    let nextAutoCode = BigInt(maxRows[0]?.max ?? '1000');
    const usedCodes = new Set(
      (
        await this.prisma.product.findMany({
          where: { code: { in: rows.map((r) => r.code).filter((c) => /^\d+$/.test(c)) } },
          select: { code: true },
        })
      ).map((r) => r.code),
    );

    const results: Array<{
      row: number;
      name: string;
      code: string | null;
      success: boolean;
      message: string;
    }> = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rowNo = i + 1;
      try {
        // 1. 解析分类（"大类"或"大类/小类"）
        const catPath = r.categoryPath.includes('/')
          ? r.categoryPath.split('/').map((s) => s.trim()).filter(Boolean).join('/')
          : r.categoryPath.trim();
        const categoryId = categoryByPath.get(catPath) ?? categoryByPath.get(r.categoryPath.trim());
        if (!categoryId) {
          throw new Error(`分类"${r.categoryPath}"不存在（格式：大类 或 大类/小类）`);
        }

        // 2. 解析单位
        const unitId = unitByName.get(r.unitName.trim());
        if (!unitId) {
          throw new Error(`单位"${r.unitName}"不存在，请先在单位管理中添加`);
        }

        // 3. 解析/新建品牌
        let brandId: bigint | null = null;
        let brandName: string | null = null;
        if (r.brandName.trim()) {
          const name = r.brandName.trim();
          const known = brandByName.get(name);
          if (known) {
            brandId = known;
          } else {
            const created = await this.prisma.brand.create({
              data: { name, creatorId: BigInt(operator.sub) },
              select: { id: true, name: true },
            });
            brandByName.set(name, created.id);
            brandId = created.id;
          }
          brandName = name;
        }

        // 4. 编码
        let code = r.code.trim();
        if (code) {
          if (!/^\d+$/.test(code)) throw new Error(`编码"${code}"须为纯数字`);
          if (usedCodes.has(code)) throw new Error(`编码"${code}"已存在`);
        } else {
          do {
            nextAutoCode += 1n;
          } while (usedCodes.has(nextAutoCode.toString()));
          code = nextAutoCode.toString();
        }
        usedCodes.add(code);

        // 5. 防重（与建档防重强提示同口径）
        const spec = r.spec.trim() || null;
        if (existingKeys.has(dupKey(r.name.trim(), spec, brandName))) {
          throw new Error(`已存在高度疑似重复的商品（名称+规格+品牌相同）`);
        }

        // 6. 建档 + 期初库存（行级独立事务）
        const aliases = r.aliases
          ? r.aliases.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
          : [];
        const searchText = buildSearchText({
          name: r.name.trim(),
          code,
          spec,
          brandName,
          aliases,
        });
        await this.prisma.$transaction(async (tx) => {
          const row = await guardDb(
            () =>
              tx.product.create({
                data: {
                  code,
                  name: r.name.trim(),
                  aliases: aliases.length ? aliases.join(',') : null,
                  searchText,
                  categoryId,
                  brandId,
                  spec,
                  unitId,
                  salePrice: r.salePrice.toFixed(2),
                  minSalePrice: null,
                  minStock: r.minStock != null ? r.minStock.toFixed(2) : null,
                  maxStock: r.maxStock != null ? r.maxStock.toFixed(2) : null,
                  avgCost: r.costPrice != null ? r.costPrice.toFixed(4) : null,
                  status: 'enabled',
                  remark: null,
                  creatorId: BigInt(operator.sub),
                },
                select: { id: true },
              }),
            { unique: { code: ERR.PRODUCT.CODE_EXISTS, message: `商品编码"${code}"已存在` } },
          );
          if (r.initialQty != null && r.initialQty > 0) {
            await this.inventory.initStock(tx, {
              productId: Number(row.id),
              qty: r.initialQty,
              operatorId: Number(operator.sub),
            });
          }
        });

        existingKeys.add(dupKey(r.name.trim(), spec, brandName));
        results.push({ row: rowNo, name: r.name.trim(), code, success: true, message: '' });
      } catch (e) {
        results.push({
          row: rowNo,
          name: r.name,
          code: null,
          success: false,
          message: e instanceof Error ? e.message : '导入失败',
        });
      }
    }

    const successCount = results.filter((r) => r.success).length;
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_IMPORT,
      targetDesc: `商品批量导入（成功 ${successCount} / 失败 ${results.length - successCount}）`,
      detail: { successCount, failCount: results.length - successCount },
      ip,
    });
    return {
      results,
      successCount,
      failCount: results.length - successCount,
    };
  }

  // ---------------- 私有 ----------------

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
      categoryId: bigint;
      category: { name: string } | null;
      brandId: bigint | null;
      brand: { name: string } | null;
      spec: string | null;
      unitId: bigint;
      unit: { name: string } | null;
      salePrice: bigint | number | string | object; // Prisma Decimal
      minSalePrice: bigint | number | string | object | null;
      minStock: bigint | number | string | object | null;
      maxStock: bigint | number | string | object | null;
      avgCost: bigint | number | string | object | null;
      lastCostPrice: bigint | number | string | object | null;
      lastPurchaseDate: Date | null;
      status: 'enabled' | 'disabled';
      remark: string | null;
      createdAt: Date;
    } & {
      inventory?: { qty: bigint | number | string | object } | null;
      defaultSupplier?: { name: string } | null;
    },
    canSeeCost: boolean,
  ): ProductDto {
    // Decimal → number：金额/数量字段两位小数，安全无精度损失（12,2/12,4 位宽内）
    const num = (v: unknown): number => (v == null ? (v as never) : Number(v));
    return {
      id: Number(r.id),
      code: r.code,
      name: r.name,
      aliases: r.aliases ? r.aliases.split(',').filter(Boolean) : [],
      categoryId: Number(r.categoryId),
      categoryName: r.category?.name ?? '',
      brandId: r.brandId != null ? Number(r.brandId) : null,
      brandName: r.brand?.name ?? null,
      spec: r.spec,
      unitId: Number(r.unitId),
      unitName: r.unit?.name ?? '',
      salePrice: num(r.salePrice),
      minSalePrice: r.minSalePrice != null ? num(r.minSalePrice) : null,
      minStock: r.minStock != null ? num(r.minStock) : null,
      maxStock: r.maxStock != null ? num(r.maxStock) : null,
      status: r.status,
      remark: r.remark,
      // 成本四件套：仅 product.cost 角色可见（铁律 12）
      avgCost: canSeeCost && r.avgCost != null ? num(r.avgCost) : null,
      lastCostPrice: canSeeCost && r.lastCostPrice != null ? num(r.lastCostPrice) : null,
      lastPurchaseDate: canSeeCost && r.lastPurchaseDate ? formatDate(r.lastPurchaseDate) : null,
      defaultSupplierName: canSeeCost ? (r.defaultSupplier?.name ?? null) : null,
      qty: r.inventory ? Number(r.inventory.qty) : 0,
      canSeeCost,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
