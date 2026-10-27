import { defineApi } from './define-api';
import { customerContracts } from '@butler/api-contracts';

/** 客户 API（契约见 @butler/api-contracts customer.ts；供应商不建档） */
export const customerApi = {
  customerList: defineApi(customerContracts.customerList),
  customerCreate: defineApi(customerContracts.customerCreate),
  customerUpdate: defineApi(customerContracts.customerUpdate),
  customerDelete: defineApi(customerContracts.customerDelete),
  customerBatchDelete: defineApi(customerContracts.customerBatchDelete),
  customerBatchStatus: defineApi(customerContracts.customerBatchStatus),
  customerDetail: defineApi(customerContracts.customerDetail),
  customerStats: defineApi(customerContracts.customerStats),
  customerEnsure: defineApi(customerContracts.customerEnsure),
};
