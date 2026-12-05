import { PRICE_TARGET, PRODUCT_STATUS } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { Injectable } from '@nestjs/common';
import { exactNonNegativeQuantity } from '../../../common/money/values.js';
import { guardDb } from '../../../common/prisma/translate-db-error.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { assertCreationCode, type ProductCodeOrigin } from './product-code-dispenser.js';
import { lockBrandRow, lockCategoryRow, lockUnitRow } from '../dictionaries/reference-lock.js';
import { PRODUCT_FK_GUARD, productUniqueGuard } from './product-guard.js';
import {
  buildProductWriteRow,
  recordPriceHistory,
  type ProductEditableInput,
} from './product-write.js';

export interface ProductCreationFields {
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
  remark?: string | null;
  initialQty?: string | null;
}

export interface ProductCreationInput {
  editable: ProductEditableInput;
  openingQty: string | null;
  creatorId: bigint;
  codeOrigin: ProductCodeOrigin;
}

interface InsertProductResult {
  id: bigint;
  code: string;
  openingQty: string | null;
}

export function toCreationInput(
  fields: ProductCreationFields,
  opts: { code: string; codeOrigin: ProductCodeOrigin; creatorId: bigint },
): ProductCreationInput {
  return {
    editable: {
      code: opts.code,
      name: fields.name,
      aliases: fields.aliases ?? [],
      spec: fields.spec ?? null,
      categoryId: fields.categoryId ?? null,
      brandId: fields.brandId ?? null,
      unitId: fields.unitId,
      salePrice: fields.salePrice,
      purchasePrice: fields.purchasePrice ?? null,
      minStock: fields.minStock ?? null,
      maxStock: fields.maxStock ?? null,
      status: PRODUCT_STATUS.ENABLED,
      remark: fields.remark ?? null,
    },
    openingQty: fields.initialQty ?? null,
    creatorId: opts.creatorId,
    codeOrigin: opts.codeOrigin,
  };
}

@Injectable()
export class ProductInsertService {
  constructor(private readonly inventory: InventoryService) {}

  async applyCreation(
    tx: Prisma.TransactionClient,
    input: ProductCreationInput,
    operator: AuthUser,
  ): Promise<InsertProductResult> {
    const editable = input.editable;
    const openingQty =
      input.openingQty == null ? null : exactNonNegativeQuantity(input.openingQty, '期初库存');

    assertCreationCode(editable.code, input.codeOrigin);

    if (editable.categoryId != null) await lockCategoryRow(tx, editable.categoryId);
    if (editable.brandId != null) await lockBrandRow(tx, editable.brandId);
    await lockUnitRow(tx, editable.unitId);

    const data = {
      ...buildProductWriteRow(editable),
      creatorId: input.creatorId,
    };

    const created = await guardDb(
      () =>
        tx.product.create({
          data,
          select: { id: true, code: true },
        }),
      { ...productUniqueGuard(editable.code), ...PRODUCT_FK_GUARD },
    );

    if (openingQty != null) {
      await this.inventory.applyOpeningStock(tx, {
        productId: created.id,
        qty: openingQty,
        operatorId: operator.id,
      });
    }

    await recordPriceHistory(tx, created.id, operator.username, [
      { target: PRICE_TARGET.SALE, from: null, to: editable.salePrice },
      { target: PRICE_TARGET.PURCHASE, from: null, to: data.purchasePrice },
    ]);

    return { id: created.id, code: created.code, openingQty };
  }
}
