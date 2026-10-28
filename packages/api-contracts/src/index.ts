// ---------------------------------------------------------------------------
// @butler/api-contracts 桶文件：只做转发导出，不定义任何实体内容。
// 包内模块（含子文件夹 index）之间从具体文件导入、禁止从任何 index 导入（api.md 防循环导入）。
// 目录约定（2026-10-27）：core/ 放跨域公共原语（endpoint/date-field/errors/validation/
// text-field/money/constants/permissions/password-policy/zod-locale），域文件放 src 根与子文件夹；
// 多子实体或超 300 行的域升级为文件夹（master-data/ product/，见 api.md）。
// core/ 故意没有 index.ts——里面没有需要合并的契约对象，转发一行一个文件更直白。
// ---------------------------------------------------------------------------

// zod 全局中文文案（2026-10-26）：该模块只有一句 z.config(z.locales.zhCN())，
// 属"转发导出 + 加载副作用"，不定义实体内容。必须排在最前——其余 schema 的
// 兜底文案依赖它先完成配置。任何入口 import 本 barrel 即生效。
export * from './core/zod-locale.js';

// 公共分页约定的历史导出位置（显式列出保持 API 兼容；export * 已含同名导出）
export {
  PageQuerySchema,
  PageResultSchema,
  type PageQuery,
} from './core/endpoint.js';

// —— core/：跨域公共原语 ——
export * from './core/endpoint.js';
export * from './core/date-field.js';
export * from './core/errors.js';
export * from './core/validation.js';
export * from './core/permissions.js';
export * from './core/password-policy.js';
export * from './core/constants.js';
export * from './core/money.js';
export * from './core/text-field.js';

// —— 业务域契约 ——
export * from './auth.js';
export * from './system.js';
export * from './master-data/index.js';
export * from './product/index.js';
export * from './customer.js';
export * from './sales/index.js';
export * from './purchase.js';
export * from './fund/index.js';
export * from './inventory/index.js';
export * from './report.js';
export * from './health.js';
