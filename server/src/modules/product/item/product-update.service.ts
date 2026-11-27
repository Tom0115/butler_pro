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
  ProductStatus,
  ProductUpdateDto,
  ProductUpdatePriceDto,
} from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { dec, exactMoney } from '@butler/money-kernel';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, requireCasRow } from '../../../common/crud/cas.js';
import { buildSearchText } from '../../../common/utils/search-text.js';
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
  assertProductNotInUse,
  canonicalAliases,
  canonicalSearchText,
  loadProductDetailRow,
  decimalEquals,
  DUP_SEPARATOR,
  productAuditSnapshot,
  productUniqueGuard,
  purchasePriceInput,
  recordPriceHistory,
  splitAliasColumn,
  toProductData,
  toProductDto,
  type PriceChange,
  type ProductEditableInput,
} from './product-data.js';

export interface ProductUpdateBefore {
  code: string;
  name: string;
  salePrice: Prisma.Decimal;
  purchasePrice: Prisma.Decimal | null;
  status: ProductStatus;
  unitId: bigint;
  brandId: bigint | null;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  minStock: Prisma.Decimal | null;
  maxStock: Prisma.Decimal | null;
  remark: string | null;
  searchText: string;
  dupKey: string;
  nameNorm: string | null;
  specNorm: string | null;
}

type ProductWriteData = ReturnType<typeof toProductData> & { purchasePrice?: string | null };

interface ProductUpdatePatch {
  input: ProductEditableInput;
  data: Record<string, unknown>;
  changed: string[];
  dupKey: string;
}

export function idEquals(a: unknown, b: unknown): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === 'number' || typeof b === 'number') return a === b;
  return toDbId(a as string | bigint) === toDbId(b as string | bigint);
}

function mergeProductInput(
  before: ProductUpdateBefore,
  dto: ProductUpdateDto,
): ProductEditableInput {
  return {
    code: dto.code !== undefined ? dto.code : before.code,
    name: dto.name !== undefined ? dto.name : before.name,
    aliases: dto.aliases !== undefined ? dto.aliases : splitAliasColumn(before.aliases),
    spec: dto.spec !== undefined ? dto.spec : before.spec,
    categoryId:
      dto.categoryId !== undefined
        ? dto.categoryId == null
          ? null
          : toDbId(dto.categoryId)
        : before.categoryId,
    brandId:
      dto.brandId !== undefined
        ? dto.brandId == null
          ? null
          : toDbId(dto.brandId)
        : before.brandId,
    unitId: dto.unitId !== undefined ? toDbId(dto.unitId) : before.unitId,
    salePrice: dto.salePrice !== undefined ? dto.salePrice : before.salePrice.toString(),
    minStock:
      dto.minStock !== undefined
        ? dto.minStock
        : before.minStock != null
          ? before.minStock.toString()
          : null,
    maxStock:
      dto.maxStock !== undefined
        ? dto.maxStock
        : before.maxStock != null
          ? before.maxStock.toString()
          : null,
    status: dto.status !== undefined ? dto.status : before.status,
    remark: dto.remark !== undefined ? dto.remark : before.remark,
  };
}

type ComparableKey = keyof ProductWriteData & keyof ProductUpdateBefore;

const TEXT_KEYS = ['code', 'name', 'spec', 'status', 'remark'] as const satisfies readonly ComparableKey[];
const ID_KEYS = ['categoryId', 'brandId', 'unitId'] as const satisfies readonly ComparableKey[];
const MONEY_KEYS = ['salePrice'] as const satisfies readonly ComparableKey[];
const QUANTITY_KEYS = ['minStock', 'maxStock'] as const satisfies readonly ComparableKey[];
const DERIVED_KEYS = ['searchText', 'dupKey', 'nameNorm', 'specNorm'] as const satisfies readonly ComparableKey[];

function collectProductChanges(
  write: ProductWriteData,
  before: ProductUpdateBefore,
): { data: Record<string, unknown>; changed: string[] } {
  const data: Record<string, unknown> = {};
  const changed: string[] = [];
  const keep = <K extends ComparableKey>(key: K, equal: boolean) => {
    if (!equal) {
      data[key] = write[key];
      changed.push(key);
    }
  };
  for (const key of TEXT_KEYS) keep(key, write[key] === before[key]);
  keep(
    'aliases',
    canonicalAliases(splitAliasColumn(write.aliases)).join(DUP_SEPARATOR) ===
      canonicalAliases(splitAliasColumn(before.aliases)).join(DUP_SEPARATOR),
  );
  for (const key of ID_KEYS) keep(key, write[key] === before[key]);
  for (const key of MONEY_KEYS) keep(key, decimalEquals(write[key], before[key]));
  for (const key of QUANTITY_KEYS) keep(key, decimalEquals(write[key], before[key]));
  if (write.purchasePrice !== undefined) {
    keep('purchasePrice', decimalEquals(write.purchasePrice, before.purchasePrice));
  }
  for (const key of DERIVED_KEYS) {
    if (key === 'searchText') {
      const beforeAliases = splitAliasColumn(before.aliases);
      const beforeAsStored = buildSearchText({
        name: before.name,
        code: before.code,
        spec: before.spec,
        aliases: beforeAliases,
      });
      const expected =
        before.searchText === beforeAsStored
          ? canonicalSearchText({
              name: before.name,
              code: before.code,
              spec: before.spec,
              aliases: beforeAliases,
            })
          : before.searchText;
      keep('searchText', write.searchText === expected);
      continue;
    }
    keep(key, write[key] === before[key]);
  }
  return { data, changed };
}

export function buildProductUpdatePatch(
  before: ProductUpdateBefore,
  dto: ProductUpdateDto,
): ProductUpdatePatch {
  const input = mergeProductInput(before, dto);
  const write: ProductWriteData = {
    ...toProductData(input),
    ...purchasePriceInput(dto.purchasePrice),
  };
  const { data, changed } = collectProductChanges(write, before);
  return { input, data, changed, dupKey: write.dupKey };
}

const PRODUCT_DERIVED_COLUMNS = new Set<string>(DERIVED_KEYS);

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

  async update(dto: ProductUpdateDto, operator: AuthUser): Promise<ProductDto> {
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
          return toProductDto(await loadProductDetailRow(tx, toDbId(dto.id)));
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
      where: { id: toDbId(dto.id) },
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
      await lockCategoryRow(tx, dto.categoryId);
    }

    const brandChanged = dto.brandId !== undefined && !idEquals(dto.brandId, ctx.before.brandId);
    if (brandChanged && ctx.input.brandId != null) {
      await lockBrandRow(tx, ctx.input.brandId, false);
    }
    if (ctx.unitChanged) {
      await lockUnitRow(tx, ctx.input.unitId);
    }
  }

  private async assertUnitChangeAllowed(
    tx: Prisma.TransactionClient,
    dto: ProductUpdateDto,
    ctx: UpdateContext,
  ): Promise<void> {
    if (!ctx.unitChanged) return;
    const lockedRow = await tx.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM products WHERE id = ${toDbId(dto.id)} FOR UPDATE
    `;
    if (lockedRow.length === 0) {
      throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
    }
    const qty = await this.inventory.findLockedStockQty(tx, toDbId(dto.id));
    await assertProductNotInUse(tx, toDbId(dto.id), qty, 'unit');
  }

  private async persistUpdate(
    tx: Prisma.TransactionClient,
    dto: ProductUpdateDto,
    ctx: UpdateContext,
    operator: AuthUser,
  ): Promise<ProductDto> {
    const rows = await tx.product.updateManyAndReturn({
      where: { id: toDbId(dto.id), version: dto.version },
      data: { ...ctx.data, version: { increment: 1 } },
    });

    const updated = await requireCasRow(
      rows[0] ?? null,
      () =>
        tx.product.findUnique({
          where: { id: toDbId(dto.id) },
          select: { version: true },
        }),
      PRODUCT_CAS,
      dto.version,
    );

    const priceChanges: PriceChange[] = [];
    if (dto.salePrice !== undefined && 'salePrice' in ctx.data) {
      priceChanges.push({
        target: PRICE_TARGET.SALE,
        from: ctx.before.salePrice.toString(),
        to: dto.salePrice,
      });
    }
    if ('purchasePrice' in ctx.data) {
      let purchaseFromBefore: string | null = null;
      if (ctx.before.purchasePrice != null) purchaseFromBefore = ctx.before.purchasePrice.toString();
      priceChanges.push({
        target: PRICE_TARGET.PURCHASE,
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
        userId: operator.id,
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
    if (dto.salePrice !== undefined && dto.expectedSalePrice === undefined) {
      throw new BizException(ERR.VALIDATION.FAILED, '改价必须携带期望售价');
    }
    if (dto.purchasePrice !== undefined && dto.expectedPurchasePrice === undefined) {
      throw new BizException(ERR.VALIDATION.FAILED, '改价必须携带期望进货价');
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
        const patch = this.buildPricePatch(dto, ctx);
        if (patch.data.salePrice === undefined && patch.data.purchasePrice === undefined) {
          return toProductDto(await loadProductDetailRow(tx, ctx.id));
        }
        return this.persistPriceUpdate(tx, dto, ctx, patch, operator);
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
      !decimalEquals(dto.expectedSalePrice, ctx.saleFrom)
    ) {
      throw new BizException(ERR.PRODUCT.PRICE_CHANGED, PRICE_CHANGED_MESSAGE, {
        salePrice: ctx.saleFrom,
        purchasePrice: ctx.purchaseFrom,
      });
    }
    if (
      dto.expectedPurchasePrice !== undefined &&
      !decimalEquals(dto.expectedPurchasePrice, ctx.purchaseFrom)
    ) {
      throw new BizException(ERR.PRODUCT.PRICE_CHANGED, PRICE_CHANGED_MESSAGE, {
        salePrice: ctx.saleFrom,
        purchasePrice: ctx.purchaseFrom,
      });
    }
  }

  private buildPricePatch(dto: ProductUpdatePriceDto, ctx: PriceContext): PricePatch {
    const data: PricePatch['data'] = {};
    let saleTo = ctx.saleFrom;
    let purchaseTo = ctx.purchaseFrom;

    if (dto.salePrice !== undefined && !decimalEquals(dto.salePrice, ctx.saleFrom)) {
      saleTo = exactMoney(dto.salePrice);
      data.salePrice = saleTo;
    }
    if (dto.purchasePrice !== undefined) {
      const next = dto.purchasePrice == null ? null : exactMoney(dto.purchasePrice);
      if (!decimalEquals(next, ctx.purchaseFrom)) {
        purchaseTo = next;
        data.purchasePrice = next;
      }
    }
    return { data, saleTo, purchaseTo };
  }

  private async persistPriceUpdate(
    tx: Prisma.TransactionClient,
    dto: ProductUpdatePriceDto,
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
    if (row.purchasePrice != null) afterPurchasePrice = exactMoney(row.purchasePrice.toString());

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
            salePrice: exactMoney(row.salePrice.toString()),
            purchasePrice: afterPurchasePrice,
          },
        },
      },
      { tx },
    );
    return toProductDto(row);
  }
}
