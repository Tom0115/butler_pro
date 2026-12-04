import {
  AUTO_CODE_RESERVED_MESSAGE,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PRICE_TARGET,
  isReservedAutoCode,
} from '@butler/api-contracts';
import type {
  ProductDto,
  ProductUpdateDto,
  ProductUpdatePriceDto,
} from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { exactMoney } from '@butler/money-kernel';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { exactNonNegativeMoney } from '../../../common/money/values.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, requireCasRow } from '../../../common/crud/cas.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import {
  assertUnitExists,
  lockBrandRow,
  lockCategoryRow,
  lockUnitRow,
} from '../dictionaries/reference-lock.js';
import {
  PRODUCT_CAS,
  PRODUCT_FK_GUARD,
  PRODUCT_NOT_FOUND,
  productUniqueGuard,
} from './product-guard.js';
import { assertCodeShape } from './product-code.js';
import { assertProductNotInUse } from './product-in-use.js';
import { loadProductDetailRow, productAuditSnapshot, toProductDto } from './product-row.js';
import {
  recordPriceHistory,
  sameDecimalValue,
  type PriceChange,
} from './product-write.js';
import {
  buildProductUpdatePatch,
  PRODUCT_DERIVED_COLUMNS,
  type ComparableKey,
  type ProductUpdateBefore,
  type ProductUpdateData,
} from './product-diff.js';

type UpdateContext = {
  id: bigint;
  version: number;
  before: ProductUpdateBefore;
  data: ProductUpdateData;
  changed: ComparableKey[];
  beforeUnitName: string | null;
  afterUnitName: string | null;
};

@Injectable()
export class ProductUpdateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async update(dto: ProductUpdateDto, operator: AuthUser): Promise<ProductDto> {
    return withWriteTx(
      this.prisma,
      {
        ...productUniqueGuard(dto.code ?? ''),
        ...PRODUCT_FK_GUARD,
        context: 'productUpdate',
      },
      async (tx) => {
        const ctx = await this.buildUpdateContext(tx, dto);
        if (ctx.changed.length === 0) {
          return toProductDto(await loadProductDetailRow(tx, ctx.id));
        }
        await this.lockChangedDictionaryRows(tx, ctx);
        await this.assertUnitChangeEligible(tx, ctx);
        return this.applyUpdate(tx, ctx, operator);
      },
    );
  }

  private async buildUpdateContext(
    tx: Prisma.TransactionClient,
    dto: ProductUpdateDto,
  ): Promise<UpdateContext> {
    const id = toDbId(dto.id);
    const before = await tx.product.findUnique({
      where: { id },
      select: {
        code: true,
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
        searchText: true,
        dupKey: true,
        nameNorm: true,
        specNorm: true,
        version: true,
      },
    });
    if (!before) {
      throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
    }
    assertCasVersion(before, PRODUCT_CAS, dto.version);

    if (dto.code !== undefined && dto.code !== before.code) {
      if (isReservedAutoCode(dto.code)) {
        throw new BizException(ERR.VALIDATION.FAILED, AUTO_CODE_RESERVED_MESSAGE);
      }
      assertCodeShape(dto.code, { origin: 'manual' });
    }

    const { data, changed } = buildProductUpdatePatch(before, dto);

    if (dto.unitId !== undefined) {
      await assertUnitExists(tx, dto.unitId, data.unitId === undefined);
    }

    return {
      id,
      version: dto.version,
      before,
      data,
      changed,
      beforeUnitName: null,
      afterUnitName: null,
    };
  }

  private async lockChangedDictionaryRows(
    tx: Prisma.TransactionClient,
    ctx: UpdateContext,
  ): Promise<void> {
    if (ctx.data.categoryId != null) {
      await lockCategoryRow(tx, ctx.data.categoryId);
    }
    if (ctx.data.brandId != null) {
      await lockBrandRow(tx, ctx.data.brandId, false);
    }
    if (ctx.data.unitId !== undefined) {
      ctx.beforeUnitName = await lockUnitRow(tx, ctx.before.unitId, true);
      ctx.afterUnitName = await lockUnitRow(tx, ctx.data.unitId);
    }
  }

  private async assertUnitChangeEligible(
    tx: Prisma.TransactionClient,
    ctx: UpdateContext,
  ): Promise<void> {
    if (ctx.data.unitId === undefined) return;
    const lockedRow = await tx.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM products WHERE id = ${ctx.id} FOR UPDATE
    `;
    if (lockedRow.length === 0) {
      throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
    }
    const qty = await this.inventory.findLockedStockQty(tx, ctx.id);
    await assertProductNotInUse(tx, ctx.id, qty, 'unit');
  }

  private async applyUpdate(
    tx: Prisma.TransactionClient,
    ctx: UpdateContext,
    operator: AuthUser,
  ): Promise<ProductDto> {
    const rows = await tx.product.updateManyAndReturn({
      where: { id: ctx.id, version: ctx.version },
      data: { ...ctx.data, version: { increment: 1 } },
    });

    const updated = await requireCasRow(
      rows[0] ?? null,
      () =>
        tx.product.findUnique({
          where: { id: ctx.id },
          select: { version: true },
        }),
      PRODUCT_CAS,
      ctx.version,
    );

    const priceChanges: PriceChange[] = [];
    if (ctx.data.salePrice !== undefined) {
      priceChanges.push({
        target: PRICE_TARGET.SALE,
        from: exactMoney(ctx.before.salePrice),
        to: ctx.data.salePrice,
      });
    }
    if (ctx.data.purchasePrice !== undefined) {
      priceChanges.push({
        target: PRICE_TARGET.PURCHASE,
        from: ctx.before.purchasePrice != null ? exactMoney(ctx.before.purchasePrice) : null,
        to: ctx.data.purchasePrice,
      });
    }
    if (priceChanges.length > 0) {
      await recordPriceHistory(tx, updated.id, operator.username, priceChanges);
    }

    const detailRow = await loadProductDetailRow(tx, updated.id);
    const businessChanged = ctx.changed.filter((key) => !PRODUCT_DERIVED_COLUMNS.has(key));
    const derivedOnly = businessChanged.length === 0 && ctx.changed.length > 0;
    await this.opLog.log(
      {
        userId: operator.id,
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.PRODUCT_UPDATE,
        targetId: updated.id,
        targetDesc: `商品 ${updated.name}（${updated.code}）`,
        detail: {
          before: productAuditSnapshot(ctx.before),
          after: productAuditSnapshot(updated),
          changed: businessChanged,
          ...(ctx.data.unitId !== undefined
            ? {
                unitChange: {
                  from: ctx.beforeUnitName,
                  to: ctx.afterUnitName,
                  pricesRetained: true,
                },
              }
            : {}),
          ...(derivedOnly ? { derivedRebuild: true } : {}),
        },
      },
      { tx },
    );
    return toProductDto(detailRow);
  }
}

const PRICE_CHANGED_MESSAGE = '价格已被他人修改，请刷新后重试';

type PriceContext = {
  id: bigint;
  saleFrom: string;
  purchaseFrom: string | null;
};

type PricePatch = {
  data: { salePrice?: string; purchasePrice?: string | null };
  saleTo: string;
  purchaseTo: string | null;
};

@Injectable()
export class ProductPriceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async updatePrice(dto: ProductUpdatePriceDto, operator: AuthUser): Promise<ProductDto> {
    let nextSalePrice: string | undefined;
    if (dto.salePrice !== undefined) {
      if (dto.expectedSalePrice === undefined) {
        throw new BizException(ERR.VALIDATION.FAILED, '改价必须携带期望售价');
      }
      nextSalePrice = exactNonNegativeMoney(dto.salePrice, '零售价');
    }
    let nextPurchasePrice: string | null | undefined;
    if (dto.purchasePrice !== undefined) {
      if (dto.expectedPurchasePrice === undefined) {
        throw new BizException(ERR.VALIDATION.FAILED, '改价必须携带期望进货价');
      }
      nextPurchasePrice =
        dto.purchasePrice == null ? null : exactNonNegativeMoney(dto.purchasePrice, '进货价');
    }

    return withWriteTx(
      this.prisma,
      {
        notFound: PRODUCT_NOT_FOUND,
        context: 'productUpdatePrice',
      },
      async (tx) => {
        const ctx = await this.loadPriceContext(tx, dto);
        this.assertExpectedPrices(dto, ctx);
        const patch = this.buildPricePatch(
          { salePrice: nextSalePrice, purchasePrice: nextPurchasePrice },
          ctx,
        );
        if (patch.data.salePrice === undefined && patch.data.purchasePrice === undefined) {
          return toProductDto(await loadProductDetailRow(tx, ctx.id));
        }
        return this.persistPriceUpdate(tx, ctx, patch, operator);
      },
    );
  }

  private async loadPriceContext(
    tx: Prisma.TransactionClient,
    dto: ProductUpdatePriceDto,
  ): Promise<PriceContext> {
    const id = toDbId(dto.id);
    const locked = await tx.$queryRaw<
      Array<{ sale_price: string; purchase_price: string | null }>
    >`
      SELECT sale_price::text AS sale_price, purchase_price::text AS purchase_price
      FROM products WHERE id = ${id} FOR NO KEY UPDATE
    `;
    const current = locked[0];
    if (!current) {
      throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
    }
    return {
      id,
      saleFrom: exactMoney(current.sale_price),
      purchaseFrom: current.purchase_price != null ? exactMoney(current.purchase_price) : null,
    };
  }

  private assertExpectedPrices(dto: ProductUpdatePriceDto, ctx: PriceContext): void {
    if (
      dto.expectedSalePrice !== undefined &&
      !sameDecimalValue(dto.expectedSalePrice, ctx.saleFrom)
    ) {
      throw new BizException(ERR.PRODUCT.PRICE_CHANGED, PRICE_CHANGED_MESSAGE, {
        salePrice: ctx.saleFrom,
        purchasePrice: ctx.purchaseFrom,
      });
    }
    if (
      dto.expectedPurchasePrice !== undefined &&
      !sameDecimalValue(dto.expectedPurchasePrice, ctx.purchaseFrom)
    ) {
      throw new BizException(ERR.PRODUCT.PRICE_CHANGED, PRICE_CHANGED_MESSAGE, {
        salePrice: ctx.saleFrom,
        purchasePrice: ctx.purchaseFrom,
      });
    }
  }

  private buildPricePatch(
    next: { salePrice?: string; purchasePrice?: string | null },
    ctx: PriceContext,
  ): PricePatch {
    const data: PricePatch['data'] = {};
    let saleTo = ctx.saleFrom;
    let purchaseTo = ctx.purchaseFrom;

    if (next.salePrice !== undefined && !sameDecimalValue(next.salePrice, ctx.saleFrom)) {
      saleTo = next.salePrice;
      data.salePrice = saleTo;
    }
    if (next.purchasePrice !== undefined && !sameDecimalValue(next.purchasePrice, ctx.purchaseFrom)) {
      purchaseTo = next.purchasePrice;
      data.purchasePrice = next.purchasePrice;
    }
    return { data, saleTo, purchaseTo };
  }

  private async persistPriceUpdate(
    tx: Prisma.TransactionClient,
    ctx: PriceContext,
    patch: PricePatch,
    operator: AuthUser,
  ): Promise<ProductDto> {
    const updated = await tx.product.update({
      where: { id: ctx.id },
      data: { ...patch.data, version: { increment: 1 } },
    });

    await recordPriceHistory(tx, updated.id, operator.username, [
      { target: PRICE_TARGET.SALE, from: ctx.saleFrom, to: patch.saleTo },
      { target: PRICE_TARGET.PURCHASE, from: ctx.purchaseFrom, to: patch.purchaseTo },
    ]);
    const row = await loadProductDetailRow(tx, updated.id);

    let afterPurchasePrice: string | null = null;
    if (row.purchasePrice != null) afterPurchasePrice = exactMoney(row.purchasePrice);

    await this.opLog.log(
      {
        userId: operator.id,
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.PRODUCT_UPDATE_PRICE,
        targetId: updated.id,
        targetDesc: `商品改价 ${row.name}（${row.code}）`,
        detail: {
          before: { salePrice: ctx.saleFrom, purchasePrice: ctx.purchaseFrom },
          after: {
            salePrice: exactMoney(row.salePrice),
            purchasePrice: afterPurchasePrice,
          },
        },
      },
      { tx },
    );
    return toProductDto(row);
  }
}
