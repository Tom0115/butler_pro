import { defineApi } from './define-api';
import { reportContracts } from '@butler/api-contracts';

/** 报表模块 API（契约见 @butler/api-contracts report.ts） */
export const reportApi = {
  inventorySummary: defineApi(reportContracts.inventorySummary),
  salesReport: defineApi(reportContracts.salesReport),
  purchaseReport: defineApi(reportContracts.purchaseReport),
  dashboard: defineApi(reportContracts.dashboard),
};
