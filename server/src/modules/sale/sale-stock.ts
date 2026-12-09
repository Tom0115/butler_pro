import { ERR, INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { cmpDecimal, exactQuantity, negateQuantity } from '@butler/money-kernel';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { changeStock } from '../inventory/inventory-stock.js';

export type SaleStockBizType =
  | typeof INVENTORY_BIZ_TYPES.SALE_OUT
  | typeof INVENTORY_BIZ_TYPES.REVERSE_SALE
  | typeof INVENTORY_BIZ_TYPES.SALE_RETURN
  | typeof INVENTORY_BIZ_TYPES.REVERSE_RETURN;

export type SaleStockLine = {
  productId: bigint | null;
  qty: string;
};

const NEGATIVE_BIZ: Record<SaleStockBizType, boolean> = {
  [INVENTORY_BIZ_TYPES.SALE_OUT]: true,
  [INVENTORY_BIZ_TYPES.REVERSE_SALE]: false,
  [INVENTORY_BIZ_TYPES.SALE_RETURN]: false,
  [INVENTORY_BIZ_TYPES.REVERSE_RETURN]: true,
};

function requirePositiveStockQty(qty: string): string {
  const canonical = exactQuantity(qty);
  if (cmpDecimal(canonical, '0') <= 0) {
    throw new BizException(
      ERR.SYSTEM.DATA_CONFLICT,
      '销售库存动线收到非正数量，内部不变量被破坏，请刷新后重试；持续出现请联系管理员',
    );
  }
  return canonical;
}

export async function moveSaleStock(
  tx: Prisma.TransactionClient,
  docId: bigint,
  bizType: SaleStockBizType,
  lines: ReadonlyArray<SaleStockLine>,
  operatorId: bigint,
  remark?: string,
): Promise<void> {
  const negative = NEGATIVE_BIZ[bizType];
  const ordered = lines
    .filter((l): l is SaleStockLine & { productId: bigint } => l.productId != null)
    .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));
  for (const l of ordered) {
    const qty = requirePositiveStockQty(l.qty);
    await changeStock(tx, {
      productId: l.productId,
      changeQty: negative ? negateQuantity(qty) : qty,
      bizType,
      bizId: docId,
      operatorId,
      remark,
    });
  }
}
