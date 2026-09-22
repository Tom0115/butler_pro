import { Prisma } from '../../generated/prisma-client/client.js';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * 采购单据事务内前置校验与行锁（purchase.service / purchase-inbound.service 共用，
 * structure.md：共享逻辑下沉独立文件，禁止从对方 service 文件导入）：
 * - lockPurchaseOrder：SELECT ... FOR UPDATE 行锁采购单并读状态（编辑/入库确认事务第一步）
 * - assertSupplierExists：供应商存在性前置检查；并发删除由单据外键（FK Restrict）兜底
 * 函数均接收调用方的 prisma/tx，无自有状态。
 */

/** 事务客户端或 Prisma 服务本身（事务外前置检查传 prisma，事务内传 tx） */
type Db = Prisma.TransactionClient | PrismaService;

/** 事务内行锁采购单（FOR UPDATE），返回锁内状态、供应商与单号 */
export async function lockPurchaseOrder(
  tx: Prisma.TransactionClient,
  id: number,
): Promise<{ status: string; supplierId: bigint; orderNo: string }> {
  const rows = await tx.$queryRaw<Array<{ status: string; supplier_id: bigint; order_no: string }>>`
    SELECT status::text AS status, supplier_id, order_no
    FROM purchase_orders WHERE id = ${BigInt(id)} FOR UPDATE
  `;
  if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '采购单不存在或已被删除');
  return { status: rows[0].status, supplierId: rows[0].supplier_id, orderNo: rows[0].order_no };
}

/** 供应商存在性校验（开单/免单直入/退货前置检查） */
export async function assertSupplierExists(db: Db, supplierId: number): Promise<void> {
  const s = await db.supplier.findUnique({ where: { id: BigInt(supplierId) }, select: { id: true } });
  if (!s) throw new BizException(ERR.PARTNER.SUPPLIER_NOT_FOUND, '所选供应商不存在');
}
