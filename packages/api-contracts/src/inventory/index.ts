// ---------------------------------------------------------------------------
// inventory 聚合（库存域：流水业务类型 / 盘点 / 报损报溢 / 实时库存 / 出入库流水）：
// 本文件只做再导出与契约对象合并，无逻辑。仅供包根 index 消费；
// 包内任何文件禁止从任何 index 导入（api.md 防循环导入）。
// ---------------------------------------------------------------------------

export * from './biz-types.js';
export * from './stocktake.js';
export * from './adjust.js';
export * from './stock.js';
export * from './records.js';

import { recordContracts } from './records.js';
import { stockContracts } from './stock.js';

/** 合并形态保持既有消费面：client/api/inventory.ts 的 inventoryContracts.stockList 等用法不变。
 *  这两个端点是同一个页面的筛选切换（库存页 ⇄ 流水页签），契约面按页面聚合比按实体聚合更贴消费方。 */
export const inventoryContracts = { ...stockContracts, ...recordContracts };
