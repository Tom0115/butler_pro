import bcrypt from 'bcryptjs';


export const passwordCrypto = {
  hash: (plain: string) => bcrypt.hash(plain, 10),
  compare: (plain: string, hash: string) => bcrypt.compare(plain, hash),
};
