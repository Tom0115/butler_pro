import { Injectable } from '@nestjs/common';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type { InventoryAdjustCreateDto } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from './inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { exactQuantity, isNegDecimal, isZeroDecimal } from '@butler/money-kernel';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { lockProductForEdit } from '../../product/item/product-lock.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { toDbId } from '../../../common/utils/wire-id.js';

@Injectable()
export class InventoryAdjustService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async create(dto: InventoryAdjustCreateDto, operator: AuthUser) {
    const qty = exactQuantity(dto.changeQty);
    if (isZeroDecimal(qty)) throw new BizException(ERR.VALIDATION.FAILED, '调整数量不能为 0');
    const productId = toDbId(dto.productId);
    const direction = isNegDecimal(qty) ? '报损' : '报溢';
    const remark = `${direction}（${dto.reason}）${dto.remark ? `：${dto.remark}` : ''}`;
    if (remark.length > 200) {
      throw new BizException(ERR.VALIDATION.FAILED, '备注过长，请缩短后重试');
    }

    return withWriteTx(this.prisma, { context: 'adjustCreate' }, async (tx) => {
      const product = await lockProductForEdit(tx, productId);
      if (!product) throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在');
      const { beforeQty, afterQty } = await this.inventory.changeStock(tx, {
        productId,
        changeQty: qty,
        bizType: INVENTORY_BIZ_TYPES.ADJUST,
        operatorId: operator.id,
        remark,
      });
      await this.opLog.log(
        {
          userId: operator.id,
          username: operator.username,
          module: LOG_MODULES.INVENTORY,
          action: LOG_ACTIONS.ADJUST_CREATE,
          targetId: productId,
          targetDesc: `商品「${product.name}」${remark}`,
          detail: {
            before: { qty: beforeQty },
            after: { qty: afterQty },
            changeQty: qty,
            reason: dto.reason,
            remark: dto.remark ?? null,
          },
        },
        { tx },
      );
      return { afterQty };
    });
  }
}
