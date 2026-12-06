import {
  LOG_ACTIONS,
  LOG_MODULES,
  SALE_ITEM_KIND,
  SALE_RETURN_STATUS,
  SALES_ORDER_STATUS,
  type LogAction,
  type Settlement,
} from '@butler/api-contracts';
import {
  cmpDecimal,
  isNegDecimal,
  roundMoney,
  subMoney,
  sumMoney,
  sumQuantity,
  type DecInput,
} from '@butler/money-kernel';
import { Prisma } from '../../generated/prisma-client/client.js';
import { exactNonNegativeMoney } from '../../common/money/values.js';
import type { AuthUser } from '../../common/security/auth-context.js';
import type { OperationLogEntry } from '../../common/logger/operation-log.js';
import type { PricedSaleLine } from './sale-line.js';

export function isCompletedSalesOrder(status: string): boolean {
  return status === SALES_ORDER_STATUS.COMPLETED;
}

export function applyOrderDiscount(grossInput: DecInput, discountInput: DecInput): {
  gross: string;
  discount: string;
  net: string;
} {
  const gross = exactNonNegativeMoney(roundMoney(grossInput), '折前金额');
  let discount = roundMoney(discountInput);
  if (isNegDecimal(discount)) discount = roundMoney('0');
  if (cmpDecimal(discount, gross) > 0) discount = gross;
  return {
    gross,
    discount,
    net: subMoney(gross, discount),
  };
}

export function computeSaleTotals(lines: PricedSaleLine[]): { gross: string; taxTotal: string } {
  return {
    gross: sumMoney([...lines.map((l) => l.lineAmount), ...lines.map((l) => l.taxAmount)]),
    taxTotal: sumMoney(lines.map((l) => l.taxAmount)),
  };
}

export function calculateSaleOrderTotals(lines: PricedSaleLine[], discountAmount: string) {
  const { gross, taxTotal } = computeSaleTotals(lines);
  const { discount, net } = applyOrderDiscount(gross, discountAmount);
  return { gross, taxTotal, discount, net, totalAmount: net };
}

export function calculateSaleReturnAmount(lines: readonly PricedSaleLine[]): string {
  return sumMoney([...lines.map((line) => line.lineAmount), ...lines.map((line) => line.taxAmount)]);
}

export function mergeQtyByProduct(lines: readonly PricedSaleLine[]): Map<bigint, string> {
  const m = new Map<bigint, string[]>();
  for (const line of lines) {
    if (line.kind !== SALE_ITEM_KIND.STANDARD) continue;
    const list = m.get(line.productId);
    if (list) list.push(line.qty);
    else m.set(line.productId, [line.qty]);
  }
  return new Map([...m.entries()].map(([productId, qtys]) => [productId, sumQuantity(qtys)]));
}

export function sumSaleQty(items: Array<{ qty: string | Prisma.Decimal }>): string {
  return sumQuantity(items.map((item) => item.qty));
}

export function sumReturnQty(items: Array<{ qty: string | Prisma.Decimal }>): string {
  return sumQuantity(items.map((item) => item.qty));
}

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
    before: SaleOrderAuditSide;
    after: SaleOrderAuditSide;
    totalAmount: string;
    lines: number;
    reversedLines: number;
  },
): OperationLogEntry {
  return saleLogEntry(operator, LOG_ACTIONS.SALES_UPDATE, orderId, `销售单 ${orderNo}`, {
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
    after: { status: SALES_ORDER_STATUS.CANCELLED },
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
    before: SaleReturnAuditSide;
    after: SaleReturnAuditSide;
    returnDate: string;
    lines: number;
    reversedLines: number;
    confirmOverReturn: boolean | null | undefined;
  },
): OperationLogEntry {
  return saleLogEntry(operator, LOG_ACTIONS.SALES_RETURN_UPDATE, returnOrderId, `退货单 ${returnNo}`, {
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
    after: { status: SALE_RETURN_STATUS.CANCELLED },
    cancelReason: input.cancelReason,
    reversedLines: input.reversedLines,
  });
}
