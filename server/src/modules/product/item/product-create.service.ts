import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PRICE_TARGET,
  PRODUCT_STATUS,
} from '@butler/api-contracts';
import type {
  ProductCreateDto,
  ProductDto,
  ProductStatus,
} from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { dec, exactQuantity } from '@butler/money-kernel';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService, OPENING_STOCK_NEGATIVE_MESSAGE } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import {
  assertCodeShape,
  isAutoCodeConflict,
  nextAutoCode,
  resyncAutoCodeCounter,
  type ProductCodeOrigin,
} from './product-code.js';
import { lockBrandRow, lockCategoryRow, lockUnitRow } from '../dictionaries/reference-lock.js';
import { PRODUCT_FK_GUARD, productUniqueGuard } from './product-guard.js';
import { loadProductDetailRow, productAuditSnapshot, toProductDto } from './product-row.js';
import {
  purchasePriceInput,
  recordPriceHistory,
  toProductData,
  type ProductEditableInput,
} from './product-write.js';

export interface InsertProductSource {
  name: string;
  aliases?: string[];
  spec?: string | null;
  categoryId?: string | bigint | null;
  brandId?: string | bigint | null;
  unitId: string | bigint;
  salePrice: string;
  purchasePrice?: string | null;
  minStock?: string | null;
  maxStock?: string | null;
  status?: ProductStatus;
  remark?: string | null;
  initialQty?: string | null;
  creatorId: bigint;
}

interface InsertProductOptions {
  code: string;
  origin: ProductCodeOrigin;
}

interface InsertProductResult {
  id: bigint;
  code: string;
}

export function buildInsertInput(source: InsertProductSource, code: string): ProductEditableInput {
  return {
    ...source,
    code,
    aliases: source.aliases ?? [],
    spec: source.spec ?? null,
    categoryId: source.categoryId ?? null,
    brandId: source.brandId ?? null,
    minStock: source.minStock ?? null,
    maxStock: source.maxStock ?? null,
    status: source.status ?? PRODUCT_STATUS.ENABLED,
    remark: source.remark ?? null,
  };
}

@Injectable()
export class ProductInsertService {
  constructor(private readonly inventory: InventoryService) {}

  async applyCreation(
    tx: Prisma.TransactionClient,
    source: InsertProductSource,
    opts: InsertProductOptions,
    operator: AuthUser,
  ): Promise<InsertProductResult> {
    const editable = buildInsertInput(source, opts.code);

    assertCodeShape(editable.code, { origin: opts.origin });

    const initialQty = source.initialQty == null ? null : dec(source.initialQty);
    if (initialQty?.isNegative()) {
      throw new BizException(ERR.VALIDATION.FAILED, OPENING_STOCK_NEGATIVE_MESSAGE);
    }

    if (editable.categoryId != null) await lockCategoryRow(tx, editable.categoryId);
    if (editable.brandId != null) await lockBrandRow(tx, editable.brandId);
    await lockUnitRow(tx, editable.unitId);

    const data = {
      ...toProductData(editable),
      ...purchasePriceInput(source.purchasePrice),
      creatorId: source.creatorId,
    };

    const created = await guardDb(
      () =>
        tx.product.create({
          data,
          select: { id: true, code: true },
        }),
      { ...productUniqueGuard(editable.code), ...PRODUCT_FK_GUARD },
    );

    if (initialQty?.gt(0)) {
      await this.inventory.applyOpeningStock(tx, {
        productId: created.id,
        qty: initialQty.toString(),
        operatorId: operator.id,
      });
    }

    await recordPriceHistory(tx, created.id, operator.username, [
      { target: PRICE_TARGET.SALE, from: null, to: editable.salePrice },
      { target: PRICE_TARGET.PURCHASE, from: null, to: data.purchasePrice ?? null },
    ]);

    return created;
  }
}

@Injectable()
export class ProductCreateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly inserter: ProductInsertService,
  ) {}

  async create(dto: ProductCreateDto, operator: AuthUser): Promise<ProductDto> {
    if (dto.code != null) return this.createWithCode(dto, dto.code, 'manual', operator);

    const firstCode = await nextAutoCode(this.prisma);
    try {
      return await this.createWithCode(dto, firstCode, 'auto', operator);
    } catch (e) {
      if (!isAutoCodeConflict(e)) throw e;
      await resyncAutoCodeCounter(this.prisma);
      return this.createWithCode(dto, await nextAutoCode(this.prisma), 'auto', operator);
    }
  }

  private async createWithCode(
    dto: ProductCreateDto,
    code: string,
    origin: ProductCodeOrigin,
    operator: AuthUser,
  ): Promise<ProductDto> {
    return withWriteTx(
      this.prisma,
      {
        ...PRODUCT_FK_GUARD,
        context: 'productCreate',
      },
      async (tx) => {
        const created = await this.inserter.applyCreation(
          tx,
          { ...dto, creatorId: operator.id },
          { code, origin },
          operator,
        );
        const detail = await loadProductDetailRow(tx, created.id);
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_CREATE,
            targetId: detail.id,
            targetDesc: `商品 ${detail.name}（${detail.code}）`,
            detail: {
              ...(dto.initialQty != null ? { initialQty: exactQuantity(dto.initialQty) } : {}),
              ...(origin === 'auto' ? { codeAutoAssigned: true } : {}),
              snapshot: productAuditSnapshot(detail),
            },
          },
          { tx },
        );
        return toProductDto(detail);
      },
    );
  }
}
