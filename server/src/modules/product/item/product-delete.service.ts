import type { ProductDeleteDto } from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { purgeZeroStockRows } from '../../inventory/inventory-stock.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import type { AuthUser } from '../../../common/security/auth-context.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/db/write-tx.js';
import { casExpect } from '../../../common/crud/cas.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import { PRODUCT_CAS, PRODUCT_DELETE_GUARD, PRODUCT_NOT_FOUND } from './product-guard.js';
import {
  assertProductNotInUse,
  loadProductUsageFacts,
} from './product-in-use.js';
import { productDeleteLogEntry } from './product-audit.js';
import { brandNameOf } from './product-row.js';

@Injectable()
export class ProductDeleteService {
  constructor(
    private readonly prisma: PrismaService,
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
        casExpect(facts.row, PRODUCT_CAS, dto.version);
        assertProductNotInUse(facts, 'delete');

        await purgeZeroStockRows(tx, [productId]);
        await tx.product.deleteMany({ where: { id: productId } });

        const brandName = await brandNameOf(tx, facts.row.brandId);
        await this.opLog.log(productDeleteLogEntry(operator, { ...facts.row, brandName }), { tx });
        return { success: true as const };
      },
    );
  }
}
