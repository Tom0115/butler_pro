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

// 单价格候选条目：kind 仅作 itemKey；null 价格 = 展示行（最近成交 0.00 / 进货价未设置），
// 选用无意义不写值
type PriceSuggestItem = {
  kind: 'last' | 'retail' | 'purchase' | 'none';
  label: string;
  price: string | null;
};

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

  // ---------------- 最近成交价参考（3.3：单价格下拉双候选，显式选用） ----------------

  // 批量参考价：客户已选 + 已绑商品集变化时一次拉齐（queryKey 含两者，散客/无商品不查；
  // 客户切换只换参考数据，绝不触碰已录单价——联动仅作用于下拉数据层）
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
  const lastPriceByProduct = computed(() => {
    const m = new Map<number, SaleLastPriceItem>();
    for (const r of lastPriceData.value?.list ?? []) m.set(r.productId, r);
    return m;
  });

  // 单价格候选：价格参考面板（保持项已删——伪选项，当前值就在格子里）：首项 = 最近成交价
  // （Enter 即采用，回车顺路）；无成交时首项为 0.00 展示行（onPick 无操作，Enter 等价普通
  // 跳格，天然垫底）；其后零售价/进货价（↓ 换高亮选用）。打字即关层（inputTrigger:false）
  // ——看价靠落格、改价靠打字，手输后 Enter 是普通跳格不被覆盖
  const canSeeCost = usePermission().has('product.cost');
  const priceSuggest: ProSuggest = {
    search: (_keyword, row) => {
      const line = row as PosLine;
      if (line.productId == null) return [];
      const last = lastPriceByProduct.value.get(line.productId);
      const items: PriceSuggestItem[] = [];
      if (last) {
        const qty = String(Number(last.qty)); // canonical 两位 → 展示最简（20.00 → 20）
        items.push({
          kind: 'last',
          label: `最近成交价：${last.unitPrice} × ${qty} ${line.unit ?? ''}（${last.saleDate.slice(5)}）`,
          price: last.unitPrice,
        });
      } else {
        items.push({ kind: 'none', label: '最近成交价：0.00', price: null });
      }
      items.push({
        kind: 'retail',
        label: `零售价：${line.salePrice ?? '0.00'}`,
        price: line.salePrice ?? null,
      });
      // 进货价行按 product.cost 显隐（服务端对无权限者已把 purchasePrice 置 null，此处是第二道闸；
      // 有权限但未设置时展示 0.00、选用不写值）
      if (canSeeCost) {
        items.push({
          kind: 'purchase',
          label: `进货价：${line.purchasePrice ?? '0.00'}`,
          price: line.purchasePrice ?? null,
        });
      }
      return items;
    },
    itemKey: (it) => (it as PriceSuggestItem).kind,
    render: (it) => (it as PriceSuggestItem).label,
    onPick: (it, row) => {
      const item = it as PriceSuggestItem;
      if (item.price == null) return; // 展示行（0.00）= 无操作，选中即纯跳格
      const line = row as PosLine;
      line.listPrice = item.price;
      deps.onBaseChange(line); // 联动折后单价（onPick 不走 onChange 输入通道，须手动补）
    },
    // 选中后统一前进跳格（折扣率）：数量在单价之前的链路上必已录好，选用后反跳数量是
    // 倒退、且落回全选态有覆盖数量的误操作风险；想对齐参考价的"× 20 件"回去改数量，
    // Shift+Tab 一步即到。常驻参考面板：落格即弹 + 无预选 + 打字不关层——价格一直看得见，
    // 但任何采用都必须显式伸手(↓+Enter 或鼠标点击);层开时 Enter/Tab = 跳过(不采用任何
    // 价格),手输改价后回车是普通跳格不被覆盖。空行/自定义行单价为空,格值非空才弹天然过滤
    openOnActivate: true,
    noInitialHighlight: true,
    emptyText: '无价格参考（散客自定义行）',
    width: 360,
  };

  // 税率候选（与单价格参考面板同范式，纯展示参考）：search 无视关键词——落格/打字
  // 始终展示同一组常用法定税率，不随输入过滤；无预选——层开时 Enter/Tab 跳过不打扰
  // 键盘流，↓ 导航或点选才显式采用。税率本身自由输入（0–100 两位小数，契约把关），
  // 候选只是快捷采用常用档位。候选 0 标"0%（免税）"说明含义
  type TaxRateItem = { rate: number };
  const taxRateSuggest: ProSuggest = {
    search: () => TAX_RATE_OPTIONS.map((rate) => ({ rate })),
    itemKey: (it) => String((it as TaxRateItem).rate),
    render: (it) => {
      const r = (it as TaxRateItem).rate;
      return r === 0 ? '0%（免税）' : `${r}%`;
    },
    onPick: (it, row) => {
      (row as PosLine).taxRate = (it as TaxRateItem).rate;
    },
    openOnActivate: true,
    // 基线态（默认 0 不加收）也弹：法定档速选在基线态同样有用——2026-10-05 非打字入口
    // 「基线视同空」定稿后税率的既有行为经此声明显式保留（单价那类基线=无参考信息的
    // 列不声明，blur 落基线不再骗出空面板）
    activateOnBaseline: true,
    noInitialHighlight: true,
    width: 180,
  };

  return { nameSuggest, priceSuggest, taxRateSuggest };
}
