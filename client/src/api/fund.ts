import { defineApi } from './define-api';
import { fundContracts } from '@butler/api-contracts';

/** 资金往来模块 API（契约见 @butler/api-contracts fund.ts；2026-10-13 客户往来账） */
export const fundApi = {
  paymentCreate: defineApi(fundContracts.paymentCreate),
  paymentCancel: defineApi(fundContracts.paymentCancel),
  paymentList: defineApi(fundContracts.paymentList),
  customerLedger: defineApi(fundContracts.customerLedger),
};
