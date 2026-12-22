<template>
  <list-shell>
    <template #filters>
      <div class="w-60 flex-none">
        <n-input
          v-model:value="keywordDraft"
          :maxlength="TEXT_LIMITS.searchKeyword"
          placeholder="搜索品牌名称"
          clearable
          @keydown.enter.prevent="applyFilters"
        />
      </div>
      <div class="w-32 flex-none">
        <n-select
          :value="statusDraft"
          :options="STATUS_OPTIONS"
          @update:value="onStatusChange"
        />
      </div>
      <n-button
        secondary
        type="primary"
        @click="applyFilters"
      >
        查询
      </n-button>
      <n-button
        secondary
        @click="resetFilters"
      >
        重置
      </n-button>
    </template>
    <template #actions>
      <n-tooltip trigger="hover">
        <template #trigger>
          <app-icon-button
            name="refresh"
            :disabled="isFetching"
            @click="refresh"
          />
        </template>
        刷新列表
      </n-tooltip>
      <n-button
        type="primary"
        @click="onCreate"
      >
        新建品牌
      </n-button>
    </template>
    <div class="flex min-h-0 flex-1 flex-col">
      <data-table
        row-key="id"
        caption="品牌列表"
        persistence-key="product.brand"
        :data="rows"
        :columns="columns"
        :loading="isFetching"
        :empty="emptyText"
      >
        <template #status="{ row }">
          <n-tag
            :type="row.status === BRAND_STATUS.ENABLED ? 'success' : 'default'"
            size="tiny"
            :bordered="false"
          >
            {{ BRAND_STATUS_NAMES[row.status] }}
          </n-tag>
        </template>
        <template #createdAt="{ row }">
          <n-text
            depth="3"
            class="font-mono text-11"
          >
            {{ row.createdAt }}
          </n-text>
        </template>
      </data-table>
    </div>
    <template #footer-left>
      <n-text
        depth="3"
        class="text-12"
      >
        共 {{ total }} 条
      </n-text>
    </template>
    <template #footer-right>
      <n-pagination
        v-model:page="page"
        v-model:page-size="pageSize"
        :item-count="total"
        :page-sizes="PAGE_SIZE_OPTIONS"
        show-size-picker
      />
    </template>
  </list-shell>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  NButton,
  NInput,
  NPagination,
  NSelect,
  NTag,
  NText,
  NTooltip,
} from 'naive-ui';
import type { SelectOption } from 'naive-ui';
import {
  BRAND_STATUS,
  BRAND_STATUS_NAMES,
  TEXT_LIMITS,
  type BrandListQuery,
  type BrandListRow,
  type BrandStatus,
} from '@butler/api-contracts';
import { message } from '@/api/toast';
import ListShell from '@/components/shells/ListShell.vue';
import AppIconButton from '@/components/ui/app-icon-button/AppIconButton.vue';
import DataTable from '@/components/ui/table/data-table/DataTable.vue';
import type { DataTableColumn } from '@/components/ui/table/data-table/types';
import { useBrandList } from '@/query/brand';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, usePagination } from '@/utils/pagination';

defineOptions({ name: 'ProductBrand' });

const keywordDraft = ref('');
const keyword = ref('');
const statusDraft = ref<'all' | BrandStatus>('all');
const status = ref<'all' | BrandStatus>('all');
const page = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);

const STATUS_OPTIONS: SelectOption[] = [
  { label: '全部状态', value: 'all' },
  { label: BRAND_STATUS_NAMES[BRAND_STATUS.ENABLED], value: BRAND_STATUS.ENABLED },
  { label: BRAND_STATUS_NAMES[BRAND_STATUS.DISABLED], value: BRAND_STATUS.DISABLED },
];

const listQueryParams = computed<BrandListQuery>(() => {
  const normalizedKeyword = keyword.value.trim();
  const params: BrandListQuery = {
    page: page.value,
    pageSize: pageSize.value,
  };
  if (normalizedKeyword) params.keyword = normalizedKeyword;
  if (status.value !== 'all') params.status = status.value;
  return params;
});

const { data, isFetching, refetch } = useBrandList(listQueryParams);

const rows = computed<BrandListRow[]>(() => data.value?.list ?? []);
const total = computed(() => data.value?.total ?? 0);
const hasActiveFilters = computed(() => keyword.value !== '' || status.value !== 'all');
const emptyText = computed(() =>
  hasActiveFilters.value ? '未找到符合条件的品牌，请调整筛选条件' : '暂无品牌数据',
);

usePagination(page, pageSize, total);

watch(pageSize, () => {
  page.value = 1;
});

function applyFilters(): void {
  const nextKeyword = keywordDraft.value.trim();
  const unchanged =
    nextKeyword === keyword.value &&
    statusDraft.value === status.value &&
    page.value === 1;
  keywordDraft.value = nextKeyword;
  keyword.value = nextKeyword;
  status.value = statusDraft.value;
  page.value = 1;
  if (unchanged) void refetch();
}

function resetFilters(): void {
  const unchanged =
    keywordDraft.value === '' &&
    keyword.value === '' &&
    statusDraft.value === 'all' &&
    status.value === 'all' &&
    page.value === 1;
  keywordDraft.value = '';
  keyword.value = '';
  statusDraft.value = 'all';
  status.value = 'all';
  page.value = 1;
  if (unchanged) void refetch();
}

function onStatusChange(value: string | number): void {
  if (value === 'all' || value === BRAND_STATUS.ENABLED || value === BRAND_STATUS.DISABLED) {
    statusDraft.value = value;
  }
}

function refresh(): void {
  void refetch();
}

function onCreate(): void {
  message.info('新建品牌功能建设中');
}

const columns: DataTableColumn<BrandListRow>[] = [
  { key: 'name', title: '品牌名称', width: 200, minWidth: 140 },
  {
    key: 'status',
    title: '状态',
    width: 90,
    align: 'center',
    slot: 'status',
  },
  { key: 'remark', title: '备注', flex: 1, minWidth: 180 },
  { key: 'createdAt', title: '创建时间', width: 170, slot: 'createdAt' },
];
</script>
