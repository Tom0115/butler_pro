<script setup lang="ts">
import { computed } from 'vue';
import { NButton } from 'naive-ui';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import ImportSummaryCards from '../components/ImportSummaryCards.vue';
import { downloadErrorReport } from '../import-report';
import { IMPORT_ROW_COMMIT_STATUS, type ImportCommitResult, type ImportRowCommitStatus } from '../import-types';

defineOptions({ name: 'StepResult' });

const props = defineProps<{
  result: ImportCommitResult;
  fileName: string;
}>();

const emit = defineEmits<{ restart: []; close: [] }>();

type RowView = {
  row: number;
  status: ImportRowCommitStatus;
  statusText: string;
  code: string;
  issueText: string;
};

const statusMeta: Record<RowView['status'], { text: string; cls: string }> = {
  [IMPORT_ROW_COMMIT_STATUS.IMPORTED]: { text: '成功', cls: 'text-[var(--success-color)]' },
  [IMPORT_ROW_COMMIT_STATUS.FAILED]: { text: '失败', cls: 'text-[var(--error-color)]' },
  [IMPORT_ROW_COMMIT_STATUS.SKIPPED]: { text: '跳过', cls: 'text-[var(--text-color-3)]' },
};

const summaryItems = computed(() => [
  { label: '总行数', value: props.result.summary.total },
  { label: '成功', value: props.result.summary.imported, tone: 'success' as const },
  { label: '失败', value: props.result.summary.failed, tone: 'error' as const },
  { label: '跳过', value: props.result.summary.skipped, tone: 'warning' as const },
]);

const rows = computed<RowView[]>(() =>
  props.result.results.map((r) => ({
    row: r.row,
    status: r.status,
    statusText: statusMeta[r.status].text,
    code: r.code ?? '',
    issueText: r.issues.map((i) => (i.column ? `${i.column}：${i.message}` : i.message)).join('；'),
  })),
);

const hasProblems = computed(
  () => props.result.summary.failed + props.result.summary.skipped > 0,
);

const columns: ProColumn[] = [
  { key: 'row', title: '行', width: 64, align: 'center' },
  { key: 'status', title: '状态', width: 72, align: 'center', slot: 'status' },
  { key: 'code', title: '编码', width: 110, format: (r) => String(r.code ?? '') },
  { key: 'issueText', title: '问题 / 说明', minWidth: 260, format: (r) => String(r.issueText ?? '') },
];

function exportReport() {
  void downloadErrorReport(props.result, props.fileName || '商品导入');
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <import-summary-cards :items="summaryItems" />

    <div class="h-[360px]">
      <pro-table
        row-key="row"
        caption="导入结果"
        :columns="columns"
        :data="rows"
        :pagination="{ mode: 'local', pageSize: 20 }"
        empty="无数据"
      >
        <template #status="{ row }">
          <span :class="statusMeta[(row as RowView).status].cls">
            {{ statusMeta[(row as RowView).status].text }}
          </span>
        </template>
      </pro-table>
    </div>

    <div class="flex items-center justify-end gap-2">
      <n-button
        v-if="hasProblems"
        @click="exportReport"
      >
        下载问题报表
      </n-button>
      <n-button @click="emit('restart')">
        继续导入
      </n-button>
      <n-button
        type="primary"
        @click="emit('close')"
      >
        完成
      </n-button>
    </div>
  </div>
</template>
