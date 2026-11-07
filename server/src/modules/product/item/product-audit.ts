import { Prisma } from '../../../generated/prisma-client/client.js';







export interface ProductAuditRow {
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  unitId: bigint;
  minStock: Prisma.Decimal | null;
  maxStock: Prisma.Decimal | null;
  salePrice: Prisma.Decimal;
  status: string;
  remark: string | null;
}




export function productAuditSnapshot(r: ProductAuditRow) {
  return {
    code: r.code,
    name: r.name,
    spec: r.spec,
    aliases: r.aliases,
    categoryId: r.categoryId != null ? Number(r.categoryId) : null,
    brandId: r.brandId != null ? Number(r.brandId) : null,
    unitId: Number(r.unitId),
    minStock: r.minStock != null ? r.minStock.toString() : null,
    maxStock: r.maxStock != null ? r.maxStock.toString() : null,
    salePrice: r.salePrice.toString(),
    status: r.status,
    remark: r.remark,
  };
}





export interface ProductDeleteRow extends ProductAuditRow {
  id: bigint;
  purchasePrice: Prisma.Decimal | null;
}




export function productDeleteSnapshot(r: ProductDeleteRow) {
  return {
    ...productAuditSnapshot(r),
    purchasePrice: priceText(r.purchasePrice),
  };
}





export interface ProductDeleteLineRow {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  unitId: bigint;


  salePrice: Prisma.Decimal | string;
  purchasePrice: Prisma.Decimal | string | null;
}

export function productDeleteLine(r: ProductDeleteLineRow) {
  return {
    id: Number(r.id),
    code: r.code,
    name: r.name,
    spec: r.spec,
    unitId: Number(r.unitId),
    salePrice: priceText(r.salePrice),
    purchasePrice: priceText(r.purchasePrice),
  };
}



function priceText(v: Prisma.Decimal | string | null): string | null {
  if (v == null) return null;
  return new Prisma.Decimal(v.toString()).toString();
}
