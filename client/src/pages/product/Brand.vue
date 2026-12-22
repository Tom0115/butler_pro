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
        @click="openCreate"
      >
        新建品牌
      </n-button>
    </template>
    <div class="flex min-h-0 flex-1 flex-col">
      <data-table
        ref="tableRef"
        row-key="id"
        caption="品牌列表"
        persistence-key="product.brand"
        show-index
        :start-index="startIndex"
        :data="rows"
        :columns="columns"
        :loading="isFetching"
        :empty="emptyText"
      >
        <template #status="{ row }">
          <n-tag
            :type="row.status === BRAND_STATUS.ENABLED ? 'success' : 'default'"
            size="small"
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
        <template #actions="{ row }">
          <div class="flex items-center gap-3">
            <n-button
              text
              type="primary"
              :disabled="pendingId === row.id"
              @click.stop="openEdit(row)"
            >
              编辑
            </n-button>
            <n-button
              text
              type="primary"
              :disabled="pendingId === row.id"
              @click.stop="() => void toggleStatus(row)"
            >
              {{ row.status === BRAND_STATUS.ENABLED ? '停用' : '启用' }}
            </n-button>
            <n-button
              text
              type="error"
              :disabled="pendingId === row.id"
              @click.stop="onDelete(row)"
            >
              删除
            </n-button>
          </div>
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
  <brand-form-modal
    v-model:show="showForm"
    :mode="formMode"
    :brand-id="editingId"
    @saved="onSaved"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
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
  ERR,
  TEXT_LIMITS,
  type BrandDto,
  type BrandListQuery,
  type BrandListRow,
  type BrandStatus,
} from '@butler/api-contracts';
import { brandApi } from '@/api/brand';
import { isApiError } from '@/api/error';
import { dialog, message } from '@/api/toast';
import ListShell from '@/components/shells/ListShell.vue';
import AppIconButton from '@/components/ui/app-icon-button/AppIconButton.vue';
import DataTable from '@/components/ui/table/data-table/DataTable.vue';
import type { DataTableInstance } from '@/components/ui/table/data-table/instance';
import type { DataTableColumn } from '@/components/ui/table/data-table/types';
import { brandKeys, useBrandList } from '@/query/brand';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, usePagination } from '@/utils/pagination';
import BrandFormModal from './BrandFormModal.vue';

defineOptions({ name: 'ProductBrand' });

const queryClient = useQueryClient();

const tableRef = ref<DataTableInstance | null>(null);
const keywordDraft = ref('');
const keyword = ref('');
const statusDraft = ref<'all' | BrandStatus>('all');
const status = ref<'all' | BrandStatus>('all');
const page = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);
const showForm = ref(false);
const formMode = ref<'create' | 'edit'>('create');
const editingId = ref<string | null>(null);
const pendingId = ref<string | null>(null);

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

const querySignature = computed(() => JSON.stringify(listQueryParams.value));

const { data, isFetching, refetch } = useBrandList(listQueryParams);

const rows = computed<BrandListRow[]>(() => data.value?.list ?? []);
const total = ref(0);
const startIndex = computed(() => (page.value - 1) * pageSize.value + 1);
const hasActiveFilters = computed(() => keyword.value !== '' || status.value !== 'all');
const emptyText = computed(() =>
  hasActiveFilters.value ? '未找到符合条件的品牌，请调整筛选条件' : '暂无品牌数据',
);

watch(
  data,
  (value) => {
    if (value) total.value = value.total;
  },
  { immediate: true },
);

usePagination(page, pageSize, total);

watch(
  querySignature,
  () => {
    tableRef.value?.scrollToTop();
  },
  { flush: 'post' },
);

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

function openCreate(): void {
  if (pendingId.value) return;
  formMode.value = 'create';
  editingId.value = null;
  showForm.value = true;
}

function openEdit(row: BrandListRow): void {
  if (pendingId.value) return;
  formMode.value = 'edit';
  editingId.value = row.id;
  showForm.value = true;
}

async function refreshList(): Promise<void> {
  await nextTick();
  await queryClient.invalidateQueries({ queryKey: brandKeys.all });
}

async function onSaved(payload: { mode: 'create' | 'edit'; brand: BrandDto }): Promise<void> {
  message.success(payload.mode === 'create' ? '已创建品牌' : '已保存');
  if (payload.mode === 'create') {
    if (page.value !== 1) page.value = 1;
    tableRef.value?.scrollToTop();
  }
  await refreshList();
}

function onDelete(row: BrandListRow): void {
  if (pendingId.value) return;
  dialog.warning({
    title: '删除品牌',
    content: `确定删除品牌「${row.name}」吗？`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => {
      void deleteRow(row);
    },
  });
}

async function handleWriteError(error: unknown, fallback: string): Promise<void> {
  if (isApiError(error) && error.code === ERR.DICTIONARY.BRAND_NOT_FOUND) {
    message.warning('品牌不存在或已被删除，已刷新列表');
    await refreshList();
    return;
  }
  if (isApiError(error) && error.code === ERR.DICTIONARY.BRAND_VERSION_CONFLICT) {
    message.warning('数据已被他人修改，已刷新列表');
    await refreshList();
    return;
  }
  message.error(isApiError(error) ? error.message : fallback);
}

async function deleteRow(row: BrandListRow): Promise<void> {
  if (pendingId.value) return;
  pendingId.value = row.id;
  try {
    await brandApi.remove(
      { id: row.id, version: row.version },
      { presentFailure: () => true },
    );
    if (rows.value.length === 1 && page.value > 1) page.value -= 1;
    message.success(`已删除品牌「${row.name}」`);
    await refreshList();
  } catch (error) {
    await handleWriteError(error, '删除失败，请重试');
  } finally {
    pendingId.value = null;
  }
}

async function toggleStatus(row: BrandListRow): Promise<void> {
  if (pendingId.value) return;
  const nextStatus =
    row.status === BRAND_STATUS.ENABLED ? BRAND_STATUS.DISABLED : BRAND_STATUS.ENABLED;
  pendingId.value = row.id;
  try {
    await brandApi.update(
      { id: row.id, version: row.version, status: nextStatus },
      { presentFailure: () => true },
    );
    message.success(`已${BRAND_STATUS_NAMES[nextStatus]}「${row.name}」`);
    await refreshList();
  } catch (error) {
    await handleWriteError(error, '操作失败，请重试');
  } finally {
    pendingId.value = null;
  }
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
  {
    key: 'actions',
    title: '操作',
    width: 200,
    fixed: 'right',
    slot: 'actions',
  },
];
</script>
