import { defineApi } from './define-api';
import { fundContracts } from '@butler/api-contracts';

/** 资金模块 API（契约见 @butler/api-contracts fund.ts） */
export const fundApi = {
  paymentList: defineApi(fundContracts.paymentList),
  paymentCreate: defineApi(fundContracts.paymentCreate),
  paymentUpdate: defineApi(fundContracts.paymentUpdate),
  paymentDelete: defineApi(fundContracts.paymentDelete),
  receivableList: defineApi(fundContracts.receivableList),
  payableList: defineApi(fundContracts.payableList),
  receivableFlow: defineApi(fundContracts.receivableFlow),
  payableFlow: defineApi(fundContracts.payableFlow),
};
