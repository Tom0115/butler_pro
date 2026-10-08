import { Injectable } from '@nestjs/common';
import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { neg } from '../../common/utils/money.js';

/**
 * 销售出库管道（REQUIREMENTS D1/B1）：
 * 逐商品（id 序）扣库存（sale_out，不足拦截 D2）。
 * 调用方处于自己的事务内；开单出库与改单冲正重出共用本管道。
 * 2026-10-04 精简：移动加权成本体系退役，不再锁商品行读均价、不写成本快照。
 */

type Tx = Prisma.TransactionClient;

/** 出库行（金额已按 money.md 口径折算：qty/unitPrice/amount/taxAmount 为 canonical 两位文本） */
export interface SaleOutboundLine {
  /** null = 自定义行（非库存商品，不出库不扣库存） */
  productId: number | null;
  productName?: string | null; // 名称快照（标准行=行创建时点档案名；自定义行手打名称）
  unitName?: string | null; // 单位快照（同上）
  /** 规格快照（2026-10-06：标准行=行创建时点档案 spec，自定义行手输值；出库管道不消费，仅随建行落库） */
  spec?: string | null;
  /** 品牌名快照（行创建时点档案品牌名；自定义行 null；出库管道不消费） */
  brandName?: string | null;
  /** 商品编码快照（行创建时点档案编码；自定义行 null；出库管道不消费） */
  productCode?: string | null;
  /** 聚合搜索快照（2026-10-08）：名/码/规格/品牌/别名/单位 + 拼音首字母，冻结派生
   *  （档案后续改名不回填）；出库管道不消费，仅随建行落库 */
  searchText?: string | null;
  /** 档案售价快照（行创建时点 sale_price；自定义行 null）——仅建行时落库，出库管道不消费 */
  listPrice?: string | null;
  qty: string;
  unitPrice: string;
  discountRate: number;
  /** 行级税率存档（自由输入 0–100，0 = 不加收）；出库管道不消费，仅随建行落库 */
  taxRate: number;
  amount: string;
  /** 行税额快照 = round2(amount × taxRate/100)，计入应收（应收 = Σ(金额 + 税额) − 优惠）；出库管道不消费，仅随建行落库 */
  taxAmount: string;
  remark: string | null;
}

@Injectable()
export class SaleOutboundService {
  constructor(private readonly inventory: InventoryService) {}

  async outbound(tx: Tx, orderId: number, lines: SaleOutboundLine[], operatorId: number): Promise<void> {
    for (const l of lines) {
      // 自定义行（非库存商品）：不出库、不扣库存
      if (l.productId == null) continue;
      await this.inventory.changeStock(tx, {
        productId: l.productId,
        changeQty: neg(l.qty),
        bizType: INVENTORY_BIZ_TYPES.SALE_OUT,
        bizId: orderId,
        operatorId,
      });
    }
  }
}
