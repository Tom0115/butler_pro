import type { Prisma } from '../../../generated/prisma-client/client.js';

// 商品审计快照：建档的 after 与编辑的 before/after 共用同一份字段清单（2026-11-03）。
// 三条快照各写一遍 = 同一规则的第二份副本，加字段时必漏一处（坑 94）；这里只有一份映射，类型上就要求调用方给齐。
// 进货价（purchasePrice）不进快照：成本变更由 recordPriceHistory 单独成史（2026-11-02）。

// 快照需要的行字段：来源 = 建档 RETURNING 行 / 编辑前后的整行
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

// 行 → 审计快照（bigint→number、Decimal→十进制文本；别名保持库内逗号串，与编辑日志同形）。金额不套 moneyText：日志与历史条目同口径（decimal.js 省略末尾零）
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
