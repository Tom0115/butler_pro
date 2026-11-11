import { Injectable } from '@nestjs/common';
import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { neg } from '../../../common/utils/money.js';

type Tx = Prisma.TransactionClient;

export interface SaleOutboundLine {

  productId: number | null;
  productName?: string | null;
  unitName?: string | null;

  spec?: string | null;

  brandName?: string | null;

  productCode?: string | null;

  searchText?: string | null;

  listPrice?: string | null;

  purchasePrice?: string | null;
  qty: string;
  unitPrice: string;
  discountRate: number;

  taxRate: number;
  amount: string;

  taxAmount: string;
  remark: string | null;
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
        changeQty: neg(l.qty),
        bizType: INVENTORY_BIZ_TYPES.SALE_OUT,
        bizId: orderId,
        operatorId,
      });
    }
  }
}
