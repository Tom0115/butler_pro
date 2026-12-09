import {
  LOG_ACTIONS,
  LOG_MODULES,
  SALE_DOC_STATUS,
  type LogAction,
  type Settlement,
} from '@butler/api-contracts';
import type { AuthUser } from '../../common/security/auth-context.js';
import type { OperationLogEntry } from '../../common/logger/operation-log.js';

type SaleOperator = Pick<AuthUser, 'id' | 'username'>;

function saleLogEntry(
  operator: SaleOperator,
  action: LogAction,
  targetId: bigint,
  targetDesc: string,
  detail: Record<string, unknown>,
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.SALE,
    action,
    targetId,
    targetDesc,
    detail,
  };
}

export function saleCreateLogEntry(
  operator: SaleOperator,
  orderId: bigint,
  orderNo: string,
  input: { totalAmount: string; discountAmount: string; lines: number },
): OperationLogEntry {
  return saleLogEntry(operator, LOG_ACTIONS.SALES_CREATE, orderId, `销售单 ${orderNo}`, {
    totalAmount: input.totalAmount,
    discountAmount: input.discountAmount,
    lines: input.lines,
  });
}

export type SaleOrderAuditSide = {
  status: string;
  lineCount: number;
  totalAmount: string;
  totalQty: string;
};

export function saleUpdateLogEntry(
  operator: SaleOperator,
  orderId: bigint,
  orderNo: string,
  input: {
    changed: readonly string[];
    before: SaleOrderAuditSide;
    after: SaleOrderAuditSide;
    totalAmount: string;
    lines: number;
    reversedLines: number;
  },
): OperationLogEntry {
  return saleLogEntry(operator, LOG_ACTIONS.SALES_UPDATE, orderId, `销售单 ${orderNo}`, {
    changed: input.changed,
    before: input.before,
    after: input.after,
    totalAmount: input.totalAmount,
    lines: input.lines,
    reversedLines: input.reversedLines,
  });
}

export function saleCancelLogEntry(
  operator: SaleOperator,
  orderId: bigint,
  orderNo: string,
  input: { before: { status: string; lineCount: number }; cancelReason: string | null; reversedLines: number },
): OperationLogEntry {
  return saleLogEntry(operator, LOG_ACTIONS.SALES_CANCEL, orderId, `销售单 ${orderNo}`, {
    before: input.before,
    after: { status: SALE_DOC_STATUS.CANCELLED },
    cancelReason: input.cancelReason,
    reversedLines: input.reversedLines,
  });
}

export function saleReturnCreateLogEntry(
  operator: SaleOperator,
  returnOrderId: bigint,
  returnNo: string,
  input: {
    returnAmount: string;
    returnDate: string;
    salesOrderId: string | null;
    settlement: Settlement;
    lines: number;
    confirmOverReturn: boolean | null | undefined;
  },
): OperationLogEntry {
  return saleLogEntry(operator, LOG_ACTIONS.SALES_RETURN_CREATE, returnOrderId, `退货单 ${returnNo}`, {
    returnAmount: input.returnAmount,
    returnDate: input.returnDate,
    salesOrderId: input.salesOrderId,
    settlement: input.settlement,
    lines: input.lines,
    confirmOverReturn: input.confirmOverReturn || undefined,
  });
}

export type SaleReturnAuditSide = {
  status: string;
  lineCount: number;
  returnAmount: string;
  totalQty: string;
};

export function saleReturnUpdateLogEntry(
  operator: SaleOperator,
  returnOrderId: bigint,
  returnNo: string,
  input: {
    changed: readonly string[];
    before: SaleReturnAuditSide;
    after: SaleReturnAuditSide;
    returnDate: string;
    lines: number;
    reversedLines: number;
    confirmOverReturn: boolean | null | undefined;
  },
): OperationLogEntry {
  return saleLogEntry(operator, LOG_ACTIONS.SALES_RETURN_UPDATE, returnOrderId, `退货单 ${returnNo}`, {
    changed: input.changed,
    before: input.before,
    after: input.after,
    returnDate: input.returnDate,
    lines: input.lines,
    reversedLines: input.reversedLines,
    confirmOverReturn: input.confirmOverReturn || undefined,
  });
}

export function saleReturnCancelLogEntry(
  operator: SaleOperator,
  returnOrderId: bigint,
  returnNo: string,
  input: { before: { status: string; lineCount: number }; cancelReason: string | null; reversedLines: number },
): OperationLogEntry {
  return saleLogEntry(operator, LOG_ACTIONS.SALES_RETURN_CANCEL, returnOrderId, `退货单 ${returnNo}`, {
    before: input.before,
    after: { status: SALE_DOC_STATUS.CANCELLED },
    cancelReason: input.cancelReason,
    reversedLines: input.reversedLines,
  });
}
