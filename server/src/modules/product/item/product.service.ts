import { Injectable } from '@nestjs/common';
import { BRAND_STATUS, ERR, LOG_ACTIONS, LOG_MODULES, UNIT_STATUS } from '@butler/api-contracts';
import type { ProductCreateDto, ProductDto, ProductUpdateDto, ProductUpdatePriceDto } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { dec, moneyText } from '../../../common/utils/money.js';
import { dupKeyOf } from './product-duplicate.js';
import { toProductData, purchasePriceInput, splitAliasColumn } from './product-data.js';
import { lockBrandReference, type BrandLockDb } from '../brand/brand-reference.js';
import { disabledMessage } from '../master-data/master-data-name.js';
import { recordPriceHistory } from './product-price-history.js';
import { ProductQueryService } from './product-query.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { hasPermission, type JwtUserPayload } from '../../auth/auth.decorators.js';

/**
 * 商品写侧用例（REQUIREMENTS 3.1 / 5.4）：
 * - 建档防重两级提示（强=名称+规格+品牌全同 / 弱=仅同名），confirmed=false 时拦截（读侧 ProductQueryService）
 * - 编辑时查重（2026-10-25，REQUIREMENTS 3.1）：身份键变更才比对 + 排除自身 + confirmed 重发（防重逻辑与建档同源）
 * - 编码任意字符组合（自动生成为纯数字流水，1001 起），唯一性由 DB unique + guardDb 兜底（规则 B7）
 * - 进货价写侧只认 product.cost（铁律 12，过滤在 product-data.ts）；期初库存随建档事务走库存服务（规则 B1）
 * - 删除保护：有库存/有流水不可删，只能停用（规则 D2）；检查后的并发引用由 FK 兜成 409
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
    // 品牌名先取一次仅用于防重比对（详情见 brand-repository 说明）；真正落库用的名字
    // 在事务内 FOR SHARE 锁读，见下方 $transaction 内注释
    const brandNameHint = dto.brandId ? await this.brandNameOf(this.prisma, dto.brandId) : null;

    // 防重后端兜底：前端漏发确认时在此拦截（details 供前端复用确认弹窗）
    if (!dto.confirmed) {
      const dup = await this.query.duplicateCheck({
        name: dto.name,
        spec: dto.spec ?? '',
        brandName: brandNameHint ?? '',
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

    // unit/category 先行校验：给出比 FK 兜底更精准的字段级报错
    await this.assertUnitExists(dto.unitId);
    if (dto.categoryId != null) await this.assertCategoryExists(dto.categoryId);

    const row = await this.prisma.$transaction(async (tx) => {
      // 品牌名在事务内锁读（P0-A，2026-10-26）：改名事务对 brands 行持 FOR UPDATE，
      // 这里的 FOR SHARE 与之互斥，保证 searchText 用的名字与"改名重算"看到的是同一个版本
      const brandName = dto.brandId ? await this.brandNameOf(tx, dto.brandId) : null;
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
              creatorId: BigInt(operator.sub),
            },
          }),
        {
          unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '商品编码已存在，请刷新编码后重试' },
          fk: { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '所选单位/分类/品牌不存在或已被删除，请刷新后重试' },
        },
      );
      if (dto.initialQty != null && dec(dto.initialQty).gt(0)) {
        await this.inventory.initStock(tx, {
          productId: Number(created.id),
          qty: dto.initialQty,
          operatorId: Number(operator.sub),
        });
      }
      // 价格历史首行（from = null 表建档；进货价无权限/未填不落行）
      await recordPriceHistory(tx, created.id, operator.username, [
        { target: 'sale', from: null, to: dto.salePrice },
        { target: 'purchase', from: null, to: dto.purchasePrice ?? null },
      ]);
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
        purchasePrice: true,
        status: true,
        unitId: true,
        brandId: true,
        spec: true,
        aliases: true,
        categoryId: true,
        minStock: true,
        maxStock: true,
        remark: true,
        brand: { select: { name: true } },
      },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }
    // 差量语义（2026-10-24 契约收敛）：undefined = 不改动，显式 null/[] = 清空。
    // 先把 dto 与库内现值合并成全量终态，再走 toProductData（与手工建档/导入同一映射），
    // searchText 随终态重建；undefined 字段不参与覆盖。
    const brandIdFinal =
      dto.brandId !== undefined ? dto.brandId : before.brandId != null ? Number(before.brandId) : null;
    // 品牌/单位引用只拦"换绑到停用档案"（沿用原值放行）；分类无启停态，仅存在性校验。
    // 这里的品牌名只服务于"编辑查重"（下面 dupKey 比对）与换绑字段级报错；落库用的名字
    // 在事务内锁读（P0-A，见 $transaction 内注释），两者刻意分开
    let brandNameForDup: string | null;
    if (dto.brandId === null) {
      brandNameForDup = null;
    } else if (dto.brandId === undefined) {
      brandNameForDup = before.brand?.name ?? null;
    } else {
      brandNameForDup = await this.brandNameOf(
        this.prisma,
        dto.brandId,
        BigInt(dto.brandId) === before.brandId,
      );
    }
    const unitChanged = BigInt(dto.unitId) !== before.unitId;
    await this.assertUnitExists(dto.unitId, !unitChanged);
    // 单位是库存度量衡（2026-10-08 定稿）：有库存或流水的商品换单位 = 存量数量语义
    // 静默漂移，拦截；需要换单位请先清零库存走调整，或新建商品
    if (unitChanged) {
      const [stock, records] = await Promise.all([
        this.prisma.inventory.count({ where: { productId: BigInt(id), qty: { not: 0 } } }),
        this.prisma.inventoryRecord.count({ where: { productId: BigInt(id) }, take: 1 }),
      ]);
      if (stock > 0 || records > 0) {
        throw new BizException(
          ERR.PRODUCT.HAS_STOCK,
          '商品已有库存或出入库流水，单位不可修改；请先清零库存走调整，或新建商品',
        );
      }
    }
    if (dto.categoryId != null) await this.assertCategoryExists(dto.categoryId);

    // 合并终态（dto 覆盖非 undefined 项，其余取库内现值；类型还原：bigint→number、
    // Decimal→string、逗号串→别名数组）——差量契约下 toProductData 必须吃终态而非 dto
    const aliasesFinal = dto.aliases !== undefined ? dto.aliases : splitAliasColumn(before.aliases);
    const minStockFinal = dto.minStock !== undefined ? dto.minStock : before.minStock != null ? before.minStock.toString() : null;
    const maxStockFinal = dto.maxStock !== undefined ? dto.maxStock : before.maxStock != null ? before.maxStock.toString() : null;
    if (
      minStockFinal != null &&
      maxStockFinal != null &&
      dec(minStockFinal).gt(dec(maxStockFinal))
    ) {
      // 契约 refine 只看得见 dto 内的两值；差量下「传一半 + 库里另一半」要在此复检
      throw new BizException(ERR.VALIDATION.FAILED, '库存下限不能大于上限');
    }

    // 编辑时查重（REQUIREMENTS 3.1，2026-10-25）：身份键（名称|规格|品牌，与建档同一
    // dupKey 规范化口径）任一变化才比对——身份键未变的编辑（如仅改价）不触发，避免
    // 历史遗留的重复品每次编辑都被骚扰；候选排除自身；confirmed=true = 弹窗确认后
    // 重发（与新建同款逃生口）。软提示语义同建档：并发窗口由编码唯一索引兜底（B7）
    const specFinal = dto.spec !== undefined ? dto.spec : before.spec;
    if (
      !dto.confirmed &&
      dupKeyOf(dto.name, specFinal, brandNameForDup) !==
        dupKeyOf(before.name, before.spec, before.brand?.name ?? null)
    ) {
      const dup = await this.query.duplicateCheck(
        { name: dto.name, spec: specFinal ?? '', brandName: brandNameForDup ?? '' },
        id,
      );
      if (dup.level !== 'none') {
        throw new BizException(
          ERR.PRODUCT.DUPLICATE_SUSPECT,
          dup.level === 'strong'
            ? '已存在高度疑似重复的商品，请确认是否仍要保存'
            : '已存在同名商品，请确认是否仍要这样保存',
          dup,
        );
      }
    }

    const row = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          // 品牌名在事务内锁读（P0-A，2026-10-26）：若沿用原品牌则 brandIdFinal 与 before.brandId
          // 相同，仍需按最新已提交名重算 searchText——改名事务可能刚把名字改掉，用 before.brand.name
          // 会写回旧名。FOR SHARE 与改名的 FOR UPDATE 互斥，两种交错都不留窗口
          const brandName =
            brandIdFinal != null
              ? await this.brandNameOf(tx, brandIdFinal, BigInt(brandIdFinal) === before.brandId)
              : null;
          const updated = await tx.product.update({
            where: { id: BigInt(id) },
            data: {
              ...toProductData({
                code: dto.code,
                name: dto.name,
                aliases: aliasesFinal,
                spec: specFinal,
                categoryId:
                  dto.categoryId !== undefined
                    ? dto.categoryId
                    : before.categoryId != null
                      ? Number(before.categoryId)
                      : null,
                brandId: brandIdFinal,
                brandName,
                unitId: dto.unitId,
                salePrice: dto.salePrice,
                minStock: minStockFinal,
                maxStock: maxStockFinal,
                status: dto.status !== undefined ? dto.status : before.status,
                remark: dto.remark !== undefined ? dto.remark : before.remark,
              }),
              ...purchasePriceInput(dto.purchasePrice, operator),
            },
          });
          // 价格历史：表单改价与行内改价同口径收口（数值未变不落行；清空不落行见收口注释）
          await recordPriceHistory(tx, updated.id, operator.username, [
            { target: 'sale', from: before.salePrice.toString(), to: dto.salePrice },
            {
              target: 'purchase',
              from: before.purchasePrice != null ? before.purchasePrice.toString() : null,
              to: dto.purchasePrice ?? null,
            },
          ]);
          return updated;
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
        // confirmed=true = 编辑防重弹窗确认后放行（3.1 要求留痕，同建档）
        ...(dto.confirmed ? { duplicateConfirmed: true } : {}),
        before: { name: before.name, salePrice: before.salePrice.toString(), status: before.status },
        after: { name: row.name, salePrice: row.salePrice.toString(), status: row.status },
      },
      ip,
    });
    return this.query.detail(Number(row.id), operator);
  }

  // ---------------- 单品快速改价（列表行内） ----------------

  /**
   * 零售店主路径（REQUIREMENTS 3.1，2026-09-24）：售价/进货价至少一项，值未变的字段不写；
   * 契约已锁形态与 > 0，moneyText 收口 canonical 两位后落库。进货价为字段级权限
   * （路由 Guard 只挂 product.manage，含进货价目标在此二次校验 product.cost，铁律 12）。
   * 成本四件套为流水推导结果（铁律 9），改价永不触碰。
   */
  async updatePrice(
    dto: ProductUpdatePriceDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    if (dto.purchasePrice != null && !hasPermission(operator, 'product.cost')) {
      throw new BizException(ERR.AUTH.FORBIDDEN, '无进货价管理权限，不能修改进货价');
    }
    const before = await this.prisma.product.findUnique({
      where: { id: BigInt(dto.id) },
      select: { code: true, name: true, salePrice: true, purchasePrice: true },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }

    const saleFrom = moneyText(before.salePrice.toString());
    const purchaseFrom =
      before.purchasePrice != null ? moneyText(before.purchasePrice.toString()) : null;
    const data: { salePrice?: string; purchasePrice?: string } = {};
    if (dto.salePrice != null && dto.salePrice !== saleFrom) data.salePrice = moneyText(dto.salePrice);
    if (dto.purchasePrice != null && dto.purchasePrice !== purchaseFrom) {
      data.purchasePrice = moneyText(dto.purchasePrice);
    }
    if (data.salePrice != null || data.purchasePrice != null) {
      const row = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            const updated = await tx.product.update({ where: { id: BigInt(dto.id) }, data });
            await recordPriceHistory(tx, updated.id, operator.username, [
              { target: 'sale', from: saleFrom, to: dto.salePrice ?? null },
              { target: 'purchase', from: purchaseFrom, to: dto.purchasePrice ?? null },
            ]);
            return updated;
          }),
        {
          notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
        },
      );
      // 改价留痕（REQUIREMENTS 178）：before/after 全量可追溯
      await this.opLog.log({
        userId: BigInt(operator.sub),
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.PRODUCT_UPDATE_PRICE,
        targetId: row.id,
        targetDesc: `商品改价 ${row.name}（${row.code}）`,
        detail: {
          before: { salePrice: saleFrom, purchasePrice: purchaseFrom },
          after: {
            salePrice: moneyText(row.salePrice.toString()),
            purchasePrice: row.purchasePrice != null ? moneyText(row.purchasePrice.toString()) : null,
          },
        },
        ip,
      });
    }
    return this.query.detail(dto.id, operator);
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
      select: { id: true, name: true, status: true },
    });
    if (!unit) {
      throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '所选单位不存在或已被删除，请重新选择');
    }
    if (unit.status === UNIT_STATUS.DISABLED && !retained) {
      // 文案单源（2026-10-26）：与品牌停用/导入行级反馈同一份 disabledMessage
      throw new BizException(ERR.PRODUCT.UNIT_DISABLED, disabledMessage('单位', unit.name));
    }
  }

  // categoryId 存在性校验：拦截"分类刚被删除、表单仍持旧 id"的提交（未分类 = null 不校验）
  private async assertCategoryExists(categoryId: number): Promise<void> {
    const category = await this.prisma.category.findUnique({
      where: { id: BigInt(categoryId) },
      select: { id: true },
    });
    if (!category) {
      throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '所选分类不存在或已被删除，请重新选择');
    }
  }

  // 品牌名（searchText 计算用）：存在性即校验（不存在的品牌直接 409）；停用仅拦新引用。
  // 2026-10-26（P0-A）：改为 FOR SHARE 锁读——改名事务持 FOR UPDATE，二者互斥，保证
  // 落库的 searchText 与并发改名不产生"旧名冻结"。事务内调用时锁持到事务提交，
  // 事务外调用（仅用于编辑查重比对）等价于一次性读，无副作用
  private async brandNameOf(
    db: BrandLockDb,
    brandId: number,
    retained = false,
  ): Promise<string | null> {
    const brand = await lockBrandReference(db, BigInt(brandId));
    if (!brand) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '所选品牌不存在');
    if (brand.status === BRAND_STATUS.DISABLED && !retained) {
      throw new BizException(ERR.PRODUCT.BRAND_DISABLED, disabledMessage('品牌', brand.name));
    }
    return brand.name;
  }
}
