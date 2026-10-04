<script setup lang="ts">
defineOptions({ name: 'SystemLog' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NDatePicker, NSelect } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { LOG_MODULE_OPTIONS } from '@butler/api-contracts';
import type { LogDto } from '@butler/api-contracts';
import { systemApi } from '@/api/system';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';

interface ListParams {
  page: number;
  pageSize: number;
  module?: string;
  startDate?: string;
  endDate?: string;
}

const params = reactive<ListParams>({ page: 1, pageSize: 20 });
const moduleValue = ref<string | null>(null);
const range = ref<[string, string] | null>(null);

const listQuery = useQuery({
  queryKey: ['system', 'logs', params],
  queryFn: () => systemApi.logList(params),
});
const { data: listData, isFetching } = listQuery;

async function copyDetail(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // 剪贴板不可用时静默（详情已有 title 全文可见）
  }
}

const columns: DataTableColumn<LogDto>[] = [
  { field: 'createdAt', headerName: '时间', width: 170 },
  { field: 'username', headerName: '操作人', width: 110 },
  { field: 'moduleName', headerName: '模块', width: 90 },
  { field: 'actionName', headerName: '动作', width: 120 },
  {
    field: 'targetDesc',
    headerName: '对象',
    flex: 1,
    minWidth: 140,
    tooltipField: 'targetDesc',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'ip', headerName: 'IP', width: 130 },
  {
    field: 'detail',
    headerName: '详情',
    width: 110,
    cellRenderer: cellRendererFn<LogDto, string | null>((p) => {
      if (!p.value) return h('span', '—');
      return h('span', { style: { display: 'inline-flex', gap: '4px', alignItems: 'center', width: '100%' } }, [
        h('code', { title: p.value, style: { fontSize: '12px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 } }, p.value),
        h(
          'button',
          {
            type: 'button',
            title: '复制',
            onClick: () => copyDetail(p.value!),
            style: { border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-primary)', padding: '2px' },
          },
          '复制',
        ),
      ]);
    }),
  },
];

function submitSearch() {
  Object.assign(params, {
    page: 1,
    module: moduleValue.value ?? undefined,
    startDate: range.value?.[0],
    endDate: range.value?.[1],
  });
}
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      操作日志
    </h4>
    <div style="margin-bottom: 16px; display: flex; gap: 8px; flex-wrap: wrap">
      <n-select
        v-model:value="moduleValue"
        placeholder="模块"
        style="width: 140px"
        clearable
        :options="LOG_MODULE_OPTIONS"
      />
      <n-date-picker
        v-model:formatted-value="range"
        type="daterange"
        value-format="yyyy-MM-dd"
        formatted-value-format="yyyy-MM-dd"
        clearable
      />
      <n-button
        type="primary"
        @click="submitSearch"
      >
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
        查询
      </n-button>
    </div>

    <data-table
      row-key="id"
      persistence-key="system.log"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="{
        current: params.page,
        pageSize: params.pageSize,
        total: listData?.total ?? 0,
        showSizeChanger: true,
        showTotal: (t: number) => `共 ${t} 条`,
        onChange: (p: number, ps: number) => Object.assign(params, { page: p, pageSize: ps }),
      }"
    />
  </list-shell>
</template>
