import { Injectable } from '@nestjs/common';
import {
  ERR,
  IDEMPOTENCY_SCOPE,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type { InventoryAdjustCreateDto } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from './inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { dec } from '../../../common/utils/money.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { withIdempotency } from '../../../common/idempotency-lite/with-idempotency.js';
import { hashIdempotencyRequest } from '../../../common/idempotency-lite/request-hash.js';
import { lockProductForEdit } from '../../../common/db/lock-products.js';

@Injectable()
export class InventoryAdjustService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async create(dto: InventoryAdjustCreateDto, operator: JwtUserPayload) {
    const qty = dec(dto.changeQty);
    if (qty.isZero()) throw new BizException(ERR.VALIDATION.FAILED, '调整数量不能为 0');
    const productId = BigInt(dto.productId);
    const direction = qty.isNegative() ? '报损' : '报溢';
    const remark = `${direction}（${dto.reason}）${dto.remark ? `：${dto.remark}` : ''}`;
    if (remark.length > 200) {
      throw new BizException(ERR.VALIDATION.FAILED, '备注过长，请缩短后重试');
    }

    return withIdempotency(
      this.prisma,
      {
        userId: BigInt(operator.sub),
        scope: IDEMPOTENCY_SCOPE.INVENTORY_ADJUST_CREATE,
        key: dto.idempotencyKey,
        requestHash: hashIdempotencyRequest(dto),
      },
      async (tx) => {
        const product = await lockProductForEdit(tx, productId);
        if (!product) throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在');
        const { beforeQty, afterQty } = await this.inventory.changeStock(tx, {
          productId,
          changeQty: dto.changeQty,
          bizType: INVENTORY_BIZ_TYPES.ADJUST,
          operatorId: BigInt(operator.sub),
          remark,
        });
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.INVENTORY,
            action: LOG_ACTIONS.ADJUST_CREATE,
            targetId: productId,
            targetDesc: `商品「${product.name}」${remark}`,
            detail: {
              before: { qty: beforeQty },
              after: { qty: afterQty },
              changeQty: dto.changeQty,
              reason: dto.reason,
              remark: dto.remark ?? null,
            },
          },
          { tx },
        );
        return { response: { afterQty } };
      },
    );
  }
}
