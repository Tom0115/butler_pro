import { defineApi } from './define-api';
import { purchaseContracts, purchaseReturnContracts } from '@butler/api-contracts';

/** 采购模块 API（契约见 @butler/api-contracts purchase.ts） */
export const purchaseApi = {
  purchaseList: defineApi(purchaseContracts.purchaseList),
  purchaseItemSummary: defineApi(purchaseContracts.purchaseItemSummary),
  purchaseDetail: defineApi(purchaseContracts.purchaseDetail),
  purchaseCreate: defineApi(purchaseContracts.purchaseCreate),
  purchaseUpdate: defineApi(purchaseContracts.purchaseUpdate),
  purchaseCancel: defineApi(purchaseContracts.purchaseCancel),
  confirmReceipt: defineApi(purchaseContracts.confirmReceipt),
  directInbound: defineApi(purchaseContracts.directInbound),
};

/** 采购退货 API（契约见 @butler/api-contracts purchase.ts） */
export const purchaseReturnApi = {
  purchaseReturnList: defineApi(purchaseReturnContracts.purchaseReturnList),
  purchaseReturnDetail: defineApi(purchaseReturnContracts.purchaseReturnDetail),
  purchaseReturnCreate: defineApi(purchaseReturnContracts.purchaseReturnCreate),
  purchaseReturnCancel: defineApi(purchaseReturnContracts.purchaseReturnCancel),
};
