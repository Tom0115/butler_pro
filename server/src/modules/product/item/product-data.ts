import type { ProductStatus } from '@butler/api-contracts';
import { moneyText } from '../../../common/utils/money.js';
import { hasPermission, type JwtUserPayload } from '../../auth/auth.decorators.js';
import { buildSearchText } from '../../../common/utils/search-text.js';

// 商品可编辑字段映射（REQUIREMENTS 5.4）：create / update / Excel 导入三处共用一份，
// 防字段增减时漏改漂移（坑⑩）。searchText 随映射一并重算——名称/编码/规格/品牌/别名任一变化即变。
// 不在此列：成本四件套（系统维护，仅入库联动写）、期初归档（建档写入后不变）、creatorId（建档写）。

export interface ProductEditableInput {
  code: string;
  name: string;
  aliases: string[];
  spec: string | null;
  // searchText 计算用品牌名（名称解析在调用方：表单按 id 查、导入按名称解析）
  brandName: string | null;
  categoryId: number | bigint | null;
  brandId: number | bigint | null;
  unitId: number | bigint;
  salePrice: string;
  minStock: string | null;
  maxStock: string | null;
  status: ProductStatus;
  remark: string | null;
}

export function toProductData(dto: ProductEditableInput) {
  return {
    code: dto.code,
    name: dto.name,
    aliases: dto.aliases.length ? dto.aliases.join(',') : null,
    searchText: buildSearchText({
      name: dto.name,
      code: dto.code,
      spec: dto.spec,
      brandName: dto.brandName,
      aliases: dto.aliases,
    }),
    categoryId: dto.categoryId != null ? dto.categoryId : null,
    brandId: dto.brandId != null ? dto.brandId : null,
    spec: dto.spec,
    unitId: dto.unitId,
    salePrice: moneyText(dto.salePrice),
    minStock: dto.minStock != null ? moneyText(dto.minStock) : null,
    maxStock: dto.maxStock != null ? moneyText(dto.maxStock) : null,
    status: dto.status,
    remark: dto.remark,
  };
}

// 别名列 → 数组：严格对齐上面 toProductData 的 join(',')——只拆半角逗号、不 trim（往返解析）。
// 契约仅禁别名含半角逗号，全角逗号是合法别名成分；common 的 splitAliasText 连全角一起拆
// （搜索快照的宽松口径），往返解析用它会拆碎别名。
export function splitAliasColumn(raw: string | null | undefined): string[] {
  return raw ? raw.split(',').filter(Boolean) : [];
}

// 进货价写入只认 product.cost 角色（铁律 12 的写侧）：无权限端的表单本就不含该字段，
// 万一传了也忽略，避免看不见它的人把值清空；undefined = 不改动（空对象，Prisma 不触碰该列）
export function purchasePriceInput(
  value: string | null | undefined,
  operator: JwtUserPayload,
): { purchasePrice?: string | null } {
  if (value === undefined || !hasPermission(operator, 'product.cost')) return {};
  return { purchasePrice: value != null ? moneyText(value) : null };
}
