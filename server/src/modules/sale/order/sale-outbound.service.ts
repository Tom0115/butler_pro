import { Injectable } from '@nestjs/common';
import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { quantity } from '../../../common/money/index.js';

type Tx = Prisma.TransactionClient;

export interface SaleOutboundLine {
  productId: number | null;
  qty: string;
}

@Injectable()
export class SaleOutboundService {
  constructor(private readonly inventory: InventoryService) {}

  async outbound(tx: Tx, orderId: bigint, lines: SaleOutboundLine[], operatorId: bigint): Promise<void> {

    const ordered = lines
      .filter((l): l is SaleOutboundLine & { productId: number } => l.productId != null)
      .sort((a, b) => a.productId - b.productId);
    for (const l of ordered) {
      await this.inventory.changeStock(tx, {
        productId: BigInt(l.productId),
        changeQty: quantity(l.qty).negated().toDecimal().toString(),
        bizType: INVENTORY_BIZ_TYPES.SALE_OUT,
        bizId: orderId,
        operatorId,
      });
    }
  }
}
