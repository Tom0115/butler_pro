import { defineApi } from './define-api';
import { inventoryAdjustContracts, inventoryContracts, stocktakeContracts } from '@butler/api-contracts';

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

/** 盘点 API */
export const stocktakeApi = {
  stocktakeList: defineApi(stocktakeContracts.stocktakeList),
  stocktakeDetail: defineApi(stocktakeContracts.stocktakeDetail),
  stocktakeCreate: defineApi(stocktakeContracts.stocktakeCreate),
  stocktakeSaveActual: defineApi(stocktakeContracts.stocktakeSaveActual),
  stocktakeConfirm: defineApi(stocktakeContracts.stocktakeConfirm),
  stocktakeCancel: defineApi(stocktakeContracts.stocktakeCancel),
};
