import { defineApi } from './define-api';
import { reportContracts } from '@butler/api-contracts';

/** 报表模块 API（契约见 @butler/api-contracts report.ts；2026-10-04 采购报表随域退役） */
export const reportApi = {
  inventorySummary: defineApi(reportContracts.inventorySummary),
  salesReport: defineApi(reportContracts.salesReport),
  dashboard: defineApi(reportContracts.dashboard),
};
