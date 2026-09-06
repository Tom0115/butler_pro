// ---------------------------------------------------------------------------
// @butler/api-contracts 桶文件：只做转发导出，不定义任何实体内容。
// 公共构件一律放独立文件（endpoint / errors / constants / money…），
// 包内部模块之间从具体文件导入、禁止从本 index 导入（9.2 防循环导入）。
// 公共校验面按域收拢为命名空间对象（Money / Page / BizDate，随 export * 转发）；
// 同名旧具名导出 @deprecated 过渡，消费方迁移完成后移除。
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
export * from './auth.js';
export * from './system.js';
export * from './constants.js';
export * from './money.js';
export * from './catalog.js';
export * from './product.js';
export * from './partner.js';
export * from './purchase.js';
export * from './sales.js';
export * from './fund.js';
export * from './inventory.js';
export * from './report.js';
export * from './health.js';
