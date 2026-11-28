import { ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { ProductDeleteDto } from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, throwVersionConflict } from '../../../common/crud/cas.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import {
  PRODUCT_CAS,
  PRODUCT_NOT_FOUND,
  PRODUCT_VERSION_CONFLICT,
} from './product-guard.js';
import { assertProductNotInUse } from './product-in-use.js';
import {
  productAuditColumns,
  productAuditSnapshot,
  type ProductLockedRow,
} from './product-row.js';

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
        notFound: PRODUCT_NOT_FOUND,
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

        const lockedRows = await tx.$queryRaw<ProductLockedRow[]>`
          SELECT id, version, ${productAuditColumns()}
          FROM products
          WHERE id = ${productId}
          FOR UPDATE
        `;
        const locked = lockedRows[0];
        if (!locked) {
          throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
        }
        if (locked.version !== dto.version) {
          throwVersionConflict({
            domain: 'product',
            ...PRODUCT_VERSION_CONFLICT,
            currentVersion: locked.version,
            expectedVersion: dto.version,
          });
        }

        const stockQty = await this.inventory.lockExistingStockRows(tx, [productId]);
        await assertProductNotInUse(
          tx,
          productId,
          stockQty.get(String(productId)) ?? null,
          'delete',
        );

        await this.inventory.purgeZeroStockRows(tx, [productId]);
        await tx.product.deleteMany({ where: { id: productId } });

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
}
