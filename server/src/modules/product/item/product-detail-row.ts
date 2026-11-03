import { ERR, INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import type { ProductDetailRow } from './product-dto.js';

// 商品详情行的读取口径（唯一实现）：详情端点与建档/编辑/改价的写后响应都走这里。
// 写后响应为什么必须在「事务内」读（2026-11-03）：此前是提交后再查一次，行在这两个时点之间被并发删掉时，
// 已经把改动落库的请求会被报成 PRODUCT_NOT_FOUND，用户重试又撞上重名/版本冲突，两次提示互相矛盾。
// 为什么不能在建档的 RETURNING 里一并拿：期初数量与实时库存来自 insert 内「建行之后」才写的库存行与 INIT 流水，
// create 的那一刻它们还不存在——所以正确做法是「换到写完之后的安全时点 + 共用同一份 include」，而不是消灭这次读。

// 事务内与事务外都能用（TransactionClient 与 PrismaService 都满足这个最小面）
export type ProductDetailDb = Pick<Prisma.TransactionClient, 'product'>;

// 详情行 include（字段增删只改这里，两条读路径不会各查一套）
export const PRODUCT_DETAIL_INCLUDE = {
  category: { select: { name: true } },
  brand: { select: { name: true } },
  unit: { select: { name: true } },
  inventory: { select: { qty: true } },
  // 期初库存来源 = INIT 流水（库存真相在流水，不在商品表）
  inventoryRecords: {
    where: { bizType: INVENTORY_BIZ_TYPES.INIT },
    orderBy: { id: 'asc' },
    take: 1,
    select: { changeQty: true },
  },
} as const satisfies Prisma.ProductInclude;

// 读详情行：不存在即 PRODUCT_NOT_FOUND（写在事务内调用时，该异常会让整笔写回滚，不会「写成功却报不存在」）
export async function loadProductDetailRow(
  db: ProductDetailDb,
  id: bigint,
): Promise<ProductDetailRow> {
  const row = await db.product.findUnique({ where: { id }, include: PRODUCT_DETAIL_INCLUDE });
  if (!row) {
    throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
  }
  return row;
}
