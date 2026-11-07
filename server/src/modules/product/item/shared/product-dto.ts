import type { InventoryBizType, ProductDto } from '@butler/api-contracts';
import type { Prisma } from '../../../../generated/prisma-client/client.js';
import { formatDateTime } from '../../../../common/utils/date.js';
import { moneyText, qtyText } from '../../../../common/utils/money.js';
import { splitAliasColumn } from './product-data.js';

export type ProductListRow = Prisma.ProductGetPayload<{
  include: {
    category: { select: { name: true } };
    brand: { select: { name: true } };
    unit: { select: { name: true } };
    inventory: { select: { qty: true } };
  };
}>;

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

    version: r.version,
    remark: r.remark,

    purchasePrice: r.purchasePrice != null ? moneyText(r.purchasePrice) : null,
    qty: r.inventory ? qtyText(r.inventory.qty) : '0.00',

    initialQty: records == null ? undefined : records[0] != null ? qtyText(records[0].changeQty) : '0.00',
    createdAt: formatDateTime(r.createdAt),
  };
}
