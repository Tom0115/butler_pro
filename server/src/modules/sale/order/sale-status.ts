import { SALES_ORDER_STATUS } from '@butler/api-contracts';

export function isCompletedSalesOrder(status: string): boolean {
  return status === SALES_ORDER_STATUS.COMPLETED;
}
