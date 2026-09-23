import { Prisma } from '../../generated/prisma-client/client.js';

// ---------------------------------------------------------------------------
// Prisma wire 协议词汇（叶子文件，无内部依赖）：错误码常量与类型化识别器。
// guardDb（翻译器，guard-db.ts）与全局异常过滤器（第二道防线）都只是这份
// 协议的消费者——防线之间共享词汇、不共享实现：词汇归本文件，翻译归 guard-db。
// ---------------------------------------------------------------------------

/** Prisma 已知错误码（wire 值锁定；测试用字面量锚定真实值，见 prisma-codes.test.ts） */
export const PRISMA_CODES = {
  UNIQUE: 'P2002',
  NOT_FOUND: 'P2025',
  FK: 'P2003',
} as const;

/** 类型化识别 Prisma 已知错误码（guardDb 内部与 catch 分支共用，取代鸭子类型判断） */
export function isPrismaKnownError(e: unknown, code: string): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === code;
}
