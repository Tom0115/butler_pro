<script setup lang="ts">
defineOptions({ name: 'PaymentCreate' });
import {
  NButton,
  NDatePicker,
  NInput,
  NSelect,
  NTag,
} from 'naive-ui';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import { fundApi } from '@/api/fund';
import { newSubmitIntent, type SubmitIntent } from '@/api/idempotency';
import type { PaymentDto } from '@butler/api-contracts';
import { toastSuccess, toastWarning } from '@/api/toast';
import { money } from '@/utils/format';
import { subText, moneyText } from '@/utils/money';
import { useAuthStore } from '@/store/auth';
import dayjs from 'dayjs';

/**
 * 收款开单（2026-10-15 收款单页面化）：new / ?edit=<id> / ?customerId= 预选 三态共享
 * 一签（tabKey 归一，装载键变化整场复位重灌——POS ?copyFrom 惯例）。收款 = 客户级资金
 * 流水（正收负退，0 拒绝），与销售单解耦不做单据核销；欠款参考区 = 客户往来账只读展示
 * （余额四格 + 赊账单 FIFO 推定 + 一键收清填余额）；未作废随时可编辑（铁律 10），
 * 乐观锁 B3；经手人 = 当前登录人自动记录。
 */

const router = useRouter();
const route = useRoute();
const queryClient = useQueryClient();
const auth = useAuthStore();

const customerId = ref<number | null>(null);
const paymentDate = ref(dayjs().format('YYYY-MM-DD'));
const amount = ref<string>('');
const writeOffAmount = ref<string>('');
const method = ref<string | null>(null);
const remark = ref<string | null>(null);

/** 收款方式预设（仍存文本快照不建档；filterable+tag 保留自由输入） */
const METHOD_PRESETS = ['现金', '微信', '支付宝', '银行转账', '其他'];
const methodOptions = METHOD_PRESETS.map((m) => ({ label: m, value: m }));

// ---------------- 装载键（POS 惯例）：路由参数变化 = 原位换单，整场复位再装配 ----------------

const editId = computed(() => (route.query.edit ? Number(route.query.edit) : null));
const sourceKey = computed(() =>
  route.query.edit ? `edit:${route.query.edit}` : route.query.customerId ? `customer:${route.query.customerId}` : 'new',
);
const expectedVersion = ref<number | null>(null);
const orderNo = ref<string | null>(null);

function resetFields() {
  customerId.value = null;
  amount.value = '';
  writeOffAmount.value = '';
  method.value = null;
  remark.value = null;
  paymentDate.value = dayjs().format('YYYY-MM-DD');
  orderNo.value = null;
  expectedVersion.value = null;
}
watch(sourceKey, (k) => {
  resetFields();
  if (k.startsWith('customer:')) customerId.value = Number(route.query.customerId);
}, { immediate: true });

const { data: editDetail } = useQuery({
  queryKey: ['fund', 'payment-form', editId],
  queryFn: () => fundApi.paymentDetail({ id: editId.value! }),
  enabled: computed(() => editId.value != null),
});
watch(editDetail, (d) => {
  if (!d || editId.value == null) return;
  if (!d.canEdit) {
    toastWarning('该收款单已作废，不可编辑');
    void router.push('/fund/payment/list');
    return;
  }
  orderNo.value = d.paymentNo;
  customerId.value = d.customerId;
  amount.value = d.amount;
  writeOffAmount.value = Number(d.writeOffAmount) > 0 ? d.writeOffAmount : '';
  paymentDate.value = d.paymentDate;
  method.value = d.method;
  remark.value = d.remark;
  expectedVersion.value = d.version;
}, { immediate: true });

// ---------------- 往来参考区（客户往来账只读推定，不做单据核销） ----------------

const { data: ledger, isFetching: ledgerFetching } = useQuery({
  queryKey: computed(() => ['fund', 'ledger', customerId]),
  queryFn: () => fundApi.customerLedger({ customerId: customerId.value! }),
  enabled: computed(() => customerId.value != null),
});

const balanceNum = computed(() => Number(ledger.value?.balance ?? 0));
function onCollectAll() {
  if (balanceNum.value > 0 && ledger.value) amount.value = ledger.value.balance;
}

function statusTag(status: string): { type: 'success' | 'warning' | 'default'; text: string } {
  if (status === 'settled') return { type: 'success', text: '已结清' };
  if (status === 'partial') return { type: 'warning', text: '部分收款' };
  return { type: 'default', text: '未收' };
}
// 未收金额 = 应收 − 已收（2026-10-22 加固）：走 subText（Decimal 相减），
// 不用 `Number(a) - Number(b)`——浮点减法在 0.1/0.3 这类值上会给出 0.19999999999999998，
// toFixed(2) 虽能救回显示，但同一值若再参与比较/提交就会带尾差。
function unreceivedOf(o: { totalAmount: string; covered: string }): string {
  return subText(o.totalAmount, o.covered);
}

// ---------------- 校验 / 保存 ----------------

function validate(): {
  customerId: number;
  amount: string;
  writeOffAmount: string;
  paymentDate: string;
  method: string | null;
  remark: string | null;
} | null {
  if (customerId.value == null) {
    toastWarning('请先选择客户');
    return null;
  }
  // 归一到 canonical 两位（2026-10-22 加固）：走 moneyText（Decimal half-up），
  // 不用 Number(v).toFixed(2)——1.005 在浮点里是 1.00499999…，toFixed 会给出 "1.00"（应为 1.01）。
  const amt = amount.value.trim() === '' ? '0.00' : moneyText(amount.value);
  const off = writeOffAmount.value.trim() === '' ? '0.00' : moneyText(writeOffAmount.value);
  if (Number(amt) < 0 && Number(off) > 0) {
    toastWarning('退款单（负收款）不可带优惠');
    return null;
  }
  if (Number(amt) === 0 && Number(off) === 0) {
    toastWarning('收款金额与优惠不能同时为 0（纯减免单：金额 0 + 优惠 > 0）');
    return null;
  }
  return {
    customerId: customerId.value,
    amount: amt,
    writeOffAmount: off,
    paymentDate: paymentDate.value,
    method: method.value,
    remark: remark.value,
  };
}

const saving = ref(false);
// 幂等键（2026-10-21 审计加固）：新建收款单的一次提交意图一个键，成功后作废
const submitIntent = ref<SubmitIntent | null>(null);
async function onSave(keepHere: boolean) {
  const body = validate();
  if (!body) return;
  saving.value = true;
  try {
    // 幂等键（2026-10-21 审计加固）：新建收款单一次提交意图一个键，重试沿用 → 只记一笔
    if (editId.value == null && !submitIntent.value) submitIntent.value = newSubmitIntent('payment-create');
    const d: PaymentDto =
      editId.value != null
        ? await fundApi.paymentUpdate({ ...body, id: editId.value, expectedVersion: expectedVersion.value! })
        : await fundApi.paymentCreate(body, { idempotencyKey: submitIntent.value!.key });
    submitIntent.value = null; // 成功即作废，下一笔收款用新键
    void queryClient.invalidateQueries({ queryKey: ['fund'] });
    void queryClient.invalidateQueries({ queryKey: ['customer'] });
    if (keepHere && editId.value == null) {
      // 同一客户连续收几笔是常见动线：保留客户与日期，清空金额/优惠/方式/备注
      toastSuccess(`已记收款 ${d.paymentNo}，可继续录入`);
      amount.value = '';
      writeOffAmount.value = '';
      method.value = null;
      remark.value = null;
    } else {
      toastSuccess(editId.value != null ? `已保存 ${d.paymentNo}` : `已记收款 ${d.paymentNo}`);
      void router.push('/fund/payment/list');
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="flex h-full w-full flex-col">
    <!-- 单头 -->
    <div class="flex flex-none flex-wrap items-center gap-x-8 gap-y-2 px-4 pt-3">
      <field-row
        label="客户"
        label-width="72px"
        label-align="right"
        class="text-muted"
      >
        <customer-select
          :value="customerId"
          include-disabled
          placeholder="选择客户（含停用，存量欠款仍要收）"
          style="width: 220px"
          @update:value="(v?: number) => (customerId = v ?? null)"
        />
      </field-row>
      <field-row
        label="经手人"
        label-width="72px"
        label-align="right"
        class="text-muted"
      >
        <span class="text-sm text-strong">{{ auth.user?.username ?? '—' }}</span>
      </field-row>
      <field-row
        label="收款日期"
        label-width="72px"
        label-align="right"
        class="text-muted"
      >
        <n-date-picker
          v-model:formatted-value="paymentDate"
          type="date"
          :clearable="false"
          class="w-[150px]"
          value-format="yyyy-MM-dd"
        />
      </field-row>
      <span
        v-if="orderNo"
        class="text-xs text-muted"
      >编辑：{{ orderNo }}</span>
    </div>

    <!-- 往来参考区（选客户后只读展示；替代传统收款单的"选择欠款单据"——不做单据核销） -->
    <div class="mx-4 mt-3 flex min-h-0 flex-1 flex-col rounded-md border border-line px-3 py-3">
      <div class="flex flex-none items-center justify-between">
        <span class="text-sm font-medium text-strong">客户往来</span>
        <n-button
          v-if="balanceNum > 0"
          size="tiny"
          type="primary"
          secondary
          @click="onCollectAll"
        >
          一键收清欠款
        </n-button>
      </div>

      <template v-if="customerId != null">
        <div class="mt-2 flex flex-none flex-wrap gap-x-8 gap-y-1 text-[13px]">
          <span>
            <span class="text-muted">欠款余额：</span>
            <span
              class="font-semibold tabular-nums"
              :class="balanceNum > 0 ? 'text-error' : 'text-strong'"
            >{{ ledger ? money(ledger.balance) : '…' }}</span>
          </span>
          <span>
            <span class="text-muted">赊账应收：</span>
            <span class="tabular-nums">{{ ledger ? money(ledger.creditSales) : '…' }}</span>
          </span>
          <span>
            <span class="text-muted">赊账退货：</span>
            <span class="tabular-nums">{{ ledger ? money(ledger.creditReturns) : '…' }}</span>
          </span>
          <span>
            <span class="text-muted">累计收款：</span>
            <span class="tabular-nums">{{ ledger ? money(ledger.received) : '…' }}</span>
          </span>
          <span>
            <span class="text-muted">累计优惠：</span>
            <span class="tabular-nums">{{ ledger ? money(ledger.totalWriteOff) : '…' }}</span>
          </span>
          <span>
            <span class="text-muted">期初欠款：</span>
            <span class="tabular-nums">{{ ledger ? money(ledger.totalOpening) : '…' }}</span>
          </span>
        </div>

        <div
          v-if="ledgerFetching && !ledger"
          class="flex flex-1 items-center justify-center text-sm text-faint"
        >
          往来账加载中…
        </div>
        <div
          v-else-if="ledger?.orders.length"
          class="mt-2 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto"
        >
          <div
            v-for="o in ledger.orders"
            :key="o.id"
            class="flex flex-none items-center gap-2.5 text-sm"
          >
            <span class="whitespace-nowrap text-weak">{{ o.saleDate }}</span>
            <span class="whitespace-nowrap text-muted">{{ o.orderNo }}</span>
            <n-tag
              size="small"
              :bordered="false"
              :type="statusTag(o.status).type"
            >
              {{ statusTag(o.status).text }}
            </n-tag>
            <span class="ml-auto tabular-nums">{{ money(o.totalAmount) }}</span>
            <span class="w-[190px] text-right text-xs tabular-nums">
              <span :class="o.status === 'unpaid' ? 'text-faint' : 'text-warning'">已收 {{ money(o.covered) }}</span>
              <span class="text-faint"> / 未收 {{ money(unreceivedOf(o)) }}</span>
            </span>
          </div>
        </div>
        <div
          v-else
          class="flex flex-1 items-center justify-center text-sm text-faint"
        >
          {{ ledger ? '暂无赊账单（现结客户不进往来账）' : '' }}
        </div>
      </template>
      <div
        v-else
        class="flex flex-1 items-center justify-center text-sm text-faint"
      >
        请先选择客户，带出欠款余额与赊账单推定
      </div>
    </div>

    <!-- 收款区 -->
    <div class="flex flex-none flex-wrap items-start gap-x-8 gap-y-2 border-t border-line-weak px-4 py-3">
      <field-row
        label="收款金额"
        label-width="72px"
        label-align="right"
        class="text-muted"
      >
        <money-input
          v-model:model-value="amount"
          placeholder="正收负退，两位小数"
          class="w-[160px]"
          @keydown.enter="onSave(false)"
        />
      </field-row>
      <field-row
        label="优惠"
        label-width="72px"
        label-align="right"
        class="text-muted"
      >
        <money-input
          v-model:model-value="writeOffAmount"
          placeholder="可空，抹零/让利减免"
          class="w-[160px]"
          @keydown.enter="onSave(false)"
        />
      </field-row>
      <field-row
        label="收款方式"
        label-width="72px"
        label-align="right"
        class="text-muted"
      >
        <n-select
          v-model:value="method"
          :options="methodOptions"
          filterable
          tag
          clearable
          placeholder="可选，如 现金 / 微信"
          class="w-[180px]"
        />
      </field-row>
      <field-row
        label="备注"
        label-width="72px"
        label-align="right"
        class="text-muted"
      >
        <n-input
          v-model:value="remark"
          placeholder="可空"
          maxlength="200"
          style="width: 260px"
        />
      </field-row>
    </div>

    <!-- 底栏 -->
    <div class="flex flex-none items-center justify-between border-t border-line-weak px-4 py-3">
      <span class="text-xs text-faint">收款按客户记总数，不与具体销售单挂钩；赊账单的「已结清」按收款先后推定展示</span>
      <div class="flex items-center gap-4">
        <n-button @click="router.push('/fund/payment/list')">
          返回列表
        </n-button>
        <n-button
          v-if="editId == null"
          :disabled="saving"
          @click="onSave(true)"
        >
          保存并继续
        </n-button>
        <n-button
          type="primary"
          :loading="saving"
          @click="onSave(false)"
        >
          保存
        </n-button>
      </div>
    </div>
  </div>
</template>

