import type { InventoryBizType, ProductDto } from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { formatDate, formatDateTime } from '../../common/utils/date.js';
import { costText, moneyText, qtyText } from '../../common/utils/money.js';

// 商品行 → DTO 序列化（REQUIREMENTS 5.4 / 铁律 12）：Decimal → canonical 文本
// （money.md string 模式）：金额两位/成本四位；成本可见字段按 canSeeCost 过滤后下发。
// 列表/详情/写后回读三处共用，行类型取 Prisma.ProductGetPayload（include 即契约）。

/** 列表/搜索行（含实时库存；不查期初流水 → initialQty 输出 undefined，契约允许） */
export type ProductListRow = Prisma.ProductGetPayload<{
  include: {
    category: { select: { name: true } };
    brand: { select: { name: true } };
    unit: { select: { name: true } };
    inventory: { select: { qty: true } };
    defaultSupplier: { select: { name: true } };
  };
}>;

/** 详情行（列表基础上追加期初 INIT 流水一条：库存真相在流水，不在商品表） */
export type ProductDetailRow = Prisma.ProductGetPayload<{
  include: {
    category: { select: { name: true } };
    brand: { select: { name: true } };
    unit: { select: { name: true } };
    inventory: { select: { qty: true } };
    defaultSupplier: { select: { name: true } };
    inventoryRecords: {
      where: { bizType: InventoryBizType };
      orderBy: { id: 'asc' };
      take: 1;
      select: { changeQty: true };
    };
  };
}>;

export function toProductDto(
  r: ProductListRow | ProductDetailRow,
  canSeeCost: boolean,
): ProductDto {
  const records = 'inventoryRecords' in r ? r.inventoryRecords : undefined;
  return {
    id: Number(r.id),
    code: r.code,
    name: r.name,
    aliases: r.aliases ? r.aliases.split(',').filter(Boolean) : [],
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
    remark: r.remark,
    // 成本相关字段：仅 product.cost 角色可见（铁律 12）——档案进货价 + 系统维护的成本四件套
    purchasePrice: canSeeCost && r.purchasePrice != null ? moneyText(r.purchasePrice) : null,
    avgCost: canSeeCost && r.avgCost != null ? costText(r.avgCost) : null,
    lastCostPrice: canSeeCost && r.lastCostPrice != null ? costText(r.lastCostPrice) : null,
    lastPurchaseDate: canSeeCost && r.lastPurchaseDate ? formatDate(r.lastPurchaseDate) : null,
    defaultSupplierName: canSeeCost ? (r.defaultSupplier?.name ?? null) : null,
    qty: r.inventory ? qtyText(r.inventory.qty) : '0.00',
    // 期初归档：库存取 INIT 流水（仅详情装载），成本为建档归档列（product.cost 权限）
    initialQty:
      records == null
        ? undefined
        : records[0] != null
          ? qtyText(records[0].changeQty)
          : null,
    initialAvgCost: canSeeCost && r.initialAvgCost != null ? costText(r.initialAvgCost) : null,
    canSeeCost,
    createdAt: formatDateTime(r.createdAt),
  };
}
