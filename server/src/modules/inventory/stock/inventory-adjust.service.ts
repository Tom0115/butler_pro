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

@Injectable()
export class InventoryAdjustService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async create(dto: InventoryAdjustCreateDto, operator: JwtUserPayload, ip: string) {
    const qty = dec(dto.changeQty);
    if (qty.isZero()) throw new BizException(ERR.VALIDATION.FAILED, '调整数量不能为 0');
    const product = await this.prisma.product.findUnique({
      where: { id: BigInt(dto.productId) },
      select: { name: true },
    });
    if (!product) throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在');

    const direction = qty.isNegative() ? '报损' : '报溢';
    const remark = `${direction}（${dto.reason}）${dto.remark ? `：${dto.remark}` : ''}`;

    return withIdempotency(
      this.prisma,
      {
        userId: BigInt(operator.sub),
        scope: IDEMPOTENCY_SCOPE.INVENTORY_ADJUST_CREATE,
        key: dto.idempotencyKey,
        requestHash: hashIdempotencyRequest(dto),
      },
      async (tx) => {
        const { afterQty } = await this.inventory.changeStock(tx, {
          productId: BigInt(dto.productId),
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
            targetId: BigInt(dto.productId),
            targetDesc: `商品「${product.name}」${remark}`,
            detail: { changeQty: dto.changeQty, reason: dto.reason },
            ip,
          },
          { tx },
        );
        return { response: { afterQty } };
      },
    );
  }
}
