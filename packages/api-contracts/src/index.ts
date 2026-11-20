// @butler/api-contracts 桶文件：只做转发导出，不定义任何实体内容；包内模块（含子文件夹 index）之间从具体文件导入、禁止从任何 index 导入（防循环导入）；目录约定——core/ 放跨域公共原语，域文件放 src 根与子文件夹，多子实体或超 300 行的域升级为文件夹；core/ 故意没有 index.ts（没有需要合并的契约对象）。

// zod 全局中文文案：该模块只有一句 z.config(z.locales.zhCN())，属转发导出 + 加载副作用；必须排在最前——其余 schema 的兜底文案依赖它先完成配置，任何入口 import 本 barrel 即生效。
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
export * from './core/password-policy.js';
export * from './core/constants.js';
export * from './core/money-field.js';
export * from './core/money-error-map.js';
export { MONEY_ERROR_META, MoneyError, isMoneyError } from '@butler/money-kernel';
export type { MoneyErrorCategory, MoneyErrorCode } from '@butler/money-kernel';
export * from './core/text-field.js';
export * from './core/normalize-dup.js';
export * from './core/batch-result.js';

// —— 业务域契约 ——
export * from './auth.js';
export * from './system.js';
export * from './master-data/index.js';
export * from './product/index.js';
export * from './customer.js';
export * from './sales/index.js';
export * from './inventory/index.js';
export * from './health.js';
