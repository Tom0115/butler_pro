import { defineApi } from './product';
import { salesContracts } from '@butler/api-contracts';

/** 销售模块 API（契约见 @butler/api-contracts sales.ts） */
export const salesApi = {
  salesList: defineApi(salesContracts.salesList),
  salesDetail: defineApi(salesContracts.salesDetail),
  salesCreate: defineApi(salesContracts.salesCreate),
  salesExecute: defineApi(salesContracts.salesExecute),
  salesUpdate: defineApi(salesContracts.salesUpdate),
  salesCancel: defineApi(salesContracts.salesCancel),
};
