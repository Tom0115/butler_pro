import { Injectable } from '@nestjs/common';
import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { dec } from '@butler/money-kernel';

type Tx = Prisma.TransactionClient;

export interface SaleOutboundLine {
  productId: bigint | null;
  qty: string;
}

@Injectable()
export class SaleOutboundService {
  constructor(private readonly inventory: InventoryService) {}

  async outbound(tx: Tx, orderId: bigint, lines: SaleOutboundLine[], operatorId: bigint): Promise<void> {

    const ordered = lines
      .filter((l): l is SaleOutboundLine & { productId: bigint } => l.productId != null)
      .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));
    for (const l of ordered) {
      await this.inventory.changeStock(tx, {
        productId: l.productId,
        changeQty: dec(l.qty).negated().toString(),
        bizType: INVENTORY_BIZ_TYPES.SALE_OUT,
        bizId: orderId,
        operatorId,
      });
    }
  }
}
