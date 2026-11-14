import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { ProductDeleteDto } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec } from '../../../common/utils/money.js';
import { PRODUCT_CAS } from './product-reference.js';
import { productAuditSnapshot } from './product-shared.js';
import { deleteProductsCore } from './product-db.js';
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
