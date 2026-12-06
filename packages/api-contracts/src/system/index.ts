// system 聚合（系统管理：用户/操作日志）：只做再导出与契约对象合并，无逻辑；仅供包根 index 消费，包内任何文件禁止从任何 index 导入（backend.md 防循环导入）。
// 系统管理契约：用户管理 + 操作日志（2026-11-02 起无权限码，登录即可）

export * from './user.js';
export * from './log.js';

import { logContracts } from './log.js';
import { userContracts } from './user.js';

/** 合并形态保持既有消费面：client/api/system.ts 的 systemContracts.userList 等用法不变 */
export const systemContracts = { ...userContracts, ...logContracts };
