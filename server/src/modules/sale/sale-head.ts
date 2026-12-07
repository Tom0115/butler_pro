import { SETTLEMENT, type Settlement, type SalesUpdateDto } from '@butler/api-contracts';
import { equalsDecimal } from '@butler/money-kernel';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { formatDate } from '../../common/utils/date.js';
import { toDbId } from '../../common/utils/wire-id.js';
import { assertCustomerEnabled, lockCustomerRow } from '../customer/customer-lock.js';

export type SaleOrderHeadRow = {
  customerId: bigint | null;
  settlement: Settlement;
  discountAmount: string;
  saleDate: Date;
  remark: string | null;
};

export type SaleCustomerRef =
  | { kind: 'keep' }
  | { kind: 'walkin' }
  | { kind: 'retained'; customerId: string }
  | { kind: 'switch'; customerId: string };

export type MergedSaleHead = {
  customer: SaleCustomerRef;
  customerId: bigint | null;
  settlement: Settlement;
  discountAmount: string;
  saleDate: string;
  remark: string | null;
};

function resolveSaleCustomer(
  requested: string | null | undefined,
  current: bigint | null,
): SaleCustomerRef {
  if (requested === undefined) return { kind: 'keep' };
  if (requested === null) return { kind: 'walkin' };
  if (current !== null && toDbId(requested) === current) {
    return { kind: 'retained', customerId: requested };
  }
  return { kind: 'switch', customerId: requested };
}

function resolvedCustomerId(customer: SaleCustomerRef, current: bigint | null): bigint | null {
  if (customer.kind === 'walkin') return null;
  if (customer.kind === 'keep') return current;
  return toDbId(customer.customerId);
}

export function mergeSaleHead(dto: SalesUpdateDto, doc: SaleOrderHeadRow): MergedSaleHead {
  const customer = resolveSaleCustomer(dto.customerId, doc.customerId);
  const customerId = resolvedCustomerId(customer, doc.customerId);
  return {
    customer,
    customerId,
    settlement: customerId == null ? SETTLEMENT.CASH : (dto.settlement ?? doc.settlement),
    discountAmount: dto.discountAmount ?? doc.discountAmount,
    saleDate: dto.saleDate,
    remark: dto.remark === undefined ? doc.remark : dto.remark,
  };
}

export function saleHeadChangedFields(head: MergedSaleHead, doc: SaleOrderHeadRow): string[] {
  const changed: string[] = [];
  if (head.customerId !== doc.customerId) changed.push('customerId');
  if (!equalsDecimal(head.discountAmount, doc.discountAmount)) changed.push('discountAmount');
  if (head.saleDate !== formatDate(doc.saleDate)) changed.push('saleDate');
  if (head.settlement !== doc.settlement) changed.push('settlement');
  if ((head.remark ?? null) !== (doc.remark ?? null)) changed.push('remark');
  return changed;
}

export async function assertHeadCustomerUsable(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  customer: SaleCustomerRef,
): Promise<void> {
  if (customer.kind === 'keep' || customer.kind === 'walkin') return;
  const row = await lockCustomerRow(tx, customer.customerId);
  assertCustomerEnabled(row, customer.kind === 'retained');
}
