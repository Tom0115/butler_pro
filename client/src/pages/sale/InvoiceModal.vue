<script setup lang="ts">
import { NButton, NInput, NModal } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { salesApi } from '@/api/sales';
import { toastSuccess, toastWarning } from '@/api/toast';
import { copyText } from '@/utils/clipboard';

defineOptions({ name: 'SaleInvoiceModal' });

/**
 * 开票补录弹窗（D11，2026-10-08 最简化定稿）：唯一可编辑事实 = 发票号——
 * 填了即已开票、清空即未开；"待开票"无需标记（有税无号自动派生，跟进队列在
 * 列表筛选）。真实流程：复制开票清单 → 微信发会计 → 会计开票、PDF 发群 →
 * 回填发票号。"保存并复制清单"一步完成交接。
 */
const props = defineProps<{ open: boolean; orderId: number | null }>();
const emit = defineEmits<{ close: [] }>();

const queryClient = useQueryClient();

const invoiceNo = ref<string>('');
let expectedUpdatedAt = '';

const { data: detail } = useQuery({
  queryKey: ['sale', 'detail', computed(() => props.orderId)],
  queryFn: () => salesApi.salesDetail({ id: props.orderId! }),
  enabled: computed(() => props.open && props.orderId != null),
});

// 打开即带入单据当前发票号
watch(
  [() => props.open, () => props.orderId, detail],
  ([open]) => {
    if (!open || detail.value == null) return;
    invoiceNo.value = detail.value.invoiceNo ?? '';
    expectedUpdatedAt = detail.value.updatedAt;
  },
  { immediate: true },
);

/** 校验（与契约 SalesInvoiceUpdateSchema 同口径）：空 = 清除，非空须 8–20 位数字 */
function validate(): true | string {
  const v = invoiceNo.value.trim();
  if (v !== '' && !/^\d{8,20}$/.test(v)) return '发票号码须为 8–20 位数字';
  return true;
}

const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: (_args: { thenCopy: boolean }) => {
    const v = validate();
    if (v !== true) return Promise.reject(new Error(v));
    return salesApi.salesInvoiceUpdate({
      id: props.orderId!,
      invoiceNo: invoiceNo.value.trim() === '' ? null : invoiceNo.value.trim(),
      expectedUpdatedAt,
    });
  },
  onSuccess: async (d, { thenCopy }) => {
    expectedUpdatedAt = d.updatedAt;
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    if (!thenCopy) {
      toastSuccess('开票信息已保存');
      emit('close');
      return;
    }
    const sheet = await salesApi.salesInvoiceSheet({ id: props.orderId! });
    const ok = await copyText(sheet.text);
    if (ok) toastSuccess('开票清单已复制，粘贴发给会计即可');
    else toastWarning('复制失败，请手动复制：清单文本见详情页');
    emit('close');
  },
});

function onSave() {
  saveAsync({ thenCopy: false }).catch((e: Error) => toastWarning(e.message));
}
async function onSaveAndCopy() {
  try {
    await saveAsync({ thenCopy: true });
  } catch (e) {
    toastWarning((e as Error).message);
  }
}
</script>

<template>
  <n-modal
    :show="props.open"
    :auto-focus="false"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <div class="w-[420px] rounded-lg bg-surface p-5">
      <h5 class="mb-4 text-lg font-semibold">
        开票补录{{ detail ? ` · ${detail.orderNo}` : '' }}
      </h5>
      <div class="flex flex-col gap-[14px]">
        <div>
          <div class="mb-1.5 text-sm text-muted">
            发票号码（开出后从 PDF 回填；清空 = 未开票）
          </div>
          <n-input
            v-model:value="invoiceNo"
            placeholder="全电 20 位 / 旧票 8 位数字"
            :maxlength="20"
          />
        </div>
        <div class="text-xs leading-[1.6] text-weak">
          流程：复制开票清单发会计 → 会计开票、PDF 发群 → 回填发票号。填了税还没回号的单
          在列表筛"待开票"跟进。
        </div>
        <div class="flex justify-end gap-2">
          <n-button
            quaternary
            @click="emit('close')"
          >
            取消
          </n-button>
          <n-button
            :loading="saving"
            @click="onSave"
          >
            保存
          </n-button>
          <n-button
            type="primary"
            :loading="saving"
            @click="onSaveAndCopy"
          >
            保存并复制清单
          </n-button>
        </div>
      </div>
    </div>
  </n-modal>
</template>
