import { defineApi } from './product';
import { purchaseContracts } from '@butler/api-contracts';

/** 采购模块 API（契约见 @butler/api-contracts purchase.ts） */
export const purchaseApi = {
  purchaseList: defineApi(purchaseContracts.purchaseList),
  purchaseDetail: defineApi(purchaseContracts.purchaseDetail),
  purchaseCreate: defineApi(purchaseContracts.purchaseCreate),
  purchaseUpdate: defineApi(purchaseContracts.purchaseUpdate),
  purchaseCancel: defineApi(purchaseContracts.purchaseCancel),
  confirmReceipt: defineApi(purchaseContracts.confirmReceipt),
  directInbound: defineApi(purchaseContracts.directInbound),
};
