// ---------------------------------------------------------------------------
// fund 聚合（资金往来域：收款单 / 客户往来账 / 客户对账单 / 期初欠款）：
// 本文件只做再导出与契约对象合并，无逻辑。仅供包根 index 消费；
// 包内任何文件禁止从任何 index 导入（api.md 防循环导入）。
// ---------------------------------------------------------------------------

export * from './settlement.js';
export * from './payment.js';
export * from './ledger.js';
export * from './statement.js';
export * from './opening.js';

import { openingContracts } from './opening.js';
import { ledgerContracts } from './ledger.js';
import { paymentContracts } from './payment.js';
import { statementContracts } from './statement.js';

/** 合并形态保持既有消费面：client/api/fund.ts 的 fundContracts.paymentList 等用法不变 */
export const fundContracts = {
  ...paymentContracts,
  ...ledgerContracts,
  ...statementContracts,
  ...openingContracts,
};
