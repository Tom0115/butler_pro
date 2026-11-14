import { Injectable } from '@nestjs/common';
import { AUTO_CODE_RESERVED_MESSAGE, ERR, LOG_ACTIONS, LOG_MODULES, isReservedAutoCode } from '@butler/api-contracts';
import type { ProductDto, ProductUpdateDto } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec } from '../../../common/utils/money.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, requireCasRow } from '../../../common/crud/cas.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import {
  PRODUCT_CAS,
  PRODUCT_FK_GUARD,
  assertUnitExists,
  lockProductBrand,
  lockProductCategory,
  lockProductUnit,
  productUniqueGuard,
} from './product-reference.js';
import { productAuditSnapshot, toProductDto, type ProductEditableInput } from './product-shared.js';
import { findReferencedProductIds, loadProductDetailRow } from './product-db.js';
import { assertProductNotBlocked, classifyProductDeleteBlock } from './product-delete-eligibility.js';
import { buildProductUpdatePatch, idEquals, type ProductUpdateBefore } from './product-update-patch.js';
import { recordPriceHistory, type PriceChange } from './product-price-history.js';

const PRODUCT_DERIVED_COLUMNS = new Set<string>([
  'searchText',
  'dupKey',
  'nameNorm',
  'specNorm',
]);

type UpdateContext = {
  before: ProductUpdateBefore;
  input: ProductEditableInput;
  data: Record<string, unknown>;
  changed: string[];
  unitChanged: boolean;
};

@Injectable()
export class ProductUpdateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async update(dto: ProductUpdateDto, operator: JwtUserPayload): Promise<ProductDto> {
    return withWriteTx(
      this.prisma,
      {
        ...productUniqueGuard(dto.code ?? ''),
        ...PRODUCT_FK_GUARD,
        context: 'productUpdate',
      },
      async (tx) => {
        const ctx = await this.loadUpdateContext(tx, dto);
        if (ctx.changed.length === 0) {
          return toProductDto(await loadProductDetailRow(tx, BigInt(dto.id)));
        }
        await this.lockUpdateTargets(tx, dto, ctx);
        await this.assertUnitChangeAllowed(tx, dto, ctx);
        return this.persistUpdate(tx, dto, ctx, operator);
      },
    );
  }

  private async loadUpdateContext(
    tx: Prisma.TransactionClient,
    dto: ProductUpdateDto,
  ): Promise<UpdateContext> {
    const before = await tx.product.findUnique({
      where: { id: BigInt(dto.id) },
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
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }
    assertCasVersion(before, PRODUCT_CAS, dto.version);

    if (dto.code !== undefined && dto.code !== before.code && isReservedAutoCode(dto.code)) {
      throw new BizException(ERR.VALIDATION.FAILED, AUTO_CODE_RESERVED_MESSAGE);
    }

    const { input, data, changed } = buildProductUpdatePatch(before, dto);
    const unitChanged = dto.unitId !== undefined && !idEquals(dto.unitId, before.unitId);

    if (dto.unitId !== undefined) {
      await assertUnitExists(tx, dto.unitId, !unitChanged);
    }
    if (
      input.minStock != null &&
      input.maxStock != null &&
      dec(input.minStock).gt(dec(input.maxStock))
    ) {
      throw new BizException(ERR.VALIDATION.FAILED, '库存下限不能大于上限');
    }

    return { before, input, data, changed, unitChanged };
  }

  private async lockUpdateTargets(
    tx: Prisma.TransactionClient,
    dto: ProductUpdateDto,
    ctx: UpdateContext,
  ): Promise<void> {
    const categoryChanged =
      dto.categoryId !== undefined && !idEquals(dto.categoryId, ctx.before.categoryId);
    if (categoryChanged && dto.categoryId != null) {
      await lockProductCategory(tx, dto.categoryId);
    }

    const brandChanged = dto.brandId !== undefined && !idEquals(dto.brandId, ctx.before.brandId);
    if (brandChanged && ctx.input.brandId != null) {
      await lockProductBrand(tx, ctx.input.brandId, false);
    }
    if (ctx.unitChanged) {
      await lockProductUnit(tx, dto.unitId as number);
    }
  }

  private async assertUnitChangeAllowed(
    tx: Prisma.TransactionClient,
    dto: ProductUpdateDto,
    ctx: UpdateContext,
  ): Promise<void> {
    if (!ctx.unitChanged) return;
    const lockedRow = await tx.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM products WHERE id = ${BigInt(dto.id)} FOR UPDATE
    `;
    if (lockedRow.length === 0) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }
    const { qty } = await this.inventory.lockStockRow(tx, BigInt(dto.id), { ensure: false });
    const records = await tx.inventoryRecord.count({
      where: { productId: BigInt(dto.id) },
    });
    const refs = (await findReferencedProductIds(tx, [BigInt(dto.id)])).get(BigInt(dto.id)) ?? 0;
    const block = classifyProductDeleteBlock({
      hasStock: !dec(qty).isZero(),
      recordCount: records,
      refCount: refs,
    });
    assertProductNotBlocked(block, { qty, recordCount: records, refCount: refs }, 'unit');
  }

  private async persistUpdate(
    tx: Prisma.TransactionClient,
    dto: ProductUpdateDto,
    ctx: UpdateContext,
    operator: JwtUserPayload,
  ): Promise<ProductDto> {
    const rows = await tx.product.updateManyAndReturn({
      where: { id: BigInt(dto.id), version: dto.version },
      data: { ...ctx.data, version: { increment: 1 } },
    });

    const updated = await requireCasRow(
      rows[0] ?? null,
      () =>
        tx.product.findUnique({
          where: { id: BigInt(dto.id) },
          select: { version: true },
        }),
      PRODUCT_CAS,
      dto.version,
    );

    const priceChanges: PriceChange[] = [];
    if (dto.salePrice !== undefined && 'salePrice' in ctx.data) {
      priceChanges.push({
        target: 'sale',
        from: ctx.before.salePrice.toString(),
        to: dto.salePrice,
      });
    }
    if ('purchasePrice' in ctx.data) {
      let purchaseFromBefore: string | null = null;
      if (ctx.before.purchasePrice != null) purchaseFromBefore = ctx.before.purchasePrice.toString();
      priceChanges.push({
        target: 'purchase',
        from: purchaseFromBefore,
        to: dto.purchasePrice ?? null,
      });
    }
    if (priceChanges.length > 0) {
      await recordPriceHistory(tx, updated.id, operator.username, priceChanges);
    }

    const detailRow = await loadProductDetailRow(tx, updated.id);
    await this.opLog.log(
      {
        userId: BigInt(operator.sub),
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.PRODUCT_UPDATE,
        targetId: updated.id,
        targetDesc: `商品 ${updated.name}（${updated.code}）`,
        detail: {
          before: productAuditSnapshot(ctx.before),
          after: productAuditSnapshot(updated),
          changed: ctx.changed.filter((key) => !PRODUCT_DERIVED_COLUMNS.has(key)),
        },
      },
      { tx },
    );
    return toProductDto(detailRow);
  }
}
