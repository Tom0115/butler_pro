import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { ProductDeleteDto } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { PRODUCT_CAS, PRODUCT_NOT_FOUND, PRODUCT_VERSION_CONFLICT } from './product-reference.js';
import { productAuditSnapshot } from './product-shared.js';
import { assertProductNotBlockedByDb } from './product-block-guard.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, throwVersionConflict } from '../../../common/crud/cas.js';
import { toDbId } from '../../../common/utils/wire-id.js';

interface LockedProductRow {
  id: bigint;
  version: number;
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  unitId: bigint;
  minStock: string | null;
  maxStock: string | null;
  salePrice: string;
  purchasePrice: string | null;
  status: string;
  remark: string | null;
}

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

        const lockedRows = await tx.$queryRaw<LockedProductRow[]>`
          SELECT id, version, code, name, spec, aliases,
                 category_id AS "categoryId",
                 brand_id AS "brandId",
                 unit_id AS "unitId",
                 min_stock::text AS "minStock",
                 max_stock::text AS "maxStock",
                 sale_price::text AS "salePrice",
                 purchase_price::text AS "purchasePrice",
                 status::text AS "status",
                 remark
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

        const stockQty = await this.inventory.lockStockRows(tx, [productId]);
        await assertProductNotBlockedByDb(
          tx,
          productId,
          stockQty.get(String(productId)) ?? null,
          'delete',
        );

        await this.inventory.purgeZeroStock(tx, [productId]);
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
