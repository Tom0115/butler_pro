import { defineApi } from './define-api';
import { saleReturnContracts, salesContracts } from '@butler/api-contracts';

/** 销售模块 API（契约见 @butler/api-contracts sales.ts） */
export const salesApi = {
  salesList: defineApi(salesContracts.salesList),
  salesItemSummary: defineApi(salesContracts.salesItemSummary),
  salesDetail: defineApi(salesContracts.salesDetail),
  salesCreate: defineApi(salesContracts.salesCreate),
  salesExecute: defineApi(salesContracts.salesExecute),
  salesUpdate: defineApi(salesContracts.salesUpdate),
  salesCancel: defineApi(salesContracts.salesCancel),
  salesInvoiceUpdate: defineApi(salesContracts.salesInvoiceUpdate),
  salesInvoiceSheet: defineApi(salesContracts.salesInvoiceSheet),
  saleLastPrice: defineApi(salesContracts.saleLastPrice),
};

/** 销售退换货 API */
export const saleReturnApi = {
  saleReturnList: defineApi(saleReturnContracts.saleReturnList),
  saleReturnDetail: defineApi(saleReturnContracts.saleReturnDetail),
  saleReturnCreate: defineApi(saleReturnContracts.saleReturnCreate),
  saleReturnCancel: defineApi(saleReturnContracts.saleReturnCancel),
};
