import { z } from 'zod';

// bcrypt 只取前 72 字节，超出静默丢弃（实测 100 个 'a' 与 100 个 'a' + 'XYZ' 对同一 hash 比对全 true）；不设上限则后半段形同虚设且无提示；按字节而非字符（'密' 3 字节，24 个汉字即满 72，卡住字节等于同时卡住字符数）；用 TextEncoder 而非 Buffer（本包也打进前端 bundle）。
export const PASSWORD_MAX_BYTES = 72;

const byteLength = (v: string): number => new TextEncoder().encode(v).length;

export const newPasswordSchema = z
  .string()
  .min(1, '请输入密码')
  .refine(
    (v) => byteLength(v) <= PASSWORD_MAX_BYTES,
    `密码最长 ${PASSWORD_MAX_BYTES} 字节（1 个汉字占 3 字节）`,
  );
