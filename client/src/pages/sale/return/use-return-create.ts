import { ERR, SETTLEMENT, type Settlement } from '@butler/api-contracts';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { useRoute, useRouter } from 'vue-router';
import dayjs from 'dayjs';
import { saleReturnApi, salesApi } from '@/api/sales';
import { registerTabGuard } from '@/composables/tab-guard';
import { dialog, toastError, toastInfo, toastSuccess, toastWarning } from '@/api/toast';
import type { RequestError } from '@/api/client';
import { clodopAvailable, printReturnViaClodop } from '@/utils/print/print';
import { formatDuplicateProductError } from '../line/use-sale-lines';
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
  const salesOrderId = ref<string | null>(null);
  const customerId = ref<string | null>(null);
  const settlement = ref<Settlement>(SETTLEMENT.CASH);
  const remark = ref('');
  const returnDate = ref(dayjs().format('YYYY-MM-DD'));

  const orderOptions = ref<Array<{ label: string; value: string }>>([]);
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

  function ensureOrderOption(id: string, label: string) {
    if (!orderOptions.value.some((o) => o.value === id)) {
      orderOptions.value.unshift({ label, value: id });
    }
  }

  let loadedKey = '';
  async function loadOrder(id: string) {
    const d = await salesApi.salesDetail({ id });
    salesOrderId.value = id;
    customerId.value = d.customerId;
    settlement.value = d.settlement ?? SETTLEMENT.CASH;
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
        listPrice: it.preDiscountUnitPrice,
        discountRate: it.discountRate,
        unitPrice: it.finalUnitPrice,
        taxRate: it.taxRate,
        remark: it.remark ?? null,
      }),
    );
    cellErrors.value = {};
    toastInfo(
      `已带入原单 ${d.orderNo} 的明细${hasCustom ? '，含非库存商品行（只退钱不动库存）' : ''}，请核对退回数量与折扣率`,
    );
  }

  function onOrderSelect(id: string | null) {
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
  const queryId = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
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
      const id = k.slice(sep + 1);
      if (kind === 'from') void loadOrder(id);
      else if (kind === 'copy') void loadReturnCopy(id);
      else void loadReturnEdit(id);
    },
    { immediate: true },
  );

  const editTarget = ref<{ id: string; returnNo: string; version: number } | null>(null);

  function applyReturnDetail(d: Awaited<ReturnType<typeof saleReturnApi.saleReturnDetail>>) {
    customerId.value = d.customerId;
    settlement.value = d.settlement ?? SETTLEMENT.CASH;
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
        listPrice: it.preDiscountUnitPrice,
        discountRate: it.discountRate,
        unitPrice: it.finalUnitPrice,
        taxRate: it.taxRate,
        remark: it.remark ?? null,
      }),
    );
    cellErrors.value = {};
  }

  async function loadReturnCopy(id: string) {
    const d = await saleReturnApi.saleReturnDetail({ id });
    applyReturnDetail(d);
    returnDate.value = dayjs().format('YYYY-MM-DD');
    toastInfo(`已带入退货单 ${d.returnNo} 的明细，保存后生成新单`);
  }

  async function loadReturnEdit(id: string) {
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

  function presentSubmitFailure(err: RequestError): boolean {
    const dupMsg = formatDuplicateProductError(err, lines.value, filled.value);
    if (dupMsg) {
      toastError(dupMsg);
      return true;
    }
    if (err.code !== ERR.ORDER.VERSION_CONFLICT) return false;
    const target = editTarget.value;
    if (target == null) return false;
    dialog.warning({
      title: '这张退货单刚被其他人改过',
      content:
        '为避免覆盖他人的改动，本次修改没有保存。你可以保留当前填写的内容、用最新版本号重新保存；也可以放弃本次修改、重新加载最新退货单。',
      positiveText: '保留我的修改',
      negativeText: '重新加载最新数据',
      onPositiveClick: async () => {
        try {
          const latest = await saleReturnApi.saleReturnDetail({ id: target.id });
          editTarget.value = { ...target, version: latest.version };
          toastWarning('已取到最新版本号，请再点一次保存');
        } catch {
          toastWarning('没能取到最新版本，本次修改仍未保存，请刷新页面后重试');
        }
      },
      onNegativeClick: () => {
        void loadReturnEdit(target.id);
      },
    });
    return true;
  }

  const submitMut = useMutation({
    mutationFn: (_vars: { print: boolean }) => {
      const common = {
        customerId: customerId.value,
        returnDate: returnDate.value,
        remark: remark.value.trim() || null,
        items: returnItemsOf(filled.value),
        settlement: customerId.value == null ? SETTLEMENT.CASH : settlement.value,
      };
      if (sourceMode.value === 'edit' && editTarget.value != null) {
        return saleReturnApi.saleReturnUpdate(
          {
            id: editTarget.value.id,
            expectedVersion: editTarget.value.version,
            ...common,
          },
          { presentFailure: presentSubmitFailure },
        );
      }
      return saleReturnApi.saleReturnCreate(
        {
          salesOrderId: salesOrderId.value,
          ...common,
        },
        { presentFailure: presentSubmitFailure },
      );
    },
    onSuccess: (data, vars) => {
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
          });
        } else {
          gotoPrintWindow(`/sale/return/print/${data.id}`);
        }
        return;
      }
      toastSuccess(`退货已确认（${data.returnNo}）`);
      void router.push(`/sale/return-detail/${data.id}`);
    },
    onError: (err) => {
      closePrintWindow();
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
    submitMut.mutate({ print: false });
  }

  function submitAndPrint() {
    if (filled.value.length === 0) {
      toastWarning('请先录入退货商品');
      return;
    }
    if (!clodopAvailable()) openPrintWindow();
    submitMut.mutate({ print: true });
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
    settlement.value = SETTLEMENT.CASH;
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

