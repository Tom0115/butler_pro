import { h } from 'vue';
import type { ProductDto } from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { defineSuggest } from '@/components/ui/entry-table';
import { money } from '@/utils/format';

// 选中商品写进行对象的标准字段：消费方的行至少含这几个 key（存原始字符串，换算/合计归消费方）
export interface ProductLineFields {
  productId: number | null;
  name: string;
  spec: string;
  unit: string;
  price: string;
}

export interface ProductSuggestOptions {
  // 选中时带出的价格：销售开单用售价（默认）；采购录入用档案进货价（无 product.cost 权限时服务端给 null → 留空）
  price?: 'salePrice' | 'purchasePrice';
  // 每次搜索的候选上限，默认 20
  limit?: number;
}

// EntryTable 的商品候选适配器（domain 桶：绑定商品实体，销售/采购录入共用）：
// 关键词走商品列表接口（服务端分词 AND 全命中，仅启用商品）；候选行 = 名称·规格 | 单位 | 价格 | 库存；
// 成本类字段不进候选（服务端已按权限过滤，此处也不展示）；选中把 ProductLineFields 写进行
export function productSuggest(options: ProductSuggestOptions = {}) {
  const priceField = options.price ?? 'salePrice';
  return defineSuggest<ProductDto>({
    search: async (keyword) => {
      const res = await productApi.productList({
        page: 1,
        pageSize: options.limit ?? 20,
        status: 'enabled',
        keywords: keyword,
      });
      return res.list;
    },
    itemKey: (p) => p.id,
    render: (p) =>
      h('div', { class: 'flex items-center gap-[12px]' }, [
        h('span', { class: 'min-w-0 flex-1 truncate' }, p.spec ? `${p.name}  ${p.spec}` : p.name),
        h('span', { class: 'w-[40px] shrink-0 text-black/45' }, p.unitName),
        h('span', { class: 'w-[80px] shrink-0 text-right' }, money(p[priceField])),
        h('span', { class: 'w-[96px] shrink-0 text-right text-black/45' }, p.qty == null ? '' : `库存 ${p.qty}`),
      ]),
    onPick: (p, row) => {
      row.productId = p.id;
      row.name = p.name;
      row.spec = p.spec ?? '';
      row.unit = p.unitName;
      row.price = p[priceField] ?? '';
    },
    emptyText: '无匹配商品',
  });
}
