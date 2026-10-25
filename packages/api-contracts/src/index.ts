// ---------------------------------------------------------------------------
// @butler/api-contracts 桶文件：只做转发导出，不定义任何实体内容。
// 公共构件一律放独立文件（endpoint / errors / constants / money…），
// 包内模块（含子文件夹 index）之间从具体文件导入、禁止从任何 index 导入（api.md 防循环导入）。
// 多子实体域升级为文件夹（catalog/ product/），单实体域保持单文件。
// ---------------------------------------------------------------------------

// 公共分页约定的历史导出位置（显式列出保持 API 兼容；export * 已含同名导出）
export {
  PageQuerySchema,
  PageResultSchema,
  type PageQuery,
} from './endpoint.js';

export * from './endpoint.js';
export * from './errors.js';
export * from './permissions.js';
export * from './password-policy.js';
export * from './auth.js';
export * from './system.js';
export * from './constants.js';
export * from './money.js';
export * from './text-field.js';
export * from './catalog/index.js';
export * from './product/index.js';
export * from './partner.js';
export * from './sales.js';
export * from './purchase.js';
export * from './fund.js';
export * from './inventory.js';
export * from './report.js';
export * from './health.js';
