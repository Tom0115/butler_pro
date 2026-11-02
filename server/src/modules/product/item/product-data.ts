import type { ProductStatus } from '@butler/api-contracts';
import { moneyText } from '../../../common/utils/money.js';
import { buildSearchText } from '../../../common/utils/search-text.js';
import { dupKeyOf } from './product-duplicate.js';

// 商品可编辑字段映射（5.4）：create / update / Excel 导入三处共用一份（防字段增减漂移，坑⑩），searchText 随名称/编码/规格/别名任一变化重算，dupKey 随名称/规格/品牌任一变化重算；品牌不进 searchText（方案 A，走 search_token 两段式）；成本四件套、期初归档、creatorId 不在此列（系统维护或建档写入后不变）。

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
    // 唯一性键（数据库唯一索引）：名称/规格/品牌 三元组，唯一生成点就在这里——别处手拼会与运行时口径分叉（探针 probe:dup-key 兜底）
    dupKey: dupKeyOf(dto.name, dto.spec, dto.brandId),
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

// 进货价三态（2026-11-02 起无权限门）：undefined = 不改动（更新表单未提交该字段）、null = 清空、数值 = 写入（moneyText 收口两位）
export function purchasePriceInput(value: string | null | undefined): { purchasePrice?: string | null } {
  if (value === undefined) return {};
  return { purchasePrice: value != null ? moneyText(value) : null };
}
