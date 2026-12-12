<script setup lang="ts">
import { computed } from 'vue';
import { NAlert, NRadioButton, NRadioGroup } from 'naive-ui';
import ImportSummaryCards from '../components/ImportSummaryCards.vue';
import MissingDictionariesPanel from '../components/MissingDictionariesPanel.vue';
import RowIssueTable, { type RowIssueRow } from '../components/RowIssueTable.vue';
import type { ImportDuplicatePolicy, ImportValidateResult } from '../import-types';

defineOptions({ name: 'StepPreview' });

const props = defineProps<{
  result: ImportValidateResult;
  policy: ImportDuplicatePolicy;
  busy: boolean;
}>();

const emit = defineEmits<{
  'update:policy': [policy: ImportDuplicatePolicy];
  back: [];
}>();

const summaryItems = computed(() => [
  { label: '总行数', value: props.result.summary.total },
  { label: '可导入', value: props.result.summary.valid, tone: 'success' as const },
  { label: '将跳过', value: props.result.summary.warning, tone: 'warning' as const },
  { label: '待修正', value: props.result.summary.error, tone: 'error' as const },
]);

const importable = computed(
  () => props.result.summary.valid + props.result.summary.warning,
);

const rows = computed<RowIssueRow[]>(() =>
  props.result.rows.map((r) => ({
    row: r.row,
    name: r.preview?.name ?? '',
    status: r.status,
    issueText: r.issues.map((i) => (i.column ? `${i.column}：${i.message}` : i.message)).join('；'),
  })),
);
</script>

<template>
  <div class="flex flex-col gap-4">
    <import-summary-cards :items="summaryItems" />

    <missing-dictionaries-panel :missing="result.missing" />

    <n-alert
      v-if="result.validatedAt"
      type="info"
    >
      预检结果生成于 {{ result.validatedAt }}，仅作提交前参考；主数据或库存可能已变化，提交时会再次校验并以提交结果为准。
    </n-alert>

    <div class="flex flex-wrap items-center gap-3">
      <span class="text-sm text-[var(--text-color-3)]">重复商品处理：</span>
      <n-radio-group
        :value="policy"
        :disabled="busy"
        size="small"
        @update:value="(v: ImportDuplicatePolicy) => emit('update:policy', v)"
      >
        <n-radio-button value="error">
          遇到重复即报错
        </n-radio-button>
        <n-radio-button value="skip">
          重复行自动跳过
        </n-radio-button>
      </n-radio-group>
      <span
        v-if="importable === 0"
        class="text-sm text-[var(--error-color)]"
      >
        没有可导入的行，请修正后重新预检
      </span>
    </div>

    <n-alert
      v-if="result.summary.error > 0"
      type="warning"
    >
      有 {{ result.summary.error }} 行存在错误，提交时将仅导入「可导入 / 将跳过」的行，错误行会被跳过。
    </n-alert>

    <div class="h-[360px]">
      <row-issue-table
        :rows="rows"
        caption="逐行预检结果"
      />
    </div>
  </div>
</template>
