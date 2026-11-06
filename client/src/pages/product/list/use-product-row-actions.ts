import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { DropdownOption } from 'naive-ui';
import {
  PRODUCT_STATUS,
  PRODUCT_STATUS_NAMES,
  type ProductDto,
} from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { newSubmitIntent, type SubmitIntent } from '@/api/idempotency';
import { dialog, toastSuccess } from '@/api/toast';

export interface ProductRowNav {
  onView: (row: ProductDto) => void;
  onEdit: (row: ProductDto) => void;
  onCopy: (row: ProductDto) => void;
}

/** 商品列表行级动作层（商品列表 2026-10-24 拆分）：操作列 查看/修改 + 更多 复制/启停/删除
 *
 * 单行启停复用批量启停接口（只需一个 id），故与批量层走同一端点、不清空勾选。
 * 导航三件（查看/修改/复制）由页面注入——它们串着路由跳转与详情抽屉，属页面职责。
 */
export function useProductRowActions(nav: ProductRowNav) {
  const queryClient = useQueryClient();

  // 单删的幂等键按商品 id 分 scope（2026-11-04 F6）：删除请求超时/响应丢失后，用户在列表上再点一次
  // 「删除」，仍算同一次提交意图 → 服务端回放首次的 success，而不是回一句「商品不存在」让人怀疑
  // 自己上次到底删没删。换一件商品就是另一个 scope，不会串用（内容不同会被判 content-changed）
  const { mutate: deleteMutate } = useMutation({
    mutationFn: ({ id, version, intent }: { id: number; version: number; intent: SubmitIntent }) =>
      productApi.productDelete({ id, version }, { idempotencyKey: intent.key }),
    onSuccess: (_r, { intent }) => {
      intent.done();
      toastSuccess('删除成功');
      void queryClient.invalidateQueries({ queryKey: ['product'] });
      // 删除会一并清掉 qty=0 的库存档案行：库存/汇总页联表读商品，前缀必须一起失效（坑 135）
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });

  // 操作列"删除"确认（下拉内放不下 Popconfirm，与批量删除同用 dialog）
  function confirmDelete(row: ProductDto) {
    // 意图在点确认前创建：刷新后重试仍拿到同一个键（sessionStorage 里有 30 分钟保鲜期）
    const intent = newSubmitIntent(`product-delete-${row.id}`);
    dialog.warning({
      title: '删除商品',
      content: `删除后不可恢复，确定删除「${row.name}」？`,
      positiveText: '删除',
      negativeText: '取消',
      onPositiveClick: () => deleteMutate({ id: row.id, version: row.version, intent }),
    });
  }

  // 操作列"启停"：复用批量启停接口，单行动作不清空已勾选行
  const { mutate: toggleStatusMutate } = useMutation({
    mutationFn: ({
      row,
      next,
      intent,
    }: {
      row: ProductDto;
      next: ProductDto['status'];
      intent: SubmitIntent;
    }) =>
      productApi.productBatchStatus({ ids: [row.id], status: next }, { idempotencyKey: intent.key }),
    onSuccess: (_r, { row, next, intent }) => {
      intent.done();
      toastSuccess(`已${PRODUCT_STATUS_NAMES[next]}「${row.name}」`);
      void queryClient.invalidateQueries({ queryKey: ['product'] });
      // 库存页的商品状态列是联表取值：启停后不失效就会一直显示旧状态（坑 135）
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (_e, { intent }) => intent.done(),
  });
  function toggleStatus(row: ProductDto) {
    const next =
      row.status === PRODUCT_STATUS.ENABLED ? PRODUCT_STATUS.DISABLED : PRODUCT_STATUS.ENABLED;
    toggleStatusMutate({
      row,
      next,
      intent: newSubmitIntent(`product-toggle-${row.id}-${next}`),
    });
  }

  // 操作列"更多"下拉（复制/启停/删除）——原 AG Grid cellRenderer 的 h() 内联迁为模板 slot
  function moreOptionsOf(row: ProductDto): DropdownOption[] {
    return [
      { label: '复制', key: 'copy' },
      { label: row.status === PRODUCT_STATUS.ENABLED ? '停用' : '启用', key: 'toggle-status' },
      { label: '删除', key: 'delete' },
    ];
  }

  function onMoreSelect(row: ProductDto, key: string | number) {
    if (key === 'copy') nav.onCopy(row);
    else if (key === 'toggle-status') toggleStatus(row);
    else if (key === 'delete') confirmDelete(row);
  }

  function rowActionsOf(row: ProductDto) {
    return [
      { key: 'view', label: '查看', onClick: () => nav.onView(row) },
      { key: 'edit', label: '修改', onClick: () => nav.onEdit(row) },
    ];
  }

  return { confirmDelete, toggleStatus, moreOptionsOf, onMoreSelect, rowActionsOf };
}
