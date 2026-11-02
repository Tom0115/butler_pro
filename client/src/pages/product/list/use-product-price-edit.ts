import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { ProductDto } from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { toastSuccess, toastUndo } from '@/api/toast';

/** 行内快速改价（商品列表 2026-10-24 拆分）：双击价格格 → 输新价 → 回车/失焦保存
 *
 * 失败 reject 由 PriceEditCell 保持编辑态（不在这里吞），成功带撤销（首填场景不带，无可撤）。
 * 价格历史查询与详情抽屉同 queryKey 共享缓存——编辑态参考用「上次调价」而非成本/毛利
 * （不做成本体系），故 popover 只展示该字段最近一次调价。
 */
export function useProductPriceEdit() {
  const queryClient = useQueryClient();

  const { mutateAsync: updatePriceAsync } = useMutation({
    mutationFn: (input: {
      id: number;
      field: 'salePrice' | 'purchasePrice';
      from: string | null;
      value: string;
    }) => productApi.productUpdatePrice({ id: input.id, [input.field]: input.value }),
    onSuccess: (updated, input) => {
      const label = input.field === 'salePrice' ? '售价' : '进货价';
      // 首填场景（from 为 null，如进货价未设置）无法"撤销回未设置"，不带撤销按钮
      if (input.from == null) {
        toastSuccess(`已设置${label}「${updated.name}」`);
      } else {
        toastUndo(`已改${label}「${updated.name}」${input.from} → ${updated[input.field]}`, () => {
          productApi
            .productUpdatePrice({ id: input.id, [input.field]: input.from })
            .then((restored) => {
              toastSuccess(`已撤销，${label}恢复为 ${restored[input.field]}`);
              void queryClient.invalidateQueries({ queryKey: ['product'] });
            })
            // 撤销失败的提示由拦截器统一 toast，静默吞掉 reject
            .catch(() => {});
        });
      }
      void queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  async function onUpdatePrice(
    row: ProductDto,
    field: 'salePrice' | 'purchasePrice',
    value: string,
  ): Promise<void> {
    await updatePriceAsync({ id: row.id, field, from: row[field], value });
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
