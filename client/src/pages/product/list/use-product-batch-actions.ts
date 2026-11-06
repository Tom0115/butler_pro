import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { DropdownDividerOption, DropdownOption } from 'naive-ui';
import {
  PRODUCT_BATCH_IDS_MAX,
  PRODUCT_STATUS,
  PRODUCT_STATUS_NAMES,
  type ProductBatchCategoryDto,
  type ProductBatchStatusDto,
} from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { newSubmitIntent, type SubmitIntent } from '@/api/idempotency';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';

/** 批量操作菜单项的 key（改价是单品行内操作，不在批量菜单） */
type BatchActionKey = 'move-to-category' | 'enable' | 'disable' | 'delete';

/** 商品列表批量操作层（商品列表 2026-10-24 拆分）：移至分类 / 启用停用 / 删除
 *
 * selectedKeys 归页面（v-model:selected-keys 绑定在 ProTable 上），本层只读不持所有权——
 * 三个批量动作成功后统一清空多选（afterBatch），这是页面对勾选态的唯一写入口径。
 */
export function useProductBatchActions(selectedKeys: Ref<number[]>) {
  const queryClient = useQueryClient();

  const selectedCount = computed(() => selectedKeys.value.length);
  const selectedIds = (): number[] => selectedKeys.value;
  // 跨页勾选很容易越过契约上限（ids.max）：在入口就禁用并说清楚，别等整批 400
  const overLimit = computed(() => selectedCount.value > PRODUCT_BATCH_IDS_MAX);

  // 三个批量动作成功后的统一收尾：清多选 + 刷新商品域查询
  function afterBatch() {
    selectedKeys.value = [];
    void queryClient.invalidateQueries({ queryKey: ['product'] });
    // 批量删除会清掉 qty=0 的库存档案行、批量停用会改库存页联表读到的状态列（坑 135）
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
  }

  const batchActions = computed<Array<DropdownOption | DropdownDividerOption>>(() => {
    const blocked = !selectedCount.value || overLimit.value;
    const hint = overLimit.value
      ? `已选 ${selectedCount.value} 个，单次最多 ${PRODUCT_BATCH_IDS_MAX} 个，请分批操作`
      : null;
    return [
      ...(hint ? [{ label: hint, key: 'over-limit-hint', disabled: true } as DropdownOption] : []),
      { label: '移至分类', key: 'move-to-category', disabled: blocked },
      {
        label: '启用 / 停用',
        key: 'status',
        disabled: blocked,
        children: [
          { label: PRODUCT_STATUS_NAMES.enabled, key: 'enable', disabled: blocked },
          { label: PRODUCT_STATUS_NAMES.disabled, key: 'disable', disabled: blocked },
        ],
      },
      { type: 'divider', key: 'divider' },
      { label: '删除', key: 'delete', disabled: blocked },
    ];
  });

  // ---- 移至分类：弹窗选目标分类 / 移至未分类 ----
  const batchOpen = ref(false);
  const batchIds = ref<number[]>([]);
  const batchTarget = ref<number[] | null>(null);
  const batchToUncategorized = ref(false);

  /** 批量结果的 skipped 拆成「已在目标态」与「不存在（并发被删）」两类（服务端逐行交代） */
  function summarizeBatch(r: { updated: number; skipped: { reason: 'already' | 'missing' }[] }) {
    const missing = r.skipped.filter((s) => s.reason === 'missing').length;
    const already = r.skipped.length - missing;
    return { updated: r.updated, missing, already };
  }

  function openBatchCategory(ids: number[]) {
    batchIds.value = ids;
    batchTarget.value = null;
    batchToUncategorized.value = false;
    batchOpen.value = true;
  }

  const { mutate: batchCategoryMutate, isPending: batching } = useMutation({
    mutationFn: ({ input, intent }: { input: ProductBatchCategoryDto; intent: SubmitIntent }) =>
      productApi.productBatchCategory(input, { idempotencyKey: intent.key }),
    onSuccess: (r, { input, intent }) => {
      intent.done();
      const { updated, missing, already } = summarizeBatch(r);
      const target = input.categoryId == null ? '未分类' : '目标分类';
      if (updated) toastSuccess(`已将 ${updated} 个商品移至${target}`);
      if (already) toastSuccess(`另外 ${already} 个商品本来就在${target}`);
      if (missing) toastWarning(`${missing} 个商品已不存在（可能刚被他人删除），未处理`);
      batchOpen.value = false;
      afterBatch();
    },
    onError: (_e, { intent }) => intent.done(),
  });

  function confirmBatchCategory(): boolean {
    const targetId = batchToUncategorized.value
      ? null
      : batchTarget.value?.length
        ? batchTarget.value[batchTarget.value.length - 1]
        : undefined;
    if (targetId === undefined) {
      toastWarning('请选择目标分类，或勾选"移至未分类"');
      return false; // 弹窗保持
    }
    const ids = batchIds.value;
    const scope = `product-batch-category:${[...ids].sort((a, b) => a - b).join(',')}:${String(targetId)}`;
    batchCategoryMutate({ input: { ids, categoryId: targetId }, intent: newSubmitIntent(scope) });
    return true;
  }

  // ---- 启用 / 停用：可逆操作，不弹确认 ----
  const { mutate: batchStatusMutate } = useMutation({
    mutationFn: ({ input, intent }: { input: ProductBatchStatusDto; intent: SubmitIntent }) =>
      productApi.productBatchStatus(input, { idempotencyKey: intent.key }),
    onSuccess: (r, { input, intent }) => {
      intent.done();
      const label = PRODUCT_STATUS_NAMES[input.status];
      const { updated, missing, already } = summarizeBatch(r);
      if (updated) toastSuccess(`已${label} ${updated} 个商品`);
      if (already) toastSuccess(`另外 ${already} 个商品本就是${label}状态，无需变更`);
      if (missing) toastWarning(`${missing} 个商品已不存在（可能刚被他人删除），未处理`);
      afterBatch();
    },
    onError: (_e, { intent }) => intent.done(),
  });

  // ---- 删除：确认后提交；有流水/库存的商品由服务端按 D2 跳过并回报 ----
  // 幂等键按「同一批 id」分 scope（2026-11-04 F6）：批量删除一次可能删几十行且不可逆，
  // 超时重试必须回放首次结果；换了一批商品就是新的提交意图（内容不同，不能复用旧键）
  const { mutate: batchDeleteMutate } = useMutation({
    mutationFn: ({ ids, intent }: { ids: number[]; intent: SubmitIntent }) =>
      productApi.productBatchDelete({ ids }, { idempotencyKey: intent.key }),
    onSuccess: (r, { intent }) => {
      intent.done();
      if (r.deleted) toastSuccess(`已删除 ${r.deleted} 个商品`);
      if (r.skipped.length) {
        const names = r.skipped
          .slice(0, 3)
          .map((s) => s.name)
          .join('、');
        const more = r.skipped.length > 3 ? ` 等 ${r.skipped.length} 个商品` : '';
        // 跳过原因以服务端为准（F3 起会出现「不存在或已被删除」这类与流水/库存无关的原因），
        // 前端别再写死一种文案把并发双删说成「有流水」
        const reasons = [...new Set(r.skipped.map((s) => s.reason))].join('；');
        toastWarning(`${names}${more}未删除：${reasons}`);
      }
      afterBatch();
    },
  });

  function confirmBatchDelete(ids: number[]) {
    // scope 里带排序后的 id 集合：同一批重试复用同一个键，勾选变了自然换键
    const scope = `product-batch-delete:${[...ids].sort((a, b) => a - b).join(',')}`;
    const intent = newSubmitIntent(scope);
    dialog.warning({
      title: '批量删除商品',
      content: `确定删除已选的 ${ids.length} 个商品？有出入库流水或库存的商品会被跳过。`,
      positiveText: '删除',
      negativeText: '取消',
      onPositiveClick: () => batchDeleteMutate({ ids, intent }),
    });
  }

  function onBatchAction(key: string | number) {
    const ids = selectedIds();
    if (!ids.length) return;
    // 菜单项已按上限禁用，这里再兜一层（键盘/程序化触发也不该发一个注定 400 的请求）
    if (ids.length > PRODUCT_BATCH_IDS_MAX) {
      toastWarning(`已选 ${ids.length} 个，单次最多 ${PRODUCT_BATCH_IDS_MAX} 个，请分批操作`);
      return;
    }
    switch (key as BatchActionKey) {
      case 'move-to-category':
        openBatchCategory(ids);
        break;
      case 'enable':
        batchStatusMutate({
          input: { ids, status: PRODUCT_STATUS.ENABLED },
          intent: newSubmitIntent(`product-batch-status:enabled:${[...ids].sort((a, b) => a - b).join(',')}`),
        });
        break;
      case 'disable':
        batchStatusMutate({
          input: { ids, status: PRODUCT_STATUS.DISABLED },
          intent: newSubmitIntent(`product-batch-status:disabled:${[...ids].sort((a, b) => a - b).join(',')}`),
        });
        break;
      case 'delete':
        confirmBatchDelete(ids);
        break;
    }
  }

  return {
    selectedCount,
    batchActions,
    batchOpen,
    batchIds,
    batchTarget,
    batchToUncategorized,
    batching,
    confirmBatchCategory,
    onBatchAction,
  };
}
