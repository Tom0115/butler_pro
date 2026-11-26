import { Injectable } from '@nestjs/common';
import { ERR, PRICE_TARGET, PRODUCT_STATUS } from '@butler/api-contracts';
import type { ProductStatus } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { dec } from '@butler/money-kernel';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { PRODUCT_FK_GUARD, productUniqueGuard } from './product-reference.js';
import { lockBrandRow, lockCategoryRow, lockUnitRow } from '../dictionaries/reference-lock.js';
import { assertCodeShape } from './product-code.js';
import { purchasePriceInput, toProductData, type ProductEditableInput } from './product-shared.js';
import { recordPriceHistory } from './product-price-history.js';

export interface InsertProductSource {
  code?: string;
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

export interface InsertProductInput extends ProductEditableInput {
  purchasePrice?: string | null;
  initialQty?: string | null;
  creatorId: bigint;
}

export function buildInsertInput(source: InsertProductSource, code?: string): InsertProductInput {
  return {
    ...source,
    code: code ?? source.code ?? '',
    aliases: source.aliases ?? [],
    spec: source.spec ?? null,
    categoryId: source.categoryId ?? null,
    brandId: source.brandId ?? null,
    minStock: source.minStock ?? null,
    maxStock: source.maxStock ?? null,
    status: source.status ?? PRODUCT_STATUS.ENABLED,
    remark: source.remark ?? null,
    initialQty: source.initialQty ?? null,
  };
}

interface InsertProductOptions {
  codeGenerated?: boolean;
}

interface InsertProductResult {
  id: bigint;
  code: string;
}

@Injectable()
export class ProductInsertService {
  constructor(private readonly inventory: InventoryService) {}

  async insert(
    tx: Prisma.TransactionClient,
    input: InsertProductInput,
    opts: InsertProductOptions,
    operator: AuthUser,
  ): Promise<InsertProductResult> {
    assertCodeShape(input.code, { generated: opts.codeGenerated });

    const initialQty = input.initialQty == null ? null : dec(input.initialQty);
    if (initialQty?.isNegative()) {
      throw new BizException(ERR.VALIDATION.FAILED, '期初库存不能为负');
    }

    if (input.categoryId != null) await lockCategoryRow(tx, input.categoryId);
    if (input.brandId != null) await lockBrandRow(tx, input.brandId);
    await lockUnitRow(tx, input.unitId);

    const purchase = purchasePriceInput(input.purchasePrice);

    const data = {
      ...toProductData(input),
      ...purchase,
      creatorId: input.creatorId,
    };

    const created = await guardDb(
      () =>
        tx.product.create({
          data,
          select: { id: true, code: true },
        }),
      { ...productUniqueGuard(input.code), ...PRODUCT_FK_GUARD },
    );

    if (initialQty?.gt(0)) {
      await this.inventory.initStock(tx, {
        productId: created.id,
        qty: initialQty.toString(),
        operatorId: operator.id,
      });
    }

    await recordPriceHistory(tx, created.id, operator.username, [
      { target: PRICE_TARGET.SALE, from: null, to: input.salePrice },
      { target: PRICE_TARGET.PURCHASE, from: null, to: purchase.purchasePrice ?? null },
    ]);

    return created;
  }
}
