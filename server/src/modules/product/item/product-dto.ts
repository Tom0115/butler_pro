import type { InventoryBizType, ProductDto } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { moneyText, qtyText } from '../../../common/utils/money.js';
import { splitAliasColumn } from './product-data.js';

// 商品行 → DTO（5.4）：Decimal → canonical 文本；列表/详情/写后回读三处共用，行类型取 Prisma.ProductGetPayload（include 即契约）。

// 列表/搜索行（含实时库存；不查期初流水 → initialQty 输出 undefined，契约允许）
export type ProductListRow = Prisma.ProductGetPayload<{
  include: {
    category: { select: { name: true } };
    brand: { select: { name: true } };
    unit: { select: { name: true } };
    inventory: { select: { qty: true } };
  };
}>;

// 详情行（列表基础上追加期初 INIT 流水一条：库存真相在流水，不在商品表）
export type ProductDetailRow = Prisma.ProductGetPayload<{
  include: {
    category: { select: { name: true } };
    brand: { select: { name: true } };
    unit: { select: { name: true } };
    inventory: { select: { qty: true } };
    inventoryRecords: {
      where: { bizType: InventoryBizType };
      orderBy: { id: 'asc' };
      take: 1;
      select: { changeQty: true };
    };
  };
}>;

export function toProductDto(r: ProductListRow | ProductDetailRow): ProductDto {
  const records = 'inventoryRecords' in r ? r.inventoryRecords : undefined;
  return {
    id: Number(r.id),
    code: r.code,
    name: r.name,
    aliases: splitAliasColumn(r.aliases),
    categoryId: r.categoryId != null ? Number(r.categoryId) : null,
    categoryName: r.category?.name ?? null,
    brandId: r.brandId != null ? Number(r.brandId) : null,
    brandName: r.brand?.name ?? null,
    spec: r.spec,
    unitId: Number(r.unitId),
    unitName: r.unit?.name ?? '',
    salePrice: moneyText(r.salePrice),
    minStock: r.minStock != null ? moneyText(r.minStock) : null,
    maxStock: r.maxStock != null ? moneyText(r.maxStock) : null,
    status: r.status,
    // 乐观锁令牌（2026-10-31）：编辑表单装载走 detail，陈旧保存由 CAS 拒（PRODUCT_VERSION_CONFLICT）
    version: r.version,
    remark: r.remark,
    // 档案进货价：2026-11-02 起全员可见（不再有成本字段门）
    purchasePrice: r.purchasePrice != null ? moneyText(r.purchasePrice) : null,
    qty: r.inventory ? qtyText(r.inventory.qty) : '0.00',
    // 期初归档：库存取 INIT 流水（仅详情装载）。无流水即 0.00（2026-11-03）：建档填 0 与没填都不落流水，「有没有 INIT 行」只说明系统写没写行、不说明用户填了 0——
    // 输出 null 会让两种情形都变成「不知道」，而界面上这一格本来就只有「数量」一个语义
    initialQty: records == null ? undefined : records[0] != null ? qtyText(records[0].changeQty) : '0.00',
    createdAt: formatDateTime(r.createdAt),
  };
}
