import { useQuery } from '@tanstack/vue-query';
import type { ProductDto, SaleLastPriceItem } from '@butler/api-contracts';
import { TAX_RATE_OPTIONS } from '@butler/api-contracts';
import { productSuggest } from '@/components/domain/product-suggest';
import type { ProSuggest } from '@/components/ui/pro-table';
import { salesApi } from '@/api/sales';
import { usePermission } from '@/composables/use-permission';
import type { PosLine } from './use-sale-lines';

// 销售明细候选三件套（开单 Pos / 编辑 Edit 共用，2026-09-29 随编辑岛收口从 Pos.vue 抽出）：
// 商品候选（productSuggest + onPicked 语义外包）、单价格参考面板（最近成交价/零售价/进货价）、
// 税率参考面板（常用法定档）。依赖经 deps 注入——行数组与客户是页面状态，onPicked/onBaseChange
// 是 useSaleLines 的行联动。
// 2026-10-10 起，单价格/税率面板与最近成交价查询提升为 trade* 共享工厂（退货开单同源复用，
// 参数化注入行形状/客户/联动回调）——面板逻辑改一处两边生效，禁止再复制。

// ---------------- trade* 共享工厂（2026-10-10 自销售版提升，退货开单同源复用） ----------------

/** 参考面板消费的行形状（销售/退货行模型的公共子集） */
interface TradeSuggestLine {
  productId?: number | null;
  unit?: string | null;
  /** 档案零售价（选品写入位） */
  price?: string;
  /** 进货价快照（product.cost 可见，无权限为 null） */
  purchasePrice?: string | null;
}

/** 最近成交价批量查询（该客户 × 已绑商品集；散客/无商品不查）——销售/退货共用一份缓存 */
export function useTradeLastPriceQuery(deps: {
  customerId: () => number | null;
  lines: () => Array<{ productId?: number | null }>;
}) {
  const lastPriceProductIds = computed(() => {
    const ids = new Set<number>();
    for (const l of deps.lines()) if (l.productId != null) ids.add(l.productId);
    return [...ids].sort((a, b) => a - b);
  });
  const { data: lastPriceData } = useQuery({
    queryKey: computed(() => ['sale', 'last-price', deps.customerId(), lastPriceProductIds.value]),
    queryFn: () =>
      salesApi.saleLastPrice({
        customerId: deps.customerId() as number,
        productIds: lastPriceProductIds.value,
      }),
    enabled: computed(() => deps.customerId() != null && lastPriceProductIds.value.length > 0),
  });
  return { lastPriceList: computed(() => lastPriceData.value?.list ?? []) };
}

type TradePriceSuggestItem = {
  kind: 'last' | 'retail' | 'purchase' | 'none';
  label: string;
  price: string | null;
};

/** 单价格参考面板（最近成交价/零售价/进货价 三档，product.cost 显隐进货价）：显式选用
 *  写入单价并经 onBaseChange 按当前折扣率重算折后。最近成交价 = 该客户维度（同源
 *  last-price 端点）；散客/无成交时展示 0.00 行（选用即纯跳格） */
export function tradePriceSuggest(deps: {
  lines: () => Array<TradeSuggestLine>;
  customerId: () => number | null;
  lastPriceList: () => SaleLastPriceItem[];
  canSeeCost: boolean;
  /** 选用参考价写入单价后的行联动（重算折后） */
  onBaseChange: (row: unknown) => void;
  emptyText?: string;
}): ProSuggest {
  return {
    search: (_keyword, row) => {
      const line = row as TradeSuggestLine;
      if (line.productId == null) return [];
      const items: TradePriceSuggestItem[] = [];
      const last =
        deps.customerId() != null
          ? deps.lastPriceList().find((r) => r.productId === line.productId)
          : undefined;
      if (last) {
        items.push({
          kind: 'last',
          label: `最近成交价：${last.unitPrice} × ${String(Number(last.qty))} ${line.unit ?? ''}（${last.saleDate.slice(5)}）`,
          price: last.unitPrice,
        });
      } else {
        items.push({ kind: 'none', label: '最近成交价：0.00', price: null });
      }
      items.push({
        kind: 'retail',
        label: `零售价：${line.price ?? '0.00'}`,
        price: line.price ?? null,
      });
      // 进货价行按 product.cost 显隐（服务端对无权限者已把 purchasePrice 置 null，此处是
      // 第二道闸；有权限但未设置时展示 0.00、选用不写值）
      if (deps.canSeeCost) {
        items.push({
          kind: 'purchase',
          label: `进货价：${line.purchasePrice ?? '0.00'}`,
          price: line.purchasePrice ?? null,
        });
      }
      return items;
    },
    itemKey: (it) => (it as TradePriceSuggestItem).kind,
    render: (it) => (it as TradePriceSuggestItem).label,
    onPick: (it, row) => {
      const item = it as TradePriceSuggestItem;
      if (item.price == null) return; // 展示行（0.00）= 无操作，选中即纯跳格
      const line = row as { listPrice?: string | null };
      line.listPrice = item.price;
      deps.onBaseChange(row);
    },
    openOnActivate: true,
    noInitialHighlight: true,
    emptyText: deps.emptyText ?? '无价格参考',
    width: 360,
  };
}

/** 税率参考面板（常用法定档纯展示，0 标免税；显式采用，Enter 跳过不打扰键盘流） */
export function tradeTaxSuggest(): ProSuggest {
  type TaxRateItem = { rate: number };
  return {
    search: () => TAX_RATE_OPTIONS.map((rate) => ({ rate })),
    itemKey: (it) => String((it as TaxRateItem).rate),
    render: (it) => {
      const r = (it as TaxRateItem).rate;
      return r === 0 ? '0%（免税）' : `${r}%`;
    },
    onPick: (it, row) => {
      (row as { taxRate: number }).taxRate = (it as TaxRateItem).rate;
    },
    openOnActivate: true,
    activateOnBaseline: true,
    noInitialHighlight: true,
    width: 180,
  };
}

export function useSaleSuggests(deps: {
  lines: () => PosLine[];
  customerId: () => number | null;
  onPicked: (p: ProductDto, line: PosLine, index: number) => void;
  onBaseChange: (line: PosLine) => void;
}): {
  nameSuggest: ProSuggest;
  priceSuggest: ProSuggest;
  taxRateSuggest: ProSuggest;
} {
  // 商品候选：productSuggest 标准字段写入（productId/code/brand/name/spec/unit/price、数量默认 1）
  // + 页面语义（onPicked：档案价 → 折扣基准、折后单价重算、末行选品追加新空行）
  const baseSuggest = productSuggest({ price: 'salePrice' });
  const nameSuggest: ProSuggest = {
    ...baseSuggest,
    onPick: (p, row, index) => {
      baseSuggest.onPick?.(p, row, index);
      deps.onPicked(p as ProductDto, row as PosLine, index);
    },
  };

  // ---------------- 单价格/税率参考（trade* 共享工厂，2026-10-10 提升退货同源复用） ----------------

  const { lastPriceList } = useTradeLastPriceQuery({
    customerId: deps.customerId,
    lines: deps.lines,
  });
  const canSeeCost = usePermission().has('product.cost');
  const priceSuggest = tradePriceSuggest({
    lines: deps.lines,
    customerId: deps.customerId,
    lastPriceList: () => lastPriceList.value,
    canSeeCost,
    emptyText: '无价格参考（散客自定义行）',
    onBaseChange: (row) => deps.onBaseChange(row as PosLine),
  });
  const taxRateSuggest = tradeTaxSuggest();

  return { nameSuggest, priceSuggest, taxRateSuggest };
}
