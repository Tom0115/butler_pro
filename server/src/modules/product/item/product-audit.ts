import { Prisma } from '../../../generated/prisma-client/client.js';

// 商品审计快照：建档的 after 与编辑的 before/after 共用同一份字段清单（2026-11-03）。
// 三条快照各写一遍 = 同一规则的第二份副本，加字段时必漏一处（坑 94）；这里只有一份映射，类型上就要求调用方给齐。
// 进货价（purchasePrice）不进这份公共快照：建档/编辑时成本由 recordPriceHistory 单独成史（2026-11-02）；
// 删除是例外——价格史随商品级联删除，见下面的 productDeleteSnapshot。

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

// 行 → 审计快照（bigint→number、Decimal→十进制文本；别名保持库内逗号串，与编辑日志同形）。
// 金额用 Decimal.toString()（"12.5"），不走 moneyText（"12.50"）：快照只用于前后比对，before/after 同一口径即可；
// 想跟价格历史的 to_price（moneyText）逐字对比时会差末尾零——那是另一份记录，别指望这里对齐（2026-11-03 更正原注释）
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

// ---------------- 删除专用快照（2026-11-04 商品域审查 F1） ----------------

// 删除快照需要的行字段 = 主键 + 公共快照 + 进货价
// id 给「删掉的是哪一行」用：单删的 targetId 是它，批删的逐行快照也带它
export interface ProductDeleteRow extends ProductAuditRow {
  id: bigint;
  purchasePrice: Prisma.Decimal | null;
}

// 删除 why 要单独带上成本：product_price_history 是 ON DELETE CASCADE，商品一删价格史一起消失，
// 「这个商品当初进价多少」再没有任何留痕面。建档/编辑可以不记（价格史自成一份），删除不行——
// 删掉的是档案本身，连带把它唯一的历史一起删了（api.md「商品删除语义」的承诺就靠这份快照兑现）
export function productDeleteSnapshot(r: ProductDeleteRow) {
  return {
    ...productAuditSnapshot(r),
    purchasePrice: priceText(r.purchasePrice),
  };
}

// 批量删除的逐行快照（公共快照的紧凑子集：不含别名/备注/上下限/品牌分类/状态）：
// 批量上限 200 行，整份快照最坏约 100KB——所以日志**列表**只回裁剪预览（log.service 的
// LOG_DETAIL_PREVIEW_MAX），全量仍完整落在 operation_logs.detail（api.md「商品删除语义」）；
// 留的列只回答两个问题——删的是哪个商品（编码/名称/规格/单位）、钱是多少（售价/进货价）
export interface ProductDeleteLineRow {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  unitId: bigint;
  // 价格由删除内核统一归一成 Decimal（raw SQL 的 ::text 经 Decimal 去掉尾零）；priceText 两种形态都吃，
  // 单删快照给 Decimal、批量紧凑快照同样给 Decimal，两份快照仍逐字可比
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

// 价格文本单点：raw SQL 的 ::text 会给 "12.50"，Decimal.toString() 给 "12.5"——过一遍 Decimal 去掉尾零，
// 保证批量与单删的快照逐字可比（快照的价值就在于前后两份能直接 diff）
function priceText(v: Prisma.Decimal | string | null): string | null {
  if (v == null) return null;
  return new Prisma.Decimal(v.toString()).toString();
}
