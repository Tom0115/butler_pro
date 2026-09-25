import { defineApi } from './define-api';
import { partnerContracts } from '@butler/api-contracts';

/** 往来单位 API：供应商/客户（契约见 @butler/api-contracts partner.ts） */
export const partnerApi = {
  supplierList: defineApi(partnerContracts.supplierList),
  supplierCreate: defineApi(partnerContracts.supplierCreate),
  supplierUpdate: defineApi(partnerContracts.supplierUpdate),
  supplierDelete: defineApi(partnerContracts.supplierDelete),
  supplierDetail: defineApi(partnerContracts.supplierDetail),
  customerList: defineApi(partnerContracts.customerList),
  customerCreate: defineApi(partnerContracts.customerCreate),
  customerUpdate: defineApi(partnerContracts.customerUpdate),
  customerDelete: defineApi(partnerContracts.customerDelete),
  customerBatchDelete: defineApi(partnerContracts.customerBatchDelete),
  customerDetail: defineApi(partnerContracts.customerDetail),
  customerStats: defineApi(partnerContracts.customerStats),
  customerStatement: defineApi(partnerContracts.customerStatement),
  customerEnsure: defineApi(partnerContracts.customerEnsure),
};
