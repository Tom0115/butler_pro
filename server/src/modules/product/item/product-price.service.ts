import { ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { ProductDto, ProductUpdatePriceDto } from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { exactMoney, exactMoneyNullable } from '@butler/money-kernel';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import { PRODUCT_NOT_FOUND } from './product-guard.js';
import {
  loadProductDetailRow,
  productAuditColumns,
  productAuditSnapshot,
  toProductDto,
  type ProductAuditRow,
} from './product-row.js';
import { recordPriceHistory } from './product-write.js';
import {
  normalizeNextPrices,
  resolvePriceUpdate,
  type ExpectedPrices,
  type LockedPrices,
} from './product-price-plan.js';

const PRICE_CHANGED_MESSAGE = '价格已被他人修改，请刷新后重试';

type LockedPriceRow = ProductAuditRow & { id: bigint };

@Injectable()
export class ProductPriceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async updatePrice(dto: ProductUpdatePriceDto, operator: AuthUser): Promise<ProductDto> {
    const next = normalizeNextPrices(dto);
    const expected: ExpectedPrices = {
      expectedSalePrice: dto.expectedSalePrice,
      expectedPurchasePrice: dto.expectedPurchasePrice,
    };

    return withWriteTx(
      this.prisma,
      { notFound: PRODUCT_NOT_FOUND, context: 'productUpdatePrice' },
      async (tx) => {
        const id = toDbId(dto.id);
        const lockedRow = await this.lockPriceRow(tx, id);
        const locked: LockedPrices = {
          salePrice: exactMoney(lockedRow.salePrice),
          purchasePrice: exactMoneyNullable(lockedRow.purchasePrice),
        };
        const plan = resolvePriceUpdate({ next, expected, locked });

        if (plan.kind === 'conflict') {
          throw new BizException(ERR.PRODUCT.PRICE_CHANGED, PRICE_CHANGED_MESSAGE, plan.current);
        }
        if (plan.kind === 'noop') {
          return toProductDto(await loadProductDetailRow(tx, id));
        }

        const updated = await tx.product.update({
          where: { id },
          data: { ...plan.patch, version: { increment: 1 } },
        });
        await recordPriceHistory(tx, id, operator.username, plan.changes);
        const row = await loadProductDetailRow(tx, id);
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_UPDATE_PRICE,
            targetId: id,
            targetDesc: `商品改价 ${row.name}（${row.code}）`,
            detail: {
              before: productAuditSnapshot(lockedRow),
              after: productAuditSnapshot(updated),
              changed: plan.changedFields,
            },
          },
          { tx },
        );
        return toProductDto(row);
      },
    );
  }

  private async lockPriceRow(tx: Prisma.TransactionClient, id: bigint): Promise<LockedPriceRow> {
    const rows = await tx.$queryRaw<LockedPriceRow[]>`
      SELECT p.id, ${productAuditColumns('p')}
      FROM products p WHERE p.id = ${id} FOR NO KEY UPDATE
    `;
    const row = rows[0];
    if (!row) {
      throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
    }
    return row;
  }
}
