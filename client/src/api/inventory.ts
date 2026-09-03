import { defineApi } from './product';
import { inventoryContracts, stocktakeContracts } from '@butler/api-contracts';

/** 库存模块 API（契约见 @butler/api-contracts inventory.ts） */
export const inventoryApi = {
  recordList: defineApi(inventoryContracts.recordList),
  warningList: defineApi(inventoryContracts.warningList),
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
