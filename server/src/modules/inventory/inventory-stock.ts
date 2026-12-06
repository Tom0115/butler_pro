import { ERR, INVENTORY_BIZ_TYPES, type InventoryBizType } from '@butler/api-contracts';
import { exactQuantity, isZeroDecimal, sumQuantity, type DecInput } from '@butler/money-kernel';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { exactNonNegativeQuantity } from '../../common/money/values.js';

type Tx = Prisma.TransactionClient;

export interface StockChangeInput {
  productId: bigint;
  changeQty: DecInput;
  bizType: InventoryBizType;
  bizId?: bigint | null;
  operatorId?: bigint | null;
  remark?: string | null;
}

export interface StockChangeResult {
  productId: bigint;
  beforeQty: string;
  afterQty: string;
}

export async function lockStockRow(tx: Tx, productId: bigint): Promise<{ id: bigint; qty: string }> {
  await tx.$executeRaw`
    INSERT INTO inventories (product_id, qty, updated_at)
    VALUES (${productId}, 0, now())
    ON CONFLICT (product_id) DO NOTHING
  `;
  const rows = await tx.$queryRaw<Array<{ id: bigint; qty: string }>>`
    SELECT id, qty::text AS qty FROM inventories WHERE product_id = ${productId} FOR UPDATE
  `;
  const row = rows[0];
  if (!row) {
    throw new BizException(
      ERR.SYSTEM.DATA_CONFLICT,
      '库存档案行状态异常，请刷新后重试；持续出现请联系管理员',
    );
  }
  return row;
}

function appendRecord(
  tx: Tx,
  args: {
    productId: bigint;
    changeQty: string;
    afterQty: string;
    bizType: InventoryBizType;
    bizId: bigint | null;
    operatorId: bigint | null;
    remark: string | null;
  },
): Promise<void> {
  return tx.inventoryRecord
    .create({
      data: {
        productId: args.productId,
        changeQty: args.changeQty,
        afterQty: args.afterQty,
        bizType: args.bizType,
        bizId: args.bizId,
        operatorId: args.operatorId,
        remark: args.remark,
      },
    })
    .then(() => undefined);
}

export async function changeStock(
  tx: Tx,
  input: StockChangeInput,
): Promise<{ beforeQty: string; afterQty: string }> {
  const changeQty = exactQuantity(input.changeQty);
  if (isZeroDecimal(changeQty)) {
    throw new BizException(ERR.VALIDATION.FAILED, '库存变动数量不能为 0');
  }
  const { id: inventoryId, qty } = await lockStockRow(tx, input.productId);
  const beforeQty = exactQuantity(qty);
  const afterQty = sumQuantity([qty, changeQty]);

  await tx.inventory.update({
    where: { id: inventoryId },
    data: { qty: afterQty },
  });
  await appendRecord(tx, {
    productId: input.productId,
    changeQty,
    afterQty,
    bizType: input.bizType,
    bizId: input.bizId ?? null,
    operatorId: input.operatorId ?? null,
    remark: input.remark ?? null,
  });
  return { beforeQty, afterQty };
}

export async function applyStockChanges(
  tx: Tx,
  lines: readonly StockChangeInput[],
): Promise<StockChangeResult[]> {
  const ordered = [...lines].sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));
  const results: StockChangeResult[] = [];
  for (const line of ordered) {
    const { beforeQty, afterQty } = await changeStock(tx, line);
    results.push({ productId: line.productId, beforeQty, afterQty });
  }
  return results;
}

export async function applyOpeningStock(
  tx: Tx,
  args: { productId: bigint; qty: DecInput; operatorId?: bigint | null },
): Promise<void> {
  const qty = exactNonNegativeQuantity(args.qty, '期初库存');
  if (isZeroDecimal(qty)) return;
  await changeStock(tx, {
    productId: args.productId,
    changeQty: qty,
    bizType: INVENTORY_BIZ_TYPES.INIT,
    bizId: null,
    operatorId: args.operatorId ?? null,
    remark: '期初',
  });
}

export async function purgeZeroStockRows(tx: Tx, productIds: bigint[]): Promise<number> {
  const r = await tx.inventory.deleteMany({
    where: { productId: { in: productIds }, qty: { equals: 0 } },
  });
  return r.count;
}
