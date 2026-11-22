import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { PriceTarget, ProductDto } from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { toastSuccess } from '@/api/toast';

/** 行内快速改价（商品列表 2026-10-24 拆分）：双击价格格 → 输新价 → 回车/失焦保存
 *
 * 失败 reject 由 PriceEditCell 保持编辑态（不在这里吞），成功 toast；改价不提供撤销。
 * 价格历史查询与详情抽屉同 queryKey 共享缓存——编辑态参考用「上次调价」而非成本/毛利
 * （不做成本体系），故 popover 只展示该字段最近一次调价。
 *
 * 期望值（2026-11-14）：每次改价都基于「进入编辑时看到的值」做 compare-and-set，不再后写者胜；
 * 服务端锁内不符回 PRODUCT_PRICE_CHANGED（提示"价格已被他人修改，请刷新后重试"），这里顺势失效
 * 缓存让界面刷新。
 */
export function useProductPriceEdit() {
  const queryClient = useQueryClient();

  const { mutateAsync: updatePriceAsync } = useMutation({
    mutationFn: (input: {
      id: number;
      field: 'salePrice' | 'purchasePrice';
      /** 原值（仅用于提示文案与首填判定，不参与请求体） */
      from: string | null;
      value: string | null;
      /** 期望值：始终携带（进入编辑时看到的值） */
      expected: string | null;
    }) => {
      const expectedKey = input.field === 'salePrice' ? 'expectedSalePrice' : 'expectedPurchasePrice';
      return productApi.productUpdatePrice({
        id: input.id,
        [input.field]: input.value,
        ...(input.expected === undefined ? {} : { [expectedKey]: input.expected }),
      });
    },
    onSuccess: (updated, input) => {
      const label = input.field === 'salePrice' ? '售价' : '进货价';
      if (input.from == null) {
        toastSuccess(`已设置${label}「${updated.name}」`);
      } else if (input.value == null) {
        toastSuccess(`已清空${label}「${updated.name}」${input.from} → 未设置`);
      } else {
        toastSuccess(`已改${label}「${updated.name}」${input.from} → ${updated[input.field] ?? '未设置'}`);
      }
      void queryClient.invalidateQueries({ queryKey: ['product'] });
    },
    onError: () => {
      // PRODUCT_PRICE_CHANGED 等失败已在拦截器提示；这里补一次失效，避免界面继续显示别人的旧价
      void queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  /** value 传 null = 清空（当前只对进货价开放）；清空会带上"我看到的旧值"做校验 */
  async function onUpdatePrice(
    row: ProductDto,
    field: 'salePrice' | 'purchasePrice',
    value: string | null,
  ): Promise<void> {
    const from = row[field];
    await updatePriceAsync({
      id: row.id,
      field,
      from,
      value,
      // 所有改价都带期望值：期间别人改过同字段就由服务端拒绝
      expected: from,
    });
  }

  // ---- 编辑态参考：进入编辑态拉价格历史（与详情抽屉同 queryKey 共享缓存）----
  const editingPrice = ref<{ rowId: number; field: PriceTarget } | null>(null);
  const priceHistoryQuery = useQuery({
    queryKey: computed(() => ['product', 'price-history', editingPrice.value?.rowId ?? null]),
    queryFn: () => productApi.productPriceHistory({ id: editingPrice.value!.rowId }),
    enabled: computed(() => editingPrice.value != null),
  });
  const priceReference = computed(() => {
    const q = editingPrice.value;
    if (!q) return '';
    const latest = (priceHistoryQuery.data.value?.list ?? []).find((r) => r.target === q.field);
    if (!latest) return '暂无调价记录';
    const day = latest.createdAt.slice(5, 10);
    const who = latest.username ? ` ${latest.username}` : '';
    // toPrice 为 null = 那次操作是「清空进货价」（2026-11-02 起会落这样的行），读成「清空」而不是空串
    const to = latest.toPrice ?? '清空';
    return latest.fromPrice == null
      ? `建档价 ${to} · ${day}${who}`
      : `上次调价 ${latest.fromPrice}→${to} · ${day}${who}`;
  });

  return { editingPrice, priceReference, onUpdatePrice };
}
