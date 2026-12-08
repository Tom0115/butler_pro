import type { Prisma } from '../../generated/prisma-client/client.js';
import { CUSTOMER_STATUS, ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { toDbId } from '../../common/utils/wire-id.js';

export type CustomerLockRow = { id: bigint; status: string };

export const CUSTOMER_NOT_FOUND_ON_WRITE = {
  code: ERR.CUSTOMER.NOT_FOUND,
  message: '客户不存在或已被删除，请重新选择',
};

export async function lockCustomerRow(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  customerId: string | bigint,
): Promise<CustomerLockRow> {
  const rows = await tx.$queryRaw<CustomerLockRow[]>`
    SELECT id, status::text AS status FROM customers WHERE id = ${toDbId(customerId)} FOR SHARE
  `;
  const customer = rows[0];
  if (!customer) {
    throw new BizException(CUSTOMER_NOT_FOUND_ON_WRITE.code, CUSTOMER_NOT_FOUND_ON_WRITE.message);
  }
  return customer;
}

export function assertCustomerEnabled(customer: { status: string }, retained = false): void {
  if (customer.status === CUSTOMER_STATUS.DISABLED && !retained) {
    throw new BizException(ERR.CUSTOMER.DISABLED, '该客户已停用，请启用后再开单');
  }
}
