import { ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import type { PrismaService } from '../../modules/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma-client/client.js';

/**
 * 明细商品存在性前置校验（structure.md：跨模块共享 DB 校验下沉独立文件）：
 * 销售开单/退货/采购开单/采购退货的明细商品必须存在，缺失时返回
 * VALIDATION_FAILED 字段级错误（details.field=items），而不是裸 FK P2003 冒 500。
 * 并发删除由单据外键（FK Restrict）兜底，此处只挡"明显不存在"的入参。
 */

/** 事务客户端或 Prisma 服务本身（事务外前置检查传 prisma，事务内传 tx） */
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
  const missing = ids.filter((id) => !found.some((f: { id: bigint }) => Number(f.id) === id));
  const first = missing[0];
  throw new BizException(ERR.VALIDATION.FAILED, `商品 ${first} 不存在`, [
    { field: 'items', message: `商品不存在（id: ${missing.join('、')}）` },
  ]);
}
