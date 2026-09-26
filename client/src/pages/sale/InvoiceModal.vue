<script setup lang="ts">
import { NButton, NDatePicker, NInput, NModal, NRadioButton, NRadioGroup } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { SALES_INVOICE_TYPE_NAMES, type SalesInvoiceType } from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import { toastSuccess, toastWarning } from '@/api/toast';
import { copyText } from '@/utils/clipboard';

defineOptions({ name: 'SaleInvoiceModal' });

/**
 * 开票补录弹窗（D11，2026-09-26）：要票时标记票种（待开票 = 清单已发会计）、
 * 发票开出后从 PDF 回填号码+日期。真实流程：复制开票清单 → 微信发会计 →
 * 会计开票、PDF 发群 → 回填发票号/日期。"保存并复制清单"一步完成标记+交接。
 * 联动校验与服务端契约同口径：不开票 → 号码/日期须空；普票/专票 → 二者同填同空。
 */
const props = defineProps<{ open: boolean; orderId: number | null }>();
const emit = defineEmits<{ close: [] }>();

const queryClient = useQueryClient();

const invoiceType = ref<SalesInvoiceType>('general');
const invoiceNo = ref<string>('');
const invoiceDate = ref<string | null>(null);
let expectedUpdatedAt = '';

const { data: detail } = useQuery({
  queryKey: ['sale', 'detail', computed(() => props.orderId)],
  queryFn: () => salesApi.salesDetail({ id: props.orderId! }),
  enabled: computed(() => props.open && props.orderId != null),
});

// 打开即带入单据当前开票记录（未标记过的单子预选普票——打开弹窗即有开票意图）
watch(
  [() => props.open, () => props.orderId, detail],
  ([open]) => {
    if (!open || detail.value == null) return;
    invoiceType.value = detail.value.invoiceType !== 'none' ? detail.value.invoiceType : 'general';
    invoiceNo.value = detail.value.invoiceNo ?? '';
    invoiceDate.value = detail.value.invoiceDate;
    expectedUpdatedAt = detail.value.updatedAt;
  },
  { immediate: true },
);

// 切回"不开票"清空号码/日期（联动校验前端预钳，服务端 refine 兜底）
watch(invoiceType, (t) => {
  if (t === 'none') {
    invoiceNo.value = '';
    invoiceDate.value = null;
  }
});

/** 联动校验（与契约 SalesInvoiceUpdateSchema refine 同口径） */
function validate(): true | string {
  if (invoiceType.value === 'none') {
    if (invoiceNo.value !== '' || invoiceDate.value != null) return '选"不开票"时发票号/日期须为空';
    return true;
  }
  const noFilled = invoiceNo.value.trim() !== '';
  const dateFilled = invoiceDate.value != null;
  if (noFilled !== dateFilled) return '发票号与开票日期要么全空（待开票）要么齐全';
  if (noFilled && !/^\d{8,20}$/.test(invoiceNo.value.trim())) return '发票号码须为 8–20 位数字';
  return true;
}

const payload = () => ({
  id: props.orderId!,
  invoiceType: invoiceType.value,
  invoiceNo: invoiceNo.value.trim() === '' ? null : invoiceNo.value.trim(),
  invoiceDate: invoiceDate.value,
  expectedUpdatedAt,
});

const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: (_args: { thenCopy: boolean }) => {
    const v = validate();
    if (v !== true) return Promise.reject(new Error(v));
    return salesApi.salesInvoiceUpdate(payload());
  },
  onSuccess: async (d, { thenCopy }) => {
    expectedUpdatedAt = d.updatedAt;
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    if (!thenCopy) {
      toastSuccess(d.invoiceStatus === 'invoiced' ? '开票信息已保存' : '已标记待开票');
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
    <div class="w-[420px] rounded-[8px] bg-white p-[20px]">
      <h5 class="mb-[16px] text-[15px] font-semibold">
        开票补录{{ detail ? ` · ${detail.orderNo}` : '' }}
      </h5>
      <div class="flex flex-col gap-[14px]">
        <div>
          <div class="mb-[6px] text-[13px] text-black/60">
            发票类型
          </div>
          <n-radio-group v-model:value="invoiceType">
            <n-radio-button
              v-for="(label, value) in SALES_INVOICE_TYPE_NAMES"
              :key="value"
              :value="value"
              :label="label"
            />
          </n-radio-group>
        </div>
        <div v-if="invoiceType !== 'none'">
          <div class="mb-[6px] text-[13px] text-black/60">
            发票号码（开出后从 PDF 回填；留空 = 待开票）
          </div>
          <n-input
            v-model:value="invoiceNo"
            placeholder="全电 20 位 / 旧票 8 位数字"
            :maxlength="20"
          />
        </div>
        <div v-if="invoiceType !== 'none'">
          <div class="mb-[6px] text-[13px] text-black/60">
            开票日期（与发票号同填同空）
          </div>
          <n-date-picker
            :formatted-value="invoiceDate"
            type="date"
            value-format="yyyy-MM-dd"
            formatted-value-format="yyyy-MM-dd"
            clearable
            class="w-full"
            @update:formatted-value="(v: string | null) => (invoiceDate = v)"
          />
        </div>
        <div class="text-[12px] leading-[1.6] text-black/45">
          流程：复制开票清单发会计 → 会计开票、PDF 发群 → 回填发票号与日期。未出票前只选类型保存即为"待开票"。
        </div>
        <div class="flex justify-end gap-[8px]">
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
