import { computed, ref, type ComputedRef } from 'vue';
import { cmpMoney, discountPriceText, discountRateOf, lineAmountText, sumText } from '../../utils/money';

/** 开单行状态（金额/数量为 canonical 文本，9.10 string 模式；折扣率为百分比 number） */
export interface PosLine {
  key: number;
  productId?: number;
  name?: string;
  code?: string;
  spec?: string | null;
  unitName?: string | null;
  /** 商品档案售价（折扣基准，canonical 文本） */
  listPrice: string;
  qty: string | null;
  /** 折后成交单价（canonical 文本） */
  unitPrice: string | null;
  discountRate: number;
}

/** 商品档案索引（选中行时带出名称/规格/单位/售价） */
export type ProductIndex = Map<
  number,
  { name: string; code: string; spec: string | null; unitName: string | null; salePrice: string }
>;

let lineKeySeq = 1;
const emptyLine = (): PosLine => ({
  key: lineKeySeq++,
  listPrice: '0',
  qty: null,
  unitPrice: null,
  discountRate: 100,
});

/**
 * 销售开单行编辑状态机（3.3 最高频页面，键盘优先）：
 * 选中商品填充行 + 末行自动追加空行 + 焦点跳数量；
 * 折扣率改动 → 折后单价（与服务端 applyDiscountRate 同口径）；
 * 折后单价可直改（抹零）→ 反算折扣率仅作显示。
 * 行金额/合计为本地预览，以服务端落库为准（9.10）。
 */
export function useSaleLines(productById: ComputedRef<ProductIndex>) {
  const lines = ref<PosLine[]>([emptyLine()]);
  /** 数量输入框 focus 句柄表（选中商品后焦点跳数量）；非响应式，单元格挂载时注册 */
  const qtyRefs = new Map<number, { focus: () => void }>();

  function patch(key: number, part: Partial<PosLine>) {
    lines.value = lines.value.map((l) => (l.key === key ? { ...l, ...part } : l));
  }

  /** 选中商品：填充行 + 非末行时不动 / 末行时追加新空行 + 焦点跳数量 */
  function pickProduct(key: number, productId: number) {
    const p = productById.value.get(productId);
    if (!p) return;
    const next = lines.value.map((l) =>
      l.key === key
        ? {
            ...l,
            productId,
            name: p.name,
            code: p.code,
            spec: p.spec,
            unitName: p.unitName,
            listPrice: p.salePrice,
            unitPrice: l.unitPrice ?? p.salePrice,
            qty: l.qty ?? '1',
          }
        : l,
    );
    const isLast = next[next.length - 1]?.key === key;
    if (isLast) next.push(emptyLine());
    lines.value = next;
    setTimeout(() => qtyRefs.get(key)?.focus(), 0);
  }

  /** 折扣率改动 → 折后单价（与服务端 applyDiscountRate 同口径） */
  function onRateChange(key: number, listPrice: string, rate: number | null) {
    const r = rate == null ? 100 : rate;
    const hasPrice = cmpMoney(listPrice, 0) > 0;
    const discounted = hasPrice ? discountPriceText(listPrice, r) : '0';
    patch(key, { discountRate: r, unitPrice: discounted });
  }

  /** 折后单价直改（抹零）→ 反算折扣率仅作显示 */
  function onUnitPriceChange(key: number, listPrice: string, price: string | null) {
    const rate = price != null && cmpMoney(listPrice, 0) > 0 ? discountRateOf(listPrice, price) : 100;
    patch(key, { unitPrice: price, discountRate: rate });
  }

  function removeLine(key: number) {
    if (lines.value.length > 1) {
      lines.value = lines.value.filter((l) => l.key !== key);
    }
  }

  /** 已选商品且数量 > 0 的行（提交口径） */
  const filled = computed(() =>
    lines.value.filter((l) => l.productId != null && cmpMoney(l.qty ?? '0', '0') > 0),
  );
  const totalPreview = computed(() =>
    sumText(...filled.value.map((l) => lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'))),
  );

  return {
    lines,
    /** 清空重开一单（提交成功后） */
    resetLines: () => {
      lines.value = [emptyLine()];
    },
    patch,
    pickProduct,
    onRateChange,
    onUnitPriceChange,
    removeLine,
    filled,
    totalPreview,
    qtyRefs,
  };
}
