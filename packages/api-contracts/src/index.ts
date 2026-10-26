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

// zod 全局中文文案（2026-10-26）：该模块只有一句 z.config(z.locales.zhCN())，
// 属"转发导出 + 加载副作用"，不定义实体内容。必须排在最前——其余 schema 的
// 兜底文案依赖它先完成配置。任何入口 import 本 barrel 即生效。
export * from './zod-locale.js';

export * from './endpoint.js';
export * from './errors.js';
export * from './validation.js';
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
