import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PRICE_TARGET,
} from '@butler/api-contracts';
import type { ProductDto, ProductUpdatePriceDto } from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { exactMoney, exactMoneyNullable } from '@butler/money-kernel';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { exactNonNegativeMoney } from '../../../common/money/values.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import { PRODUCT_NOT_FOUND } from './product-guard.js';
import { loadProductDetailRow, toProductDto } from './product-row.js';
import { recordPriceHistory, sameDecimalValue } from './product-write.js';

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
      purchaseFrom: exactMoneyNullable(current.purchase_price),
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
