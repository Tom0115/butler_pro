import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { ProductCreateDto, ProductDto, ProductUpdateDto } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { dec, costText } from '../../common/utils/money.js';
import { toProductData, purchasePriceInput } from './product-data.js';
import { ProductQueryService } from './product-query.service.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 商品写侧用例（REQUIREMENTS 3.1 / 5.4）：
 * - 建档防重两级提示（强=名称+规格+品牌全同 / 弱=仅同名），confirmed=false 时拦截（读侧 ProductQueryService）
 * - 编码任意字符组合（自动生成为纯数字流水，1001 起），唯一性由 DB unique + guardDb 兜底（规则 B7）
 * - 进货价写侧只认 product.cost（铁律 12，过滤在 product-data.ts）；期初库存随建档事务走库存服务（规则 B1）
 * - 删除保护：有库存/有流水不可删，只能停用（规则 F2）；检查后的并发引用由 FK 兜成 409
 */

@Injectable()
export class ProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly query: ProductQueryService,
  ) {}

  // ---------------- 建档 ----------------

  async create(dto: ProductCreateDto, operator: JwtUserPayload, ip: string): Promise<ProductDto> {
    const brandName = dto.brandId ? await this.brandNameOf(dto.brandId) : null;

    // 防重后端兜底：前端漏发确认时在此拦截（details 供前端复用确认弹窗）
    if (!dto.confirmed) {
      const dup = await this.query.duplicateCheck({
        name: dto.name,
        spec: dto.spec ?? '',
        brandName: brandName ?? '',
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

    // unit/category 先行校验（brandId 已由 brandNameOf 校验）：给出比 FK 兜底更精准的字段级报错
    await this.assertUnitExists(dto.unitId);
    if (dto.categoryId != null) await this.assertCategoryExists(dto.categoryId);

    const row = await this.prisma.$transaction(async (tx) => {
      const created = await guardDb(
        () =>
          tx.product.create({
            data: {
              ...toProductData({
                code: dto.code,
                name: dto.name,
                aliases: dto.aliases,
                spec: dto.spec,
                categoryId: dto.categoryId ?? null,
                brandId: dto.brandId ?? null,
                brandName,
                unitId: dto.unitId,
                salePrice: dto.salePrice,
                minStock: dto.minStock ?? null,
                maxStock: dto.maxStock ?? null,
                status: dto.status,
                remark: dto.remark,
              }),
              ...purchasePriceInput(dto.purchasePrice, operator),
              avgCost: dto.initialAvgCost != null ? costText(dto.initialAvgCost) : null,
              // 期初成本归档：建档后不再修改（A3 重算只更新 avg_cost），编辑页只读展示
              initialAvgCost: dto.initialAvgCost != null ? costText(dto.initialAvgCost) : null,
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
    return this.query.detail(Number(row.id), operator);
  }

  // ---------------- 编辑 ----------------

  async update(id: number, dto: ProductUpdateDto, operator: JwtUserPayload, ip: string): Promise<ProductDto> {
    const before = await this.prisma.product.findUnique({
      where: { id: BigInt(id) },
      select: {
        name: true,
        salePrice: true,
        status: true,
        unitId: true,
        categoryId: true,
        brandId: true,
      },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }
    // 三类档案引用只拦"新增/换绑到停用档案"：沿用商品原值放行（停用仅退出候选，历史引用不受影响，5.6）
    const brandName =
      dto.brandId != null
        ? await this.brandNameOf(dto.brandId, BigInt(dto.brandId) === before.brandId)
        : null;
    await this.assertUnitExists(dto.unitId, BigInt(dto.unitId) === before.unitId);
    if (dto.categoryId != null) {
      await this.assertCategoryExists(
        dto.categoryId,
        before.categoryId != null && BigInt(dto.categoryId) === before.categoryId,
      );
    }

    const row = await guardDb(
      () =>
        this.prisma.product.update({
          where: { id: BigInt(id) },
          data: {
            ...toProductData({
              code: dto.code,
              name: dto.name,
              aliases: dto.aliases,
              spec: dto.spec,
              categoryId: dto.categoryId ?? null,
              brandId: dto.brandId ?? null,
              brandName,
              unitId: dto.unitId,
              salePrice: dto.salePrice,
              minStock: dto.minStock ?? null,
              maxStock: dto.maxStock ?? null,
              status: dto.status,
              remark: dto.remark,
            }),
            ...purchasePriceInput(dto.purchasePrice, operator),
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
    return this.query.detail(Number(row.id), operator);
  }

  // ---------------- 删除 ----------------

  async delete(id: number, operator: JwtUserPayload, ip: string) {
    const [row, recordCount, inv] = await Promise.all([
      this.prisma.product.findUnique({
        where: { id: BigInt(id) },
        select: { name: true, code: true },
      }),
      this.prisma.inventoryRecord.count({
        where: { productId: BigInt(id) },
      }),
      this.prisma.inventory.findUnique({
        where: { productId: BigInt(id) },
        select: { qty: true },
      }),
    ]);
    if (!row) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }
    if (recordCount > 0) {
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        '商品已有出入库流水或单据记录，不可删除；可停用',
      );
    }
    if (inv && dec(inv.qty).gt(0)) {
      throw new BizException(ERR.PRODUCT.HAS_STOCK, '商品仍有库存，不可删除；可停用');
    }

    await this.prisma.$transaction(async (tx) => {
      await this.inventory.purgeZeroStock(tx, [BigInt(id)]);
      await guardDb(
        () => tx.product.delete({ where: { id: BigInt(id) } }),
        {
          notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
          // 检查与删除之间并发出入库/开单：FK RESTRICT 在此兜成 409（B7：引用性交给 DB）
          fk: { code: ERR.PRODUCT.IN_USE, message: '商品已被单据引用，无法删除；可停用' },
        },
      );
    });

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_DELETE,
      targetId: BigInt(id),
      targetDesc: `商品 ${row.name}（${row.code}）`,
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 私有 ----------------

  /**
   * unitId 存在性校验：拦截"单位刚被删除/停用、表单仍持旧值"的提交（字段级报错；FK 兜底为泛化 409）。
   * retained = 沿用商品现值：停用单位的历史引用不受影响，仅拦新引用（5.6 同构规则）
   */
  private async assertUnitExists(unitId: number, retained = false): Promise<void> {
    const unit = await this.prisma.unit.findUnique({
      where: { id: BigInt(unitId) },
      select: { id: true, status: true },
    });
    if (!unit) {
      throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '所选单位不存在或已被删除，请重新选择');
    }
    if (unit.status === 'disabled' && !retained) {
      throw new BizException(ERR.PRODUCT.UNIT_DISABLED, '所选单位已停用，请重新选择');
    }
  }

  /** categoryId 存在性校验：与 unit/brand 同口径（未分类 = null 不校验；停用仅拦新引用） */
  private async assertCategoryExists(categoryId: number, retained = false): Promise<void> {
    const category = await this.prisma.category.findUnique({
      where: { id: BigInt(categoryId) },
      select: { id: true, status: true },
    });
    if (!category) {
      throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '所选分类不存在或已被删除，请重新选择');
    }
    if (category.status === 'disabled' && !retained) {
      throw new BizException(ERR.PRODUCT.CATEGORY_DISABLED, '所选分类已停用，请重新选择');
    }
  }

  /** 品牌名（searchText 计算用）：存在性即校验（不存在的品牌直接 409）；停用仅拦新引用 */
  private async brandNameOf(brandId: number, retained = false): Promise<string | null> {
    const brand = await this.prisma.brand.findUnique({
      where: { id: BigInt(brandId) },
      select: { name: true, status: true },
    });
    if (!brand) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '所选品牌不存在');
    if (brand.status === 'disabled' && !retained) {
      throw new BizException(ERR.PRODUCT.BRAND_DISABLED, '所选品牌已停用，请重新选择');
    }
    return brand.name;
  }
}
