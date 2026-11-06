import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { ProductDto } from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { toastSuccess, toastUndo } from '@/api/toast';
import { newSubmitIntent, type SubmitIntent } from '@/api/idempotency';

/** 行内快速改价（商品列表 2026-10-24 拆分）：双击价格格 → 输新价 → 回车/失焦保存
 *
 * 失败 reject 由 PriceEditCell 保持编辑态（不在这里吞），成功带撤销。
 * 价格历史查询与详情抽屉同 queryKey 共享缓存——编辑态参考用「上次调价」而非成本/毛利
 * （不做成本体系），故 popover 只展示该字段最近一次调价。
 *
 * 期望值（2026-11-04）：改价本身是「后写者胜」，正常输入不带期望值；但两类调用必须带——
 * 撤销（把 price 改回我看到的旧值）与清空（把进货价置空）。它们若不加条件，中间别人刚改的价
 * 会被静默盖掉，而历史链里只留下一次"撤销/清空"。compare-and-set 不符时服务端回
 * PRODUCT_PRICE_CHANGED（提示"价格已被他人修改，请刷新后重试"），这里顺势失效缓存让界面刷新。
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
      /** 期望值：仅撤销/清空携带；undefined = 不校验（默认后写者胜） */
      expected?: string | null;
      /** 幂等键（2026-11-06）：改价是写操作，响应丢失后重试不能写出两条互相矛盾的价/历史 */
      intent?: SubmitIntent;
    }) => {
      const expectedKey = input.field === 'salePrice' ? 'expectedSalePrice' : 'expectedPurchasePrice';
      return productApi.productUpdatePrice(
        {
          id: input.id,
          [input.field]: input.value,
          ...(input.expected === undefined ? {} : { [expectedKey]: input.expected }),
        },
        input.intent ? { idempotencyKey: input.intent.key } : undefined,
      );
    },
    onSuccess: (updated, input) => {
      input.intent?.done();
      const label = input.field === 'salePrice' ? '售价' : '进货价';
      // 首填场景（from 为 null，如进货价未设置）无法"撤销回未设置"以外的动作，无撤销可言
      if (input.from == null) {
        toastSuccess(`已设置${label}「${updated.name}」`);
      } else {
        toastUndo(
          input.value == null
            ? `已清空${label}「${updated.name}」${input.from} → 未设置`
            : `已改${label}「${updated.name}」${input.from} → ${updated[input.field] ?? '未设置'}`,
          () => {
            // 撤销同样带期望值 = 我刚写进去的值：期间又被人改过就拒绝，不去覆盖别人的新价
            productApi
              .productUpdatePrice({
                id: input.id,
                [input.field]: input.from,
                ...(input.field === 'salePrice'
                  ? { expectedSalePrice: input.value ?? undefined }
                  : { expectedPurchasePrice: input.value }),
              })
              .then((restored) => {
                toastSuccess(`已撤销，${label}恢复为 ${restored[input.field] ?? '未设置'}`);
                void queryClient.invalidateQueries({ queryKey: ['product'] });
              })
              // 撤销失败的提示由拦截器统一 toast（含价格已被他人修改），这里只负责刷新界面
              .catch(() => {
                void queryClient.invalidateQueries({ queryKey: ['product'] });
              });
          },
        );
      }
      void queryClient.invalidateQueries({ queryKey: ['product'] });
    },
    onError: (_err, input) => {
      // 失败：作废这次意图的键（服务端没落 completed，下一次是新的提交，不该被判 content-changed）
      input.intent?.done();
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
    // 每次「改价」是一次新提交意图：键按 商品+字段 分 scope，成功后 done() 作废，
    // 同一次失败重试沿用同一个键（服务端能回放首次成功，不会写出两条价）
    const intent = newSubmitIntent(`product-price-${row.id}-${field}`);
    await updatePriceAsync({
      id: row.id,
      field,
      from,
      value,
      // 清空是破坏性动作：只有确认「我看到的那个值」没变才允许清
      expected: value == null ? from : undefined,
      intent,
    });
  }

  // ---- 编辑态参考：进入编辑态拉价格历史（与详情抽屉同 queryKey 共享缓存）----
  const editingPrice = ref<{ rowId: number; field: 'sale' | 'purchase' } | null>(null);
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
