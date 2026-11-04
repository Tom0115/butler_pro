import { ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import type { PrismaService } from '../../modules/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma-client/client.js';

// 明细商品存在性前置校验：缺失返回 VALIDATION_FAILED（字段 items），而不是裸 FK P2003 冒 500；并发删除由 FK Restrict 兜底

// 预检通过之后、写明细之前商品被删掉：FK RESTRICT 在写明细那一刻兜住（B7：正确性交给 DB），
// 但它抛的是 P2003 —— 不映射就是一发 500「系统繁忙」。四个开单入口（销售/进货/退货/盘点）共用这一份护栏，
// 免得五处各写一句文案各自漂移（坑 94）；文案只说要做什么（刷新重选），不猜「被谁引用」
export const PRODUCT_DELETED_ON_WRITE = {
  code: ERR.PRODUCT.NOT_FOUND,
  message: '商品在提交瞬间被删除，请刷新后重新选择该商品',
};

// 事务客户端或 Prisma 服务本身（事务外前置检查传 prisma，事务内传 tx）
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
