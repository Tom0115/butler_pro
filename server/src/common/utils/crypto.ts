import bcrypt from 'bcryptjs';

/** 密码哈希与校验（bcryptjs，Windows 无原生编译依赖，backend.md） */
export const passwordCrypto = {
  hash: (plain: string) => bcrypt.hash(plain, 10),
  compare: (plain: string, hash: string) => bcrypt.compare(plain, hash),
};
