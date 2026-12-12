import { defineApi } from './define-api';
import { inventoryAdjustContracts, inventoryContracts } from '@butler/api-contracts';

/** 库存模块 API（契约见 @butler/api-contracts inventory.ts） */
export const inventoryApi = {
  stockList: defineApi(inventoryContracts.stockList),
  recordList: defineApi(inventoryContracts.recordList),
  stockWarningCount: defineApi(inventoryContracts.stockWarningCount),
};

/** 报损报溢 API */
export const inventoryAdjustApi = {
  adjustCreate: defineApi(inventoryAdjustContracts.adjustCreate),
};
