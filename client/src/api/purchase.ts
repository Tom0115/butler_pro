import { defineApi } from './define-api';
import { purchaseContracts } from '@butler/api-contracts';

/** 采购进货模块 API（契约见 @butler/api-contracts purchase.ts；2026-10-13 最小回归） */
export const purchaseApi = {
  purchaseList: defineApi(purchaseContracts.purchaseList),
  purchaseDetail: defineApi(purchaseContracts.purchaseDetail),
  purchaseCreate: defineApi(purchaseContracts.purchaseCreate),
  purchaseUpdate: defineApi(purchaseContracts.purchaseUpdate),
  purchaseCancel: defineApi(purchaseContracts.purchaseCancel),
  purchaseLastPrice: defineApi(purchaseContracts.purchaseLastPrice),
};
