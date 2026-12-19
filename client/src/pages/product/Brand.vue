<template>
  <list-shell>
    <template #toolbar>
      <div class="w-60 flex-none">
        <n-input
          v-model:value="keywordDraft"
          placeholder="搜索品牌名称"
          clearable
          @keydown.enter="applySearch"
          @clear="applySearch"
        />
      </div>
      <n-button
        secondary
        type="primary"
        @click="applySearch"
      >
        搜索
      </n-button>
      <div class="w-32 flex-none">
        <n-select
          v-model:value="statusFilter"
          :options="STATUS_OPTIONS"
          @update:value="() => (page = 1)"
        />
      </div>
    </template>
    <template #toolbar-right>
      <n-button
        type="primary"
        @click="openCreate"
      >
        新建品牌
      </n-button>
    </template>
    <div class="flex min-h-0 flex-1 flex-col p-3">
      <data-table
        ref="tableRef"
        row-key="id"
        caption="品牌列表"
        persistence-key="product.brand"
        remote
        :data="rows"
        :columns="columns"
        :loading="loading"
        @row-dblclick="onRowDblclick"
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
        <template #actions="{ row }">
          <div class="flex items-center gap-3">
            <n-button
              text
              type="primary"
              @click.stop="openEdit(row)"
            >
              编辑
            </n-button>
            <n-button
              text
              type="primary"
              @click.stop="() => void toggleStatus(row)"
            >
              {{
                BRAND_STATUS_NAMES[
                  row.status === BRAND_STATUS.ENABLED
                    ? BRAND_STATUS.DISABLED
                    : BRAND_STATUS.ENABLED
                ]
              }}
            </n-button>
            <n-popconfirm @positive-click="() => void removeRow(row)">
              <template #trigger>
                <n-button
                  text
                  type="error"
                >
                  删除
                </n-button>
              </template>
              确定删除品牌「{{ row.name }}」吗？
            </n-popconfirm>
          </div>
        </template>
      </data-table>
    </div>
    <template #footer>
      <n-text
        depth="3"
        class="text-12"
      >
        共 {{ total }} 条
      </n-text>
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
import { NButton, NInput, NPopconfirm, NSelect, NTag } from 'naive-ui';
import type { SelectOption } from 'naive-ui';
import {
  BRAND_STATUS,
  BRAND_STATUS_NAMES,
  type BrandListRow,
  type BrandStatus,
} from '@butler/api-contracts';
import { brandDelete, brandList, brandUpdate } from '@/api/dictionaries';
import ListShell from '@/components/shells/ListShell.vue';
import DataTable from '@/components/ui/table/data-table/DataTable.vue';
import type { DataTableInstance } from '@/components/ui/table/data-table/instance';
import type { DisplayColumn } from '@/components/ui/table/core/column';
import { message } from '@/api/toast';
import { NON_NAV_ROUTE_DEFS } from '@/app/route-defs.non-nav';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, usePagination } from '@/utils/pagination';

defineOptions({ name: 'ProductBrand' });

const router = useRouter();

const tableRef = ref<DataTableInstance<BrandListRow> | null>(null);

const rows = ref<BrandListRow[]>([]);
const total = ref(0);
const loading = ref(false);
const keyword = ref('');
const keywordDraft = ref('');
const statusFilter = ref<'all' | BrandStatus>('all');
const page = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);

const STATUS_OPTIONS: SelectOption[] = [
  { label: '全部状态', value: 'all' },
  { label: BRAND_STATUS_NAMES[BRAND_STATUS.ENABLED], value: BRAND_STATUS.ENABLED },
  { label: BRAND_STATUS_NAMES[BRAND_STATUS.DISABLED], value: BRAND_STATUS.DISABLED },
];

const { clampTo } = usePagination(page, pageSize, total);

function errText(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试';
}

let loadSeq = 0;

async function load() {
  const seq = ++loadSeq;
  loading.value = true;
  try {
    const result = await brandList({
      page: page.value,
      pageSize: pageSize.value,
      keyword: keyword.value === '' ? undefined : keyword.value,
      status: statusFilter.value === 'all' ? undefined : statusFilter.value,
    });
    if (seq !== loadSeq) return;
    rows.value = result.list;
    total.value = result.total;
  } catch (error) {
    if (seq !== loadSeq) return;
    message.error(errText(error));
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

function applySearch() {
  keyword.value = keywordDraft.value.trim();
  page.value = 1;
  void load();
}

watch([keyword, statusFilter, page, pageSize], () => void load());

onMounted(() => void load());

onActivated(() => void load());

function openCreate() {
  void router.push({ path: NON_NAV_ROUTE_DEFS.ProductBrandEdit.path });
}

function openEdit(row: BrandListRow) {
  void router.push({ path: NON_NAV_ROUTE_DEFS.ProductBrandEdit.path, query: { id: row.id } });
}

function onRowDblclick(row: BrandListRow, _index: number, key?: string) {
  if (key !== 'actions') openEdit(row);
}

async function toggleStatus(row: BrandListRow) {
  const next =
    row.status === BRAND_STATUS.ENABLED ? BRAND_STATUS.DISABLED : BRAND_STATUS.ENABLED;
  try {
    await brandUpdate({ id: row.id, version: row.version, status: next });
    message.success(`已${BRAND_STATUS_NAMES[next]}「${row.name}」`);
  } catch (error) {
    message.error(errText(error));
  }
  await load();
}

async function removeRow(row: BrandListRow) {
  try {
    await brandDelete({ id: row.id, version: row.version });
    message.success(`已删除「${row.name}」`);
  } catch (error) {
    message.error(errText(error));
  }
  clampTo(total.value - 1);
  await load();
}

const columns: DisplayColumn<BrandListRow>[] = [
  { key: 'name', title: '品牌名称', minWidth: 160 },
  {
    key: 'status',
    title: '状态',
    width: 90,
    lockWidth: true,
    align: 'center',
    slot: 'status',
  },
  { key: 'remark', title: '备注', minWidth: 180 },
  { key: 'createdAt', title: '创建时间', width: 170, lockWidth: true, slot: 'createdAt' },
  {
    key: 'actions',
    title: '操作',
    width: 200,
    lockWidth: true,
    fixed: 'right',
    slot: 'actions',
  },
];
</script>
