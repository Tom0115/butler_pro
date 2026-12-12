<script setup lang="ts">
import { NButton, NButtonGroup, NDropdown, NInput } from 'naive-ui';
import { SETTLEMENT, SETTLEMENT_NAMES, TEXT_LIMITS, type Settlement } from '@butler/api-contracts';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { money } from '@/utils/format';

defineOptions({ name: 'PosSettlement' });

defineProps<{
  grossPreview: string;
  discountAmount: string | null;
  hasDiscount: boolean;
  discountValue: string;
  netTotal: string;
  invoiceRef: { net: string; tax: string };
  hasTax: boolean;
  settlement: Settlement;
  canCredit: boolean;
  remark: string;
  roundOffOptions: Array<{ key: string; label: string; disabled: boolean }>;
  roundOffDisabled: boolean;
}>();

const emit = defineEmits<{
  'update:discountAmount': [value: string];
  'update:settlement': [value: Settlement];
  'update:remark': [value: string];
  roundOffMain: [];
  roundOff: [tier: 'jiao' | 'yuan'];
}>();
</script>

<template>
  <div class="flex flex-col mt-5">
    <field-row
      label="原价"
      label-width="84px"
    >
      <span class="text-lg">{{ money(grossPreview) }}</span>
    </field-row>
    <field-row
      label="优惠"
      label-width="84px"
      class="mt-3"
    >
      <money-input
        style="width: 180px"
        :model-value="discountAmount ?? ''"
        :precision="2"
        min="0"
        placeholder="0.00"
        @update:model-value="(v: string) => emit('update:discountAmount', v)"
      />
      <n-button-group>
        <n-button
          :type="hasDiscount ? 'primary' : 'default'"
          :disabled="roundOffDisabled"
          @click="emit('roundOffMain')"
        >
          {{ hasDiscount ? `已抹 ${money(discountValue)}` : '抹零' }}
        </n-button>
        <n-dropdown
          trigger="click"
          :options="roundOffOptions"
          @select="(tier: 'jiao' | 'yuan') => emit('roundOff', tier)"
        >
          <n-button
            :type="hasDiscount ? 'primary' : 'default'"
            class="px-1.5"
            :disabled="roundOffDisabled"
            :focusable="false"
          >
            <ui-icon
              name="chevron-down"
              :size="13"
            />
          </n-button>
        </n-dropdown>
      </n-button-group>
    </field-row>
    <field-row
      label="应收合计"
      label-width="84px"
      class="py-6"
    >
      <span class="tabular-nums text-3xl font-semibold leading-[1.2]">
        {{ money(netTotal) }}
      </span>
      <div
        v-if="hasTax"
        class="leading-[1.5]"
      >
        （商品：{{ money(invoiceRef.net) }} ｜ 税钱：{{ money(invoiceRef.tax) }}）
      </div>
    </field-row>
    <field-row
      label="结算"
      label-width="84px"
    >
      <n-button-group size="small">
        <n-button
          :type="settlement === SETTLEMENT.CASH ? 'primary' : 'default'"
          @click="emit('update:settlement', SETTLEMENT.CASH)"
        >
          {{ SETTLEMENT_NAMES[SETTLEMENT.CASH] }}
        </n-button>
        <n-button
          :type="settlement === SETTLEMENT.CREDIT ? 'primary' : 'default'"
          :disabled="!canCredit"
          :title="!canCredit ? '散客不支持赊账，选客户后可挂账' : '挂账待收（赊账）'"
          @click="emit('update:settlement', SETTLEMENT.CREDIT)"
        >
          {{ SETTLEMENT_NAMES[SETTLEMENT.CREDIT] }}
        </n-button>
      </n-button-group>
      <span class="ml-2 text-xs text-muted">
        {{ settlement === SETTLEMENT.CREDIT ? '挂账待收（赊账）' : '当场两清' }}
      </span>
    </field-row>
    <field-row
      label="备注"
      label-width="84px"
    >
      <n-input
        :value="remark"
        type="textarea"
        class="!w-[610px] h-[80px]"
        :maxlength="TEXT_LIMITS.longRemark"
        show-count
        clearable
        autosize
        placeholder="单据备注（回车换行）"
        @update:value="(v: string) => emit('update:remark', v)"
      />
    </field-row>
  </div>
</template>
