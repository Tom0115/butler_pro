import {
  composeAdjustRecordRemark,
  ERR,
  INVENTORY_ADJUST_DIRECTIONS,
  LOG_ACTIONS,
  formatProductLabel,
  LOG_MODULES,
  STOCK_WARNING,
  TEXT_LIMITS,
  type InventoryAdjustReason,
  type StockWarning,
  type StockWarningType,
} from '@butler/api-contracts';
import { cmpDecimal, exactQuantity, isNegDecimal, type DecInput } from '@butler/money-kernel';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import type { AuthUser } from '../../common/security/auth-context.js';
import type { OperationLogEntry } from '../../common/logger/operation-log.js';

export function classifyStockWarning(
  qty: DecInput,
  minStock: DecInput | null,
  maxStock: DecInput | null,
): StockWarningType | null {
  const qtyExact = exactQuantity(qty);
  if (isNegDecimal(qtyExact)) return STOCK_WARNING.NEGATIVE;
  if (minStock != null && cmpDecimal(qtyExact, exactQuantity(minStock)) < 0) return STOCK_WARNING.LOW;
  if (maxStock != null && cmpDecimal(qtyExact, exactQuantity(maxStock)) > 0) return STOCK_WARNING.HIGH;
  return null;
}

export function stockWarningConditionSql(
  effQty: Prisma.Sql,
  minStockCol: Prisma.Sql,
  maxStockCol: Prisma.Sql,
  warning: StockWarning,
): Prisma.Sql {
  const negative = Prisma.sql`(${effQty} < 0)`;
  const low = Prisma.sql`(${effQty} >= 0 AND ${minStockCol} IS NOT NULL AND ${effQty} < ${minStockCol})`;
  const high = Prisma.sql`(${effQty} >= 0 AND ${maxStockCol} IS NOT NULL AND ${effQty} > ${maxStockCol})`;
  const warned = Prisma.sql`(${negative} OR ${low} OR ${high})`;
  switch (warning) {
    case STOCK_WARNING.NEGATIVE:
      return negative;
    case STOCK_WARNING.LOW:
      return low;
    case STOCK_WARNING.HIGH:
      return high;
    case STOCK_WARNING.WARNED:
      return warned;
    case STOCK_WARNING.NORMAL:
      return Prisma.sql`NOT ${warned}`;
  }
}

export function buildAdjustRecordRemark(
  changeQty: DecInput,
  reason: InventoryAdjustReason,
  userRemark: string | null,
): string {
  const direction = isNegDecimal(exactQuantity(changeQty))
    ? INVENTORY_ADJUST_DIRECTIONS.LOSS
    : INVENTORY_ADJUST_DIRECTIONS.SURPLUS;
  const remark = composeAdjustRecordRemark(direction, reason, userRemark);
  if (remark.length > TEXT_LIMITS.remark) {
    throw new BizException(ERR.VALIDATION.FAILED, '备注过长，请缩短后重试');
  }
  return remark;
}

type AdjustOperator = Pick<AuthUser, 'id' | 'username'>;

export function adjustCreateLogEntry(
  operator: AdjustOperator,
  product: { id: bigint; name: string; spec: string | null; code: string; brandName: string | null },
  input: {
    beforeQty: string;
    afterQty: string;
    changeQty: string;
    reason: InventoryAdjustReason;
    userRemark: string | null;
    recordRemark: string;
  },
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.INVENTORY,
    action: LOG_ACTIONS.ADJUST_CREATE,
    targetId: product.id,
    targetDesc: `商品 ${formatProductLabel(product)}${input.recordRemark}`,
    detail: {
      before: { qty: input.beforeQty },
      after: { qty: input.afterQty },
      changeQty: input.changeQty,
      reason: input.reason,
      remark: input.userRemark,
    },
  };
}
