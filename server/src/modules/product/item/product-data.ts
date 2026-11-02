import type { ProductStatus } from '@butler/api-contracts';
import { moneyText } from '../../../common/utils/money.js';
import { hasPermission, type JwtUserPayload } from '../../auth/auth.decorators.js';
import { buildSearchText } from '../../../common/utils/search-text.js';

// 商品可编辑字段映射（5.4）：create / update / Excel 导入三处共用一份（防字段增减漂移，坑⑩），searchText 随名称/编码/规格/别名任一变化重算；品牌不进 searchText（方案 A，走 search_token 两段式）；成本四件套、期初归档、creatorId 不在此列（系统维护或建档写入后不变）。

export interface ProductEditableInput {
  code: string;
  name: string;
  aliases: string[];
  spec: string | null;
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

// 别名列 → 数组：只拆半角逗号、不 trim，严格对齐 toProductData 的 join(',')；全角逗号是合法别名成分，用 common 的 splitAliasText 会把别名拆碎。
export function splitAliasColumn(raw: string | null | undefined): string[] {
  return raw ? raw.split(',').filter(Boolean) : [];
}

// 进货价只认 product.cost 角色（铁律 12 写侧）：无权限端的表单本就不含该字段，传了也忽略；undefined = 不改动。
export function purchasePriceInput(
  value: string | null | undefined,
  operator: JwtUserPayload,
): { purchasePrice?: string | null } {
  if (value === undefined || !hasPermission(operator, 'product.cost')) return {};
  return { purchasePrice: value != null ? moneyText(value) : null };
}
