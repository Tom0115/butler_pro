import { LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { ProductDeleteDto } from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion } from '../../../common/crud/cas.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import { PRODUCT_CAS, PRODUCT_DELETE_GUARD, PRODUCT_NOT_FOUND } from './product-guard.js';
import {
  assertProductNotInUse,
  loadProductUsageFacts,
} from './product-in-use.js';
import { productAuditSnapshot } from './product-row.js';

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
      { ...PRODUCT_DELETE_GUARD, context: 'productDelete' },
      async (tx) => {
        const facts = (await loadProductUsageFacts(tx, [productId])).get(productId);
        if (!facts) {
          throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
        }
        assertCasVersion(facts.row, PRODUCT_CAS, dto.version);
        assertProductNotInUse(facts, 'delete');

        await this.inventory.purgeZeroStockRows(tx, [productId]);
        await tx.product.deleteMany({ where: { id: productId } });

        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_DELETE,
            targetId: productId,
            targetDesc: `商品 ${facts.row.name}（${facts.row.code}）`,
            detail: { snapshot: productAuditSnapshot(facts.row) },
          },
          { tx },
        );
        return { success: true as const };
      },
    );
  }
}
