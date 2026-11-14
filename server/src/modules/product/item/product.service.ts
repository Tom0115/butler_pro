import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type {
  ProductDeleteDto,
  ProductDto,
  ProductUpdatePriceDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec, moneyText } from '../../../common/utils/money.js';
import { PRODUCT_CAS } from './product-reference.js';
import { productAuditSnapshot } from './product-shared.js';
import { deleteProductsCore } from './product-db.js';
import { recordPriceHistory } from './product-price-history.js';
import { toProductDto } from './product-shared.js';
import { loadProductDetailRow } from './product-db.js';
import { findReferencedProductIds } from './product-db.js';
import { assertProductNotBlocked, classifyProductDeleteBlock } from './product-delete-eligibility.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion } from '../../../common/crud/cas.js';

@Injectable()
export class ProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}


  async updatePrice(
    dto: ProductUpdatePriceDto,
    operator: JwtUserPayload,
  ): Promise<ProductDto> {
    const id = BigInt(dto.id);
    if (dto.salePrice !== undefined && dto.expectedSalePrice === undefined) {
      throw new BizException(ERR.VALIDATION.FAILED, '改价必须携带期望售价');
    }
    if (dto.purchasePrice !== undefined && dto.expectedPurchasePrice === undefined) {
      throw new BizException(ERR.VALIDATION.FAILED, '改价必须携带期望进货价');
    }

    return withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
        context: 'productUpdatePrice',
      },
      async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ sale_price: string; purchase_price: string | null }>
        >`
          SELECT sale_price::text AS sale_price, purchase_price::text AS purchase_price
          FROM products WHERE id = ${id} FOR NO KEY UPDATE
        `;
        const current = locked[0];
        if (!current) {
          throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
        }
        const saleFrom = moneyText(current.sale_price);
        let purchaseFrom: string | null = null;
        if (current.purchase_price != null) purchaseFrom = moneyText(current.purchase_price);
        const priceChangedMessage = '价格已被他人修改，请刷新后重试';

        if (
          dto.expectedSalePrice !== undefined &&
          !dec(dto.expectedSalePrice).equals(dec(saleFrom))
        ) {
          throw new BizException(ERR.PRODUCT.PRICE_CHANGED, priceChangedMessage, {
            salePrice: saleFrom,
            purchasePrice: purchaseFrom,
          });
        }
        if (dto.expectedPurchasePrice !== undefined) {
          let mismatch: boolean;
          if (dto.expectedPurchasePrice == null) {
            mismatch = purchaseFrom != null;
          } else {
            mismatch =
              purchaseFrom == null || !dec(dto.expectedPurchasePrice).equals(dec(purchaseFrom));
          }
          if (mismatch) {
            throw new BizException(ERR.PRODUCT.PRICE_CHANGED, priceChangedMessage, {
              salePrice: saleFrom,
              purchasePrice: purchaseFrom,
            });
          }
        }

        const data: { salePrice?: string; purchasePrice?: string | null } = {};
        if (dto.salePrice != null && !dec(dto.salePrice).equals(dec(saleFrom))) {
          data.salePrice = moneyText(dto.salePrice);
        }
        if (dto.purchasePrice !== undefined) {
          let nextPurchase: string | null = null;
          if (dto.purchasePrice != null) nextPurchase = moneyText(dto.purchasePrice);
          let purchaseChanged: boolean;
          if (nextPurchase == null) {
            purchaseChanged = purchaseFrom != null;
          } else {
            purchaseChanged = purchaseFrom == null || !dec(nextPurchase).equals(dec(purchaseFrom));
          }
          if (purchaseChanged) data.purchasePrice = nextPurchase;
        }
        if (data.salePrice === undefined && data.purchasePrice === undefined) {
          return toProductDto(await loadProductDetailRow(tx, id));
        }

        const updated = await tx.product.update({
          where: { id },
          data: { ...data, version: { increment: 1 } },
        });

        let saleTo = saleFrom;
        if (data.salePrice !== undefined) saleTo = data.salePrice;
        let purchaseTo = purchaseFrom;
        if (data.purchasePrice !== undefined) purchaseTo = data.purchasePrice;
        await recordPriceHistory(tx, updated.id, operator.username, [
          { target: 'sale', from: saleFrom, to: saleTo },
          { target: 'purchase', from: purchaseFrom, to: purchaseTo },
        ]);
        const row = await loadProductDetailRow(tx, updated.id);

        let afterPurchasePrice: string | null = null;
        if (row.purchasePrice != null) afterPurchasePrice = moneyText(row.purchasePrice.toString());

        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_UPDATE_PRICE,
            targetId: updated.id,
            targetDesc: `商品改价 ${row.name}（${row.code}）`,
            detail: {
              before: { salePrice: saleFrom, purchasePrice: purchaseFrom },
              after: {
                salePrice: moneyText(row.salePrice.toString()),
                purchasePrice: afterPurchasePrice,
              },
            },
          },
          { tx },
        );
        return toProductDto(row);
      },
    );
  }

  async delete(
    dto: ProductDeleteDto,
    operator: JwtUserPayload,
  ): Promise<{ success: true }> {
    const productId = BigInt(dto.id);

    return withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },

        fk: {
          code: ERR.PRODUCT.IN_USE,
          message:
            '删除瞬间有新的库存或单据挂上了该商品，本次未删除，请刷新后重试；长期不用可改为停用',
        },
        context: 'productDelete',
      },
      async (tx) => {
        const before = await tx.product.findUnique({
          where: { id: productId },
          select: { id: true, version: true },
        });
        assertCasVersion(before, PRODUCT_CAS, dto.version);

        const assertEligible = async (
          lockedRows: readonly { id: bigint; name: string; code: string }[],
        ): Promise<void> => {
          const locked = lockedRows[0];
          if (!locked) return;
          const refCount =
            (await findReferencedProductIds(tx, [locked.id])).get(locked.id) ?? 0;
          const inv = await tx.inventory.findUnique({
            where: { productId: locked.id },
            select: { qty: true },
          });
          const hasStock = inv != null && !dec(inv.qty).isZero();
          const recordCount = await tx.inventoryRecord.count({ where: { productId: locked.id } });
          const block = classifyProductDeleteBlock({ hasStock, recordCount, refCount });
          assertProductNotBlocked(
            block,
            { qty: inv ? String(inv.qty) : null, recordCount, refCount },
            'delete',
          );
        };

        const outcome = await deleteProductsCore(
          tx,
          this.inventory,
          [productId],
          { id: productId, version: dto.version },
          assertEligible,
        );
        const locked = outcome.rows[0];
        if (!locked) {

          throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
        }
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_DELETE,
            targetId: productId,

            targetDesc: `商品 ${locked.name}（${locked.code}）`,
            detail: { before: productAuditSnapshot(locked) },
          },
          { tx },
        );
        return { success: true as const };
      },
    );
  }

}
