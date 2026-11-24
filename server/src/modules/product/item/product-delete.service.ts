import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { ProductDeleteDto } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { PRODUCT_CAS } from './product-reference.js';
import { productAuditSnapshot, type ProductDeleteRow } from './product-shared.js';
import { deleteProductsCore } from './product-db.js';
import { assertProductNotBlockedByDb } from './product-block-guard.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion } from '../../../common/crud/cas.js';
import { toDbId } from '../../../common/utils/wire-id.js';

@Injectable()
export class ProductDeleteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async delete(dto: ProductDeleteDto, operator: AuthUser): Promise<{ success: true }> {
    const productId = toDbId(dto.id);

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

        const outcome = await deleteProductsCore(
          tx,
          this.inventory,
          [productId],
          { id: productId, version: dto.version },
          (rows, stockQty) => this.assertDeletable(tx, rows, stockQty),
        );
        const locked = outcome.rows[0];
        if (!locked) {
          throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
        }
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_DELETE,
            targetId: productId,
            targetDesc: `商品 ${locked.name}（${locked.code}）`,
            detail: { snapshot: productAuditSnapshot(locked) },
          },
          { tx },
        );
        return { success: true as const };
      },
    );
  }

  private async assertDeletable(
    tx: Prisma.TransactionClient,
    lockedRows: readonly ProductDeleteRow[],
    stockQty: ReadonlyMap<string, string>,
  ): Promise<void> {
    const locked = lockedRows[0];
    if (!locked) return;
    const qty = stockQty.get(String(locked.id)) ?? null;
    await assertProductNotBlockedByDb(tx, locked.id, qty, 'delete');
  }
}
