import type { ProductDto } from '@butler/api-contracts';
import { PRODUCT_STATUS } from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { defineSuggest, type ProSuggestColumn } from '@/components/ui/pro-table';
import { usePermission } from '@/composables/use-permission';
import { money } from '@/utils/format';

// 选中商品写进行对象的标准字段：消费方的行至少含这几个 key（存原始字符串，换算/合计归消费方）
export interface ProductLineFields {
  productId: number | null;
  code: string;
  brand: string;
  name: string;
  spec: string;
  unit: string;
  price: string;
  qty: string;
}

export interface ProductSuggestOptions {
  // 选中时带出的价格：销售开单用售价（默认）；采购录入用档案进货价（无 product.cost 权限时服务端给 null → 留空）。
  // 只决定"填哪个价"，下拉里两个价格列始终按权限展示
  price?: 'salePrice' | 'purchasePrice';
  // 每次搜索的候选上限，默认 20
  limit?: number;
}

// 下拉总宽：有进货价列 800，无权限隐藏该列时同步收窄，商品列拿到的弹性宽度（约 314px ≈ 24 个中文字）两种形态一致
const SUGGEST_WIDTH = 800;
const PURCHASE_PRICE_COL_WIDTH = 84;

// EntryTable 的商品候选适配器（domain 桶：绑定商品实体，销售/采购录入共用；读权限，须在组件 setup 内调用）：
// 关键词走商品列表接口（服务端分词 AND 全命中，仅启用商品；search_text 含编码/名称/别名/规格/品牌）；
// 下拉为表格形式——编码 | 商品（主行名称 + 副行规格）| 品牌 | 单位 | 销售价 | 进货价 | 库存：
// 名称/规格是区分性信息，独占唯一的弹性列；其余确认性信息定宽。进货价受 product.cost 权限——无权限时整列隐藏
// （服务端给 null，留一列空白只会让人疑惑）；均价/最近进价等成本字段不进候选。
// 主/副行单行省略、悬停 title 全文、命中词高亮均为 EntryTable 通用层能力。选中把 ProductLineFields 写进行
export function productSuggest(options: ProductSuggestOptions = {}) {
  const priceField = options.price ?? 'salePrice';
  const canSeeCost = usePermission().has('product.cost');
  const purchasePriceColumn: ProSuggestColumn<ProductDto>[] = canSeeCost
    ? [
        {
          key: 'purchasePrice',
          title: '进货价',
          width: PURCHASE_PRICE_COL_WIDTH,
          align: 'right',
          render: (p) => (p.purchasePrice == null ? '' : money(p.purchasePrice)),
        },
      ]
    : [];
  return defineSuggest<ProductDto>({
    search: async (keyword) => {
      const res = await productApi.productList({
        page: 1,
        pageSize: options.limit ?? 20,
        status: PRODUCT_STATUS.ENABLED,
        keywords: keyword,
      });
      return res.list;
    },
    itemKey: (p) => p.id,
    columns: [
      { key: 'code', title: '编码', width: 90 },
      { key: 'name', title: '商品', secondary: (p) => p.spec ?? '' },
      { key: 'brandName', title: '品牌', width: 90 },
      { key: 'unitName', title: '单位', width: 48, align: 'center' },
      { key: 'salePrice', title: '销售价', width: 84, align: 'right', render: (p) => money(p.salePrice) },
      ...purchasePriceColumn,
      { key: 'qty', title: '库存', width: 90, align: 'right', render: (p) => (p.qty == null ? '' : p.qty) },
    ],
    onPick: (p, row) => {
      row.productId = p.id;
      row.code = p.code;
      row.brand = p.brandName ?? '';
      row.name = p.name;
      row.spec = p.spec ?? '';
      row.unit = p.unitName;
      row.price = p[priceField] ?? '';
      // 数量默认 1：仅空时填入——换商品不覆盖已录数量（REQUIREMENTS 3.2）；选中直落数量格全选，改数即录、回车保 1
      if (row.qty == null || row.qty === '') row.qty = '1';
    },
    // 选中即落数量格：名称/规格/单位/价格已由 onPick 带出，数量是选中后第一个要录的字段（销售/采购一致）
    pickJumpTo: 'qty',
    width: canSeeCost ? SUGGEST_WIDTH : SUGGEST_WIDTH - PURCHASE_PRICE_COL_WIDTH,
    // 空态主行单句（2026-10-05 弹层级空态规格：次行"回车跳下一格"由层统一附加）
    emptyText: '无匹配商品',
  });
}
