import { h } from 'vue';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { DropdownOption } from 'naive-ui';
import type { SalesOrderDto } from '@butler/api-contracts';
import { ERR, SALES_INVOICE_STATUSES, SALES_ORDER_STATUS } from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import type { ProRow } from '@/components/ui/pro-table';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { toastSuccess, toastWarning } from '@/api/toast';
import { clodopAvailable, printDeliveryViaClodop } from '@/utils/print/print';

/**
 * 销售单列表的行内动作（自 sale/List.vue 抽出，2026-10-24）：作废、跳详情、打印送货单、
 * 开票标记，以及「内联高频 + 更多下拉低频」的列组合成。
 *
 * 分层（2026-10-10 对齐商品列表，推翻同日四键平铺）：查看/修改/打印内联（顺序固定），
 * 开票标记与作废收进「更多」按行生成；作废行 = 查看/复制开单 平铺（真实动作不藏菜单）。
 */
export function useSaleListActions() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const { mutate: cancelMutate } = useMutation({
    mutationFn: (args: { id: string; cancelReason: string | null }) => salesApi.salesCancel(args),
    onSuccess: () => {
      toastSuccess('已作废（库存已回滚）');
      void queryClient.invalidateQueries({ queryKey: ['sale'] });
      void queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  // 作废（2026-10-10 定稿：理由恢复为可填可不填——填了随操作日志留痕，详情单头展示）
  function onCancel(id: string) {
    confirmWithReason({
      title: '作废销售单',
      content: '作废后整单回滚库存，不可恢复。',
      placeholder: '作废理由（可不填）',
      okText: '确认作废',
      required: false,
      onConfirm: (reason) =>
        new Promise<void>((resolve, reject) => {
          cancelMutate(
            { id, cancelReason: reason || null },
            { onSuccess: () => resolve(), onError: reject },
          );
        }),
    });
  }

  // 详情改整页（2026-09-28，原抽屉退役）：单号链接/详情按钮跳 /sale/detail/:id
  function openDetail(id: string) {
    router.push(`/sale/detail/${id}`);
  }

  // 打印送货单：C-Lodop 在场静默送打（失败提示并降级），不在直接开打印页（降级渲染器）。
  async function onPrint(id: string) {
    if (clodopAvailable()) {
      const r = await printDeliveryViaClodop(id);
      if (r === 'printed') {
        toastSuccess('已发送打印');
        return;
      }
      toastWarning('C-Lodop 打印失败，已打开打印页');
    }
    window.open(`/sale/print/${id}`, '_blank');
  }

  // 开票标记（2026-10-08 标记终版）：菜单点即生效，成功后失效销售域查询刷新列 tag 与详情
  const { mutate: invoiceMutate } = useMutation({
    mutationFn: (args: { id: string; invoiced: boolean; expectedVersion: number }) =>
      salesApi.salesInvoiceUpdate(args, {
        presentFailure: (err) => {
          if (err.code !== ERR.ORDER.VERSION_CONFLICT) return false;
          toastWarning('单据刚被他人修改，列表已刷新，请再操作一次');
          void queryClient.invalidateQueries({ queryKey: ['sale'] });
          return true;
        },
      }),
    onSuccess: (d) => {
      toastSuccess(d.invoiceStatus === SALES_INVOICE_STATUSES.INVOICED ? '已标记开票' : '已取消开票标记');
      void queryClient.invalidateQueries({ queryKey: ['sale'] });
    },
  });

  // 「更多」下拉：已出库行 = 标记开票/取消开票标记 + 作废（仅管理员，红字——坑 56：
  // NDDropdown 选项体不吃外部 class，函数式 label 自绘节点）；作废行无菜单项
  function moreOptionsOf(row: ProRow): DropdownOption[] {
    const r = row as SalesOrderDto;
    if (r.status !== SALES_ORDER_STATUS.COMPLETED) return [];
    const options: DropdownOption[] = [
      {
        label: r.invoiceStatus === SALES_INVOICE_STATUSES.INVOICED ? '取消开票标记' : '标记开票',
        key: 'invoice',
      },
      { label: () => h('span', { class: 'text-error' }, '作废'), key: 'void' },
    ];
    return options;
  }

  function onMoreSelect(row: ProRow, key: string | number) {
    if (key === 'invoice') onInvoiceToggle(row);
    else if (key === 'void') onCancel(String(row.id));
  }

  function rowActionsOf(row: ProRow) {
    const r = row as SalesOrderDto;
    return [
      { key: 'view', label: '查看', onClick: () => openDetail(r.id) },
      {
        key: 'edit',
        label: '修改',
        show: r.canEdit,
        onClick: () => router.push(`/sale/pos?edit=${r.id}`),
      },
      { key: 'print', label: '打印', show: r.status === SALES_ORDER_STATUS.COMPLETED, onClick: () => onPrint(r.id) },
      {
        key: 'copy',
        label: '复制开单',
        show: r.status === SALES_ORDER_STATUS.CANCELLED,
        title: '按此单明细重开一张新单',
        onClick: () => router.push(`/sale/pos?copyFrom=${r.id}`),
      },
    ];
  }

  function onInvoiceToggle(row: ProRow) {
    const r = row as SalesOrderDto;
    invoiceMutate({
      id: r.id,
      invoiced: r.invoiceStatus !== SALES_INVOICE_STATUSES.INVOICED,
      expectedVersion: r.version,
    });
  }

  return { onCancel, openDetail, onPrint, moreOptionsOf, onMoreSelect, rowActionsOf };
}
