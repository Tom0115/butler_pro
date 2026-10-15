import { defineApi } from './define-api';
import { fundContracts } from '@butler/api-contracts';

/** 资金往来模块 API（契约见 @butler/api-contracts fund.ts；2026-10-13 客户往来账，
 *  2026-10-15 收款单页面化增 update/detail；二轮上生产增期初欠款三端点） */
export const fundApi = {
  paymentCreate: defineApi(fundContracts.paymentCreate),
  paymentUpdate: defineApi(fundContracts.paymentUpdate),
  paymentCancel: defineApi(fundContracts.paymentCancel),
  paymentList: defineApi(fundContracts.paymentList),
  paymentDetail: defineApi(fundContracts.paymentDetail),
  customerLedger: defineApi(fundContracts.customerLedger),
  customerStatement: defineApi(fundContracts.customerStatement),
  openingCreate: defineApi(fundContracts.openingCreate),
  openingCancel: defineApi(fundContracts.openingCancel),
  openingList: defineApi(fundContracts.openingList),
};
