import { defineApi } from './define-api';
import { saleReturnContracts, salesContracts } from '@butler/api-contracts';

/** 销售模块 API（契约见 @butler/api-contracts sales.ts） */
export const salesApi = {
  salesList: defineApi(salesContracts.salesList),
  salesCreatorOptions: defineApi(salesContracts.salesCreatorOptions),
  salesDetail: defineApi(salesContracts.salesDetail),
  salesCreate: defineApi(salesContracts.salesCreate),
  salesUpdate: defineApi(salesContracts.salesUpdate),
  salesCancel: defineApi(salesContracts.salesCancel),
  salesInvoiceUpdate: defineApi(salesContracts.salesInvoiceUpdate),
  salesInvoiceSheet: defineApi(salesContracts.salesInvoiceSheet),
  salesMarkPrinted: defineApi(salesContracts.salesMarkPrinted),
  saleLastPrice: defineApi(salesContracts.saleLastPrice),
  // 挂单（2026-10-16）：未提交现场的共享暂存
  saleHoldCreate: defineApi(salesContracts.saleHoldCreate),
  saleHoldList: defineApi(salesContracts.saleHoldList),
  saleHoldDetail: defineApi(salesContracts.saleHoldDetail),
  saleHoldDelete: defineApi(salesContracts.saleHoldDelete),
};

/** 销售退货 API（2026-10-09 换货退役：纯退货单；2026-10-10 灵活模型 + 编辑对齐销售） */
export const saleReturnApi = {
  saleReturnList: defineApi(saleReturnContracts.saleReturnList),
  saleReturnDetail: defineApi(saleReturnContracts.saleReturnDetail),
  saleReturnCreate: defineApi(saleReturnContracts.saleReturnCreate),
  saleReturnUpdate: defineApi(saleReturnContracts.saleReturnUpdate),
  saleReturnCancel: defineApi(saleReturnContracts.saleReturnCancel),
  saleReturnOperatorOptions: defineApi(saleReturnContracts.saleReturnOperatorOptions),
  saleReturnMarkPrinted: defineApi(saleReturnContracts.saleReturnMarkPrinted),
};
