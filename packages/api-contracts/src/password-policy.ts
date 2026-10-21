import { z } from 'zod';

// ---------------------------------------------------------------------------
// 密码策略（唯一事实源，2026-10-21 审计加固）
//
// 下限从 6 提到 8，并加「不能是纯数字」——但**保留迁移窗口**：
// 存量账号可能持 ≤7 位的老密码（含 admin 的初始 6 位），登录只校验「非空」，
// 策略只在**新设密码**时生效（改密 / 建用户 / 重置密码）。
// 因此提长度不会把任何现有用户锁在门外。
//
// 弱密码名单：初始 seed 密码等公开已知口令，一旦命中即在登录后强制改密
// （复用既有 mustChangePassword 机制，见 auth.service）。
// ---------------------------------------------------------------------------

/** 新密码最小长度 */
export const PASSWORD_MIN_LENGTH = 8;

/** 已知弱口令（seed 初始密码 / 常见占位），命中即要求改密 */
export const WEAK_PASSWORDS: readonly string[] = ['admin123456', '123456', '12345678', 'password', 'admin'];

/** 新密码规则：≥8 位，且不能是纯数字（纯数字即使 8 位熵也太低） */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `密码至少 ${PASSWORD_MIN_LENGTH} 位`)
  .refine((v) => !/^\d+$/.test(v), '密码不能是纯数字，请混合字母或符号');

export type NewPassword = z.infer<typeof newPasswordSchema>;
