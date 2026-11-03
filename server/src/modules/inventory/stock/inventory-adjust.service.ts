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
import { dec } from '../../../common/utils/money.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { applyStatementBudget } from '../../../common/db/statement-budget.js';

// 报损报溢（REQUIREMENTS 3.3 库存调整）：管理员手工 ± 数量 + 原因（破损/过期/赠品/失窃）+ 备注，走 changeStock（B1 唯一入口）产生 adjust 流水，无独立调整单表（5.3 未设）；原因与说明合并写入流水 remark 便于追溯，报损致负库存不拦截（C2）。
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

    const { afterQty } = await this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      return this.inventory.changeStock(tx, {
        productId: dto.productId,
        changeQty: dto.changeQty,
        bizType: INVENTORY_BIZ_TYPES.ADJUST,
        operatorId: Number(operator.sub),
        remark,
      });
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.INVENTORY,
      action: LOG_ACTIONS.ADJUST_CREATE,
      targetId: BigInt(dto.productId),
      targetDesc: `商品「${product.name}」${remark}`,
      detail: { changeQty: dto.changeQty, reason: dto.reason },
      ip,
    });
    return { afterQty };
  }
}
