import { Injectable } from '@nestjs/common';
import { ERR, INVENTORY_BIZ_TYPES, type InventoryAdjustCreateDto } from '@butler/api-contracts';
import { exactQuantity, isZeroDecimal } from '@butler/money-kernel';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { OperationLogService } from '../../common/logger/operation-log.service.js';
import type { AuthUser } from '../../common/security/auth-context.js';
import { lockProductForEdit } from '../product/item/product-lock.js';
import { withWriteTx } from '../../common/db/write-tx.js';
import { toDbId } from '../../common/utils/wire-id.js';
import { adjustCreateLogEntry, buildAdjustRecordRemark } from './inventory-plan.js';
import { changeStock } from './inventory-stock.js';

@Injectable()
export class InventoryAdjustService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async create(dto: InventoryAdjustCreateDto, operator: AuthUser) {
    const qty = exactQuantity(dto.changeQty);
    if (isZeroDecimal(qty)) throw new BizException(ERR.VALIDATION.FAILED, '调整数量不能为 0');
    const productId = toDbId(dto.productId);
    const recordRemark = buildAdjustRecordRemark(qty, dto.reason, dto.remark);

    return withWriteTx(this.prisma, { context: 'adjustCreate' }, async (tx) => {
      const product = await lockProductForEdit(tx, productId);
      if (!product) throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在');
      const { beforeQty, afterQty } = await changeStock(tx, {
        productId,
        changeQty: qty,
        bizType: INVENTORY_BIZ_TYPES.ADJUST,
        operatorId: operator.id,
        remark: recordRemark,
      });
      await this.opLog.log(
        adjustCreateLogEntry(operator, productId, product.name, {
          beforeQty,
          afterQty,
          changeQty: qty,
          reason: dto.reason,
          userRemark: dto.remark ?? null,
          recordRemark,
        }),
        { tx },
      );
      return { afterQty };
    });
  }
}
