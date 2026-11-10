<script setup lang="ts">
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';

defineOptions({ name: 'RowIssueTable' });

export type RowIssueRow = {
  row: number;
  name: string;
  status: 'valid' | 'warning' | 'error' | 'imported' | 'failed' | 'skipped';
  issueText: string;
};

const props = defineProps<{ rows: RowIssueRow[]; caption?: string }>();

const statusMeta: Record<RowIssueRow['status'], { text: string; cls: string }> = {
  valid: { text: '正常', cls: 'text-[var(--success-color)]' },
  warning: { text: '警告', cls: 'text-[var(--warning-color)]' },
  error: { text: '错误', cls: 'text-[var(--error-color)]' },
  imported: { text: '成功', cls: 'text-[var(--success-color)]' },
  failed: { text: '失败', cls: 'text-[var(--error-color)]' },
  skipped: { text: '跳过', cls: 'text-[var(--text-color-3)]' },
};

const columns: ProColumn[] = [
  { key: 'row', title: '行', width: 64, align: 'center' },
  { key: 'name', title: '商品名称', minWidth: 160, format: (r) => String(r.name ?? '') },
  { key: 'status', title: '状态', width: 72, align: 'center', slot: 'status' },
  { key: 'issueText', title: '问题 / 说明', minWidth: 260, format: (r) => String(r.issueText ?? '') },
];
</script>

<template>
  <pro-table
    row-key="row"
    :caption="caption ?? '逐行校验'"
    :columns="columns"
    :data="props.rows"
    :pagination="{ mode: 'local', pageSize: 20 }"
    empty="无数据"
  >
    <template #status="{ row }">
      <span :class="statusMeta[(row as RowIssueRow).status].cls">
        {{ statusMeta[(row as RowIssueRow).status].text }}
      </span>
    </template>
  </pro-table>
</template>
