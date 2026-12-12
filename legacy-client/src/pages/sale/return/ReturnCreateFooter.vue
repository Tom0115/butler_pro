<script setup lang="ts">
import { NInput } from 'naive-ui';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import { TEXT_LIMITS } from '@butler/api-contracts';
import { money } from '@/utils/format';

defineOptions({ name: 'ReturnCreateFooter' });

defineProps<{
  refundTotalPreview: string;
  amountTotalPreview: string;
  taxTotalPreview: string;
  hasTax: boolean;
  remark: string;
}>();

const emit = defineEmits<{ 'update:remark': [value: string] }>();
</script>

<template>
  <div class="flex flex-col mt-5">
    <field-row
      label="退款金额"
      label-width="84px"
      class="py-6"
    >
      <span class="tabular-nums text-3xl font-semibold leading-[1.2]">
        {{ money(refundTotalPreview) }}
      </span>
      <div
        v-if="hasTax"
        class="leading-[1.5]"
      >
        （商品：{{ money(amountTotalPreview) }} ｜ 税钱：{{ money(taxTotalPreview) }}）
      </div>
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
