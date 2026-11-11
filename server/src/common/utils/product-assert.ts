import { ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { toWireId } from './wire-id.js';
import type { PrismaService } from '../../modules/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma-client/client.js';

export const PRODUCT_DELETED_ON_WRITE = {
  code: ERR.PRODUCT.NOT_FOUND,
  message: '商品在提交瞬间被删除，请刷新后重新选择该商品',
};

type Db = Prisma.TransactionClient | PrismaService;

export async function assertProductsExist(
  db: Db,
  productIds: Array<number | null | undefined>,
): Promise<void> {
  const ids = [...new Set(productIds.filter((v): v is number => v != null))];
  if (ids.length === 0) return;
  const found = await db.product.findMany({
    where: { id: { in: ids.map((v) => BigInt(v)) } },
    select: { id: true },
  });
  if (found.length === ids.length) return;
  const missing = ids.filter((id) => !found.some((f: { id: bigint }) => toWireId(f.id) === id));
  const first = missing[0];
  throw new BizException(ERR.VALIDATION.FAILED, `商品 ${first} 不存在`, [
    { field: 'items', message: `商品不存在（id: ${missing.join('、')}）` },
  ]);
}
