import bcrypt from 'bcryptjs';
import { ERR, newPasswordSchema } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';

export const passwordCrypto = {
  hash: (plain: string) => {
    const parsed = newPasswordSchema.safeParse(plain);
    if (!parsed.success) {
      throw new BizException(
        ERR.VALIDATION.FAILED,
        parsed.error.issues[0]?.message ?? '密码格式不正确',
      );
    }
    return bcrypt.hash(parsed.data, 10);
  },
  compare: (plain: string, hash: string) => bcrypt.compare(plain, hash),
};
