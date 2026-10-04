<script setup lang="ts">
defineOptions({ name: 'SystemLog' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NDatePicker, NSelect } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { LOG_MODULE_OPTIONS } from '@butler/api-contracts';
import { systemApi } from '@/api/system';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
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

const columns: ProColumn[] = [
  { key: 'createdAt', title: '时间', width: 170 },
  { key: 'username', title: '操作人', width: 110 },
  { key: 'moduleName', title: '模块', width: 90 },
  { key: 'actionName', title: '动作', width: 120 },
  { key: 'targetDesc', title: '对象', minWidth: 140, format: (row) => String(row.targetDesc ?? '') },
  { key: 'ip', title: 'IP', width: 130 },
  { key: 'detail', title: '详情', minWidth: 200, slot: 'detail' },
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
  <list-shell
    title="操作日志"
    description="全部操作留痕，可按模块与时间检索"
  >
    <template #filter>
      <div class="flex flex-wrap items-center gap-[8px]">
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
    </template>

    <pro-table
      v-model:page="params.page"
      v-model:page-size="params.pageSize"
      row-key="id"
      persistence-key="system.log"
      caption="操作日志"
      remote
      :columns="columns"
      :data="listData?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
    >
      <!-- 详情：长文本省略 + title 全文 + 一键复制 -->
      <template #detail="{ row }">
        <span
          v-if="!row.detail"
          style="color: rgba(0, 0, 0, 0.3)"
        >—</span>
        <span
          v-else
          class="inline-flex w-full items-center gap-[4px]"
        >
          <code
            :title="row.detail"
            class="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[12px]"
          >{{ row.detail }}</code>
          <button
            type="button"
            title="复制"
            :style="{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-primary)', padding: '2px' }"
            @click="copyDetail(row.detail)"
          >
            复制
          </button>
        </span>
      </template>
    </pro-table>
  </list-shell>
</template>
