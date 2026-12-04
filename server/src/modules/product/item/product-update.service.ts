import {
  AUTO_CODE_RESERVED_MESSAGE,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PRICE_TARGET,
  isReservedAutoCode,
} from '@butler/api-contracts';
import type { ProductDto, ProductUpdateDto } from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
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
        from: ctx.before.salePrice.toString(),
        to: ctx.data.salePrice,
      });
    }
    if (ctx.data.purchasePrice !== undefined) {
      priceChanges.push({
        target: PRICE_TARGET.PURCHASE,
        from: ctx.before.purchasePrice != null ? ctx.before.purchasePrice.toString() : null,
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
