// ---------------------------------------------------------------------------
// master-data 聚合（基础资料：品牌/单位/分类）：本文件只做再导出与契约对象合并，无逻辑。
// 仅供包根 index 消费；包内任何文件禁止从任何 index 导入（api.md 防循环导入）。
// ---------------------------------------------------------------------------

export * from './archive.js';
export * from './brand.js';
export * from './unit.js';
export * from './category.js';

import { brandContracts } from './brand.js';
import { categoryContracts } from './category.js';
import { unitContracts } from './unit.js';

/** 合并形态保持既有消费面：client/api/master-data.ts 的 masterDataContracts.brandList 等用法不变 */
export const masterDataContracts = { ...brandContracts, ...unitContracts, ...categoryContracts };
