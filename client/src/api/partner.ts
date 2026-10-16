import { defineApi } from './define-api';
import { partnerContracts } from '@butler/api-contracts';

/** 客户 API（契约见 @butler/api-contracts partner.ts；2026-10-04 供应商随采购/资金域退役） */
export const partnerApi = {
  customerList: defineApi(partnerContracts.customerList),
  customerCreate: defineApi(partnerContracts.customerCreate),
  customerUpdate: defineApi(partnerContracts.customerUpdate),
  customerDelete: defineApi(partnerContracts.customerDelete),
  customerBatchDelete: defineApi(partnerContracts.customerBatchDelete),
  customerBatchStatus: defineApi(partnerContracts.customerBatchStatus),
  customerDetail: defineApi(partnerContracts.customerDetail),
  customerStats: defineApi(partnerContracts.customerStats),
  customerEnsure: defineApi(partnerContracts.customerEnsure),
};
