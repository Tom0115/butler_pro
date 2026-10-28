import { Injectable } from '@nestjs/common';
import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { neg } from '../../../common/utils/money.js';

/**
 * 销售出库管道（REQUIREMENTS C1/B1）：
 * 逐商品（id 序）扣库存（sale_out；库存允许为负不拦截，见 C2）。
 * 调用方处于自己的事务内；开单出库与改单冲正重出共用本管道。
 * 无成本体系：不锁商品行读均价、不写成本快照。
 */

type Tx = Prisma.TransactionClient;

// 出库行（金额已按 money.md 口径折算：qty/unitPrice/amount/taxAmount 为 canonical 两位文本）
export interface SaleOutboundLine {
  // null = 自定义行（非库存商品，不出库不扣库存）
  productId: number | null;
  productName?: string | null; // 名称快照（标准行=行创建时点档案名；自定义行手打名称）
  unitName?: string | null; // 单位快照（同上）
  // 规格快照（2026-10-06：标准行=行创建时点档案 spec，自定义行手输值；出库管道不消费，仅随建行落库）
  spec?: string | null;
  // 品牌名快照（行创建时点档案品牌名；自定义行 null；出库管道不消费）
  brandName?: string | null;
  // 商品编码快照（行创建时点档案编码；自定义行 null；出库管道不消费）
  productCode?: string | null;
  /** 聚合搜索快照（2026-10-08）：名/码/规格/品牌/别名/单位 + 拼音首字母，冻结派生
   *  （档案后续改名不回填）；出库管道不消费，仅随建行落库 */
  searchText?: string | null;
  // 档案售价快照（行创建时点 sale_price；自定义行 null）——仅建行时落库，出库管道不消费
  listPrice?: string | null;
  qty: string;
  unitPrice: string;
  discountRate: number;
  // 行级税率存档（自由输入 0–100，0 = 不加收）；出库管道不消费，仅随建行落库
  taxRate: number;
  amount: string;
  // 行税额快照 = round2(amount × taxRate/100)，计入应收（应收 = Σ(金额 + 税额) − 优惠）；出库管道不消费，仅随建行落库
  taxAmount: string;
  remark: string | null;
}

@Injectable()
export class SaleOutboundService {
  constructor(private readonly inventory: InventoryService) {}

  async outbound(tx: Tx, orderId: number, lines: SaleOutboundLine[], operatorId: number): Promise<void> {
    // 按 productId 升序出库（2026-10-27）：库存行锁的获取顺序必须全局一致，否则两张
    // 商品顺序相反的单同时提交会成环死锁（实测 PostgreSQL 1016ms 后杀掉一个，抛 40P01）。
    // 采购（purchase.service）与销售退货（sale-return.service）早已按 id 序加锁，本管道是
    // 唯一按用户录入顺序加锁的路径——POS 里商品顺序就是扫码顺序，不可控。
    // 销售明细禁止同商品两行（POS 改数量而非分行），故只需排序、无需合并。
    const ordered = lines
      .filter((l): l is SaleOutboundLine & { productId: number } => l.productId != null)
      .sort((a, b) => a.productId - b.productId);
    for (const l of ordered) {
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
