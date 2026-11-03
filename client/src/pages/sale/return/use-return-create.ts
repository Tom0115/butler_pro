import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { useRoute, useRouter } from 'vue-router';
import dayjs from 'dayjs';
import { ERR } from '@butler/api-contracts';
import { saleReturnApi, salesApi } from '@/api/sales';
import type { RequestError } from '@/api/client';
import { registerTabGuard } from '@/composables/tab-guard';
import { dialog, toastInfo, toastSuccess, toastWarning } from '@/api/toast';
import { clodopAvailable, printReturnViaClodop } from '@/utils/print/print';
import { markReturnPrinted } from '@/utils/print/mark-printed';
import { newSubmitIntent, type SubmitIntent } from '@/api/idempotency';
import { makeReturnLine, returnCellMarks, returnItemsOf, type ReturnLine } from './use-return-lines';

export interface ReturnCreateContext {
  lines: Ref<ReturnLine[]>;
  filled: ComputedRef<ReturnLine[]>;
  resetLines: () => void;
  cellErrors: Ref<Record<string, string>>;
  lineTableRef: Ref<{ focusCell: (row: number, key: string) => void } | null>;
}

/**
 * 退货开单的单据头/原单装载/提交/打印/复位（表现层拆走后页面只留行引擎与列）。
 * 行状态由调用方（useReturnLines + ProTable ref）注入，本模块不重复持有。
 */
export function useReturnCreate(ctx: ReturnCreateContext) {
  const router = useRouter();
  const route = useRoute();
  const queryClient = useQueryClient();
  const { lines, filled, resetLines, cellErrors, lineTableRef } = ctx;

  // ---------------- 单据头：原销售单（远程搜索）+ 客户 ----------------
  const salesOrderId = ref<number | null>(null);
  const customerId = ref<number | null>(null);
  const settlement = ref<'cash' | 'credit'>('cash');
  const remark = ref('');
  const returnDate = ref(dayjs().format('YYYY-MM-DD'));

  const orderOptions = ref<Array<{ label: string; value: number }>>([]);
  const orderSearching = ref(false);
  async function searchOrders(kw: string) {
    orderSearching.value = true;
    try {
      const res = await salesApi.salesList({
        page: 1,
        pageSize: 20,
        keyword: kw || undefined,
        hideCancelled: true,
      });
      orderOptions.value = res.list.map((o) => ({
        label: `${o.orderNo}（${o.customerName ?? '散客'}）`,
        value: o.id,
      }));
    } finally {
      orderSearching.value = false;
    }
  }

  function ensureOrderOption(id: number, label: string) {
    if (!orderOptions.value.some((o) => o.value === id)) {
      orderOptions.value.unshift({ label, value: id });
    }
  }

  let loadedKey = '';
  async function loadOrder(id: number) {
    const d = await salesApi.salesDetail({ id });
    salesOrderId.value = id;
    customerId.value = d.customerId;
    settlement.value = d.settlement ?? 'cash';
    ensureOrderOption(id, `${d.orderNo}（${d.customerName ?? '散客'}）`);
    const items = d.items ?? [];
    if (items.length === 0) {
      lines.value = [makeReturnLine()];
      cellErrors.value = {};
      toastInfo(`原单 ${d.orderNo} 无明细，可手动添加商品`);
      return;
    }
    const hasCustom = items.some((it) => it.productId == null);
    lines.value = items.map((it) =>
      makeReturnLine({
        productId: it.productId ?? undefined,
        name: it.productName,
        code: it.productCode ?? '',
        brand: it.brand ?? '',
        spec: it.spec ?? '',
        unit: it.unitName ?? '',
        qty: it.qty,
        listPrice: it.listPrice ?? it.unitPrice,
        discountRate: it.discountRate,
        unitPrice: it.unitPrice,
        taxRate: it.taxRate,
        remark: it.remark ?? null,
      }),
    );
    cellErrors.value = {};
    toastInfo(
      `已带入原单 ${d.orderNo} 的明细${hasCustom ? '，含非库存商品行（只退钱不动库存）' : ''}，请核对退回数量与折扣率`,
    );
  }

  function onOrderSelect(id: number | null) {
    salesOrderId.value = id;
    if (id == null) return;
    loadedKey = `from:${id}`;
    void loadOrder(id);
  }

  function onOrderClear() {
    salesOrderId.value = null;
  }

  type ReturnSourceMode = 'new' | 'from' | 'copy' | 'edit';
  const sourceMode = computed<ReturnSourceMode>(() => {
    if (route.query.edit != null) return 'edit';
    if (route.query.copyFrom != null) return 'copy';
    if (route.query.from != null) return 'from';
    return 'new';
  });
  const queryId = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const sourceKey = computed(() => {
    switch (sourceMode.value) {
      case 'edit': {
        const id = queryId(route.query.edit);
        return id ? `edit:${id}` : 'blank';
      }
      case 'copy': {
        const id = queryId(route.query.copyFrom);
        return id ? `copy:${id}` : 'blank';
      }
      case 'from': {
        const id = queryId(route.query.from);
        return id ? `from:${id}` : 'blank';
      }
      default:
        return 'blank';
    }
  });
  watch(sourceKey, (k) => {
    if (route.name !== 'SaleReturnCreate') return;
    if (k === loadedKey) return;
    loadedKey = '';
    resetScene();
  });
  watch(
    sourceKey,
    (k) => {
      if (k === 'blank' || k === loadedKey) return;
      loadedKey = k;
      const sep = k.indexOf(':');
      const kind = k.slice(0, sep);
      const id = Number(k.slice(sep + 1));
      if (kind === 'from') void loadOrder(id);
      else if (kind === 'copy') void loadReturnCopy(id);
      else void loadReturnEdit(id);
    },
    { immediate: true },
  );

  // 幂等键（2026-10-21 审计加固）：新建退货单的一次提交意图一个键，成功后作废
  const submitIntent = ref<SubmitIntent | null>(null);
  const editTarget = ref<{ id: number; returnNo: string; version: number } | null>(null);

  function applyReturnDetail(d: Awaited<ReturnType<typeof saleReturnApi.saleReturnDetail>>) {
    customerId.value = d.customerId;
    settlement.value = d.settlement ?? 'cash';
    remark.value = d.remark ?? '';
    if (d.salesOrderId != null) {
      salesOrderId.value = d.salesOrderId;
      ensureOrderOption(d.salesOrderId, `${d.salesOrderNo ?? d.salesOrderId}（${d.customerName ?? '散客'}）`);
    }
    lines.value = (d.items ?? []).map((it) =>
      makeReturnLine({
        productId: it.productId ?? undefined,
        name: it.productName,
        code: it.productCode ?? '',
        brand: it.brand ?? '',
        spec: it.spec ?? '',
        unit: it.unitName ?? '',
        qty: it.qty,
        listPrice: it.unitPrice,
        discountRate: 100,
        unitPrice: it.unitPrice,
        taxRate: it.taxRate,
        remark: it.remark ?? null,
      }),
    );
    cellErrors.value = {};
  }

  async function loadReturnCopy(id: number) {
    const d = await saleReturnApi.saleReturnDetail({ id });
    applyReturnDetail(d);
    returnDate.value = dayjs().format('YYYY-MM-DD');
    toastInfo(`已带入退货单 ${d.returnNo} 的明细，保存后生成新单`);
  }

  async function loadReturnEdit(id: number) {
    const d = await saleReturnApi.saleReturnDetail({ id });
    applyReturnDetail(d);
    returnDate.value = d.returnDate;
    editTarget.value = { id: d.id, returnNo: d.returnNo, version: d.version };
  }

  // ---------------- 保存 / 保存并打印 ----------------
  let printWindow: Window | null = null;

  function openPrintWindow() {
    printWindow = window.open('', '_blank');
  }

  function gotoPrintWindow(url: string) {
    if (printWindow && !printWindow.closed) {
      printWindow.location.href = url;
      printWindow = null;
      return;
    }
    if (!window.open(url, '_blank')) {
      toastWarning('打印页被浏览器拦截，请到退货单列表打印');
    }
  }

  function closePrintWindow() {
    if (printWindow && !printWindow.closed) printWindow.close();
    printWindow = null;
  }

  const submitMut = useMutation({
    mutationFn: (vars: { print: boolean; confirmOverReturn: boolean }) => {
      // 幂等键：新建退货单时首次进入本意图即生成，失败重试沿用同一个
      if (sourceMode.value !== 'edit' && !submitIntent.value) {
        submitIntent.value = newSubmitIntent('sale-return');
      }
      const common = {
        customerId: customerId.value,
        returnDate: returnDate.value,
        remark: remark.value.trim() || null,
        confirmOverReturn: vars.confirmOverReturn,
        items: returnItemsOf(filled.value),
        settlement: customerId.value == null ? 'cash' : settlement.value,
      };
      if (sourceMode.value === 'edit' && editTarget.value != null) {
        return saleReturnApi.saleReturnUpdate({
          id: editTarget.value.id,
          expectedVersion: editTarget.value.version,
          ...common,
        });
      }
      return saleReturnApi.saleReturnCreate(
        {
          salesOrderId: salesOrderId.value,
          ...common,
        },
        // 幂等键（2026-10-21 审计加固）：一次提交意图一个键，重试沿用 → 服务端只建一张单
        { idempotencyKey: submitIntent.value!.key },
      );
    },
    onSuccess: (data, vars) => {
      // 提交成功：作废本次幂等意图（下一次退货必须用新键，否则会回放本次响应）
      submitIntent.value = null;
      void queryClient.invalidateQueries({ queryKey: ['sale'] });
      void queryClient.invalidateQueries({ queryKey: ['product'] });
      if (sourceMode.value === 'edit') {
        toastSuccess(`退货单已更新（${data.returnNo}，库存已冲正重出）`);
        void router.push(`/sale/return-detail/${data.id}`);
        return;
      }
      if (vars.print) {
        resetScene();
        if (clodopAvailable()) {
          closePrintWindow();
          void printReturnViaClodop(data.id).then((r) => {
            if (r === 'printed') {
              toastSuccess(`退货已确认，已发送打印（${data.returnNo}）`);
            } else {
              toastWarning('C-Lodop 打印失败，已打开打印页');
              gotoPrintWindow(`/sale/return/print/${data.id}`);
            }
            markReturnPrinted(data.id);
          });
        } else {
          gotoPrintWindow(`/sale/return/print/${data.id}`);
          markReturnPrinted(data.id);
        }
        return;
      }
      toastSuccess(`退货已确认（${data.returnNo}）`);
      void router.push(`/sale/return-detail/${data.id}`);
    },
    onError: (err) => {
      closePrintWindow();
      if ((err as RequestError).code === ERR.ORDER.RETURN_QTY_EXCEEDED) {
        dialog.warning({
          title: '超出可退余量',
          content: (err as RequestError).message,
          positiveText: '仍要退货',
          negativeText: '取消',
          onPositiveClick: () => submitMut.mutate({ print: false, confirmOverReturn: true }),
        });
        return;
      }
      const r = returnCellMarks(err, lines.value, filled.value);
      if (!r) return;
      cellErrors.value = r.marks;
      if (r.first) lineTableRef.value?.focusCell(r.first.row, r.first.key);
    },
  });

  function submit() {
    if (filled.value.length === 0) {
      toastWarning('请先录入退货商品');
      return;
    }
    submitMut.mutate({ print: false, confirmOverReturn: false });
  }

  function submitAndPrint() {
    if (filled.value.length === 0) {
      toastWarning('请先录入退货商品');
      return;
    }
    if (!clodopAvailable()) openPrintWindow();
    submitMut.mutate({ print: true, confirmOverReturn: false });
  }

  const submitting = computed(() => submitMut.isPending.value);

  function resetScene() {
    resetLines();
    cellErrors.value = {};
    salesOrderId.value = null;
    customerId.value = null;
    remark.value = '';
    editTarget.value = null;
    returnDate.value = dayjs().format('YYYY-MM-DD');
    settlement.value = 'cash';
  }

  function clearAll() {
    resetScene();
    nextTick(() => lineTableRef.value?.focusCell(0, 'name'));
  }

  function hasDraft(): boolean {
    return (
      filled.value.length > 0 ||
      salesOrderId.value != null ||
      customerId.value != null ||
      remark.value.trim() !== ''
    );
  }

  registerTabGuard('SaleReturnCreate', async () => {
    if (!hasDraft()) return true;
    return new Promise<boolean>((resolve) => {
      dialog.warning({
        title: '放弃当前退货现场？',
        content: '当前单据有未保存的内容，切换后将丢失。',
        positiveText: '放弃并切换',
        negativeText: '留在本页',
        onPositiveClick: () => resolve(true),
        onNegativeClick: () => resolve(false),
      });
    });
  });

  onMounted(() => void searchOrders(''));

  return {
    salesOrderId,
    customerId,
    settlement,
    remark,
    returnDate,
    orderOptions,
    orderSearching,
    sourceMode,
    editTarget,
    submitting,
    searchOrders,
    onOrderSelect,
    onOrderClear,
    submit,
    submitAndPrint,
    clearAll,
  };
}

