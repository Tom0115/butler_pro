<script setup lang="ts">
defineOptions({ name: 'ProductBrand' });
import {
  NButton,
  NCheckbox,
  NDrawer,
  NDrawerContent,
  NDropdown,
  NForm,
  NFormItem,
  NInput,
  NModal,
  NPopconfirm,
  NRadio,
  NRadioGroup,
  NSelect,
  NTag,
  type DropdownOption,
  type FormInst,
  type FormRules,
} from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  BRAND_STATUS,
  BRAND_STATUS_NAMES,
  PRODUCT_STATUS,
  PRODUCT_STATUS_NAMES,
  type BrandListRow,
  type BrandStatus,
  type ProductStatus,
} from '@butler/api-contracts';
import { masterDataApi } from '@/api/master-data';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import ListShell from '@/components/shells/ListShell.vue';
import { usePermission } from '@/composables/use-permission';
import { usePagination } from '@/composables/use-pagination';
import { useDebounced } from '@/composables/use-debounced';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import { formatBatchSkipped } from '@/utils/batch-skip';
import { filterBrandOption } from '@/utils/brand-option-filter';
import { tagDisabled } from '@/styles/tokens';

/**
 * 品牌管理（2026-10-28 从共享 MasterDataPage 拆出为独立页）：
 * 品牌域已长出「引用可见性 / 状态筛选 / 批量操作 / 品牌合并」四类专属能力，
 * 不适合继续塞进与单位共用的极简壳（单位仍用 MasterDataPage）。
 *
 * 四条能力对应的产品语义：
 * 1) 引用可见性：列表展示引用商品数，点数字进抽屉看明细；删除/停用前先心里有数；
 * 2) 状态筛选：默认全部（管理视角要看到停用档），可只看启用/停用；
 * 3) 批量操作：多选批量启停/删除，被引用品牌由服务端跳过并回报；
 * 4) 品牌合并：把「小米 / Xiaomi」这类同义写法归一——源品牌商品改挂目标后删源，
 *    绕开「改名撞唯一约束、删除撞引用保护」的死结（方案 A：无需重算商品 search_text）。
 */

const DISABLED_TAG_COLOR = tagDisabled;

const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = computed(() => has('product.manage'));

// ---------------- 列表查询（关键字防抖 + 隐藏停用 + 服务端分页） ----------------
const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
// 与商品列表「隐藏停用商品」同款视图开关：勾选只看启用（默认），取消勾选可看停用档
const hideDisabled = ref(true);
const { page, pageSize, setPage } = usePagination();

watch(debouncedKeyword, () => setPage(1));

function onHideDisabled(v: boolean) {
  hideDisabled.value = v;
  setPage(1);
}

const listQuery = useQuery({
  queryKey: ['master-data', 'brand', 'list', debouncedKeyword, hideDisabled, page, pageSize],
  queryFn: () =>
    masterDataApi.brandList({
      keyword: debouncedKeyword.value || undefined,
      status: hideDisabled.value ? BRAND_STATUS.ENABLED : undefined,
      page: page.value,
      pageSize: pageSize.value,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching } = listQuery;

function refreshList() {
  void queryClient.invalidateQueries({ queryKey: ['master-data', 'brand'] });
}

// ---------------- 新增 / 编辑弹窗 ----------------
interface BrandEditShape {
  id: number;
  name: string;
  remark?: string;
  status?: BrandStatus;
  version?: number;
}

const editing = ref<BrandEditShape | null>(null);
const formRef = ref<FormInst | null>(null);
const formModel = reactive<{ name: string; remark: string; status: BrandStatus }>({
  name: '',
  remark: '',
  status: BRAND_STATUS.ENABLED,
});

const nameRules = computed<FormRules>(() => ({
  name: [
    { required: true, whitespace: true, message: '请输入品牌名称', trigger: ['input', 'blur'] },
    { max: 50, message: '名称最长 50 个字符', trigger: ['input', 'blur'] },
  ],
}));

watch(editing, (e) => {
  if (!e) return;
  formModel.name = e.name;
  formModel.remark = e.remark ?? '';
  formModel.status = e.status ?? BRAND_STATUS.ENABLED;
  formRef.value?.restoreValidation();
});

const modalOpen = computed({
  get: () => !!editing.value,
  set: (v: boolean) => {
    if (!v) editing.value = null;
  },
});

function openCreate() {
  editing.value = { id: 0, name: '', remark: '' };
}
function openEdit(row: BrandListRow) {
  editing.value = {
    id: row.id,
    name: row.name,
    remark: row.remark ?? undefined,
    status: row.status,
    version: row.version,
  };
}

const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: (values: {
    id: number;
    name: string;
    remark: string | null;
    status?: BrandStatus;
    version?: number;
  }) =>
    values.id
      ? masterDataApi.brandUpdate({
          id: values.id,
          name: values.name,
          remark: values.remark,
          status: values.status,
          version: values.version ?? 0,
        })
      : masterDataApi.brandCreate({ name: values.name, remark: values.remark }),
  onSuccess: () => {
    toastSuccess('保存成功');
    editing.value = null;
    refreshList();
  },
});

async function handleOk(): Promise<boolean> {
  if (!editing.value) return false;
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  try {
    const remark = formModel.remark.trim();
    await saveAsync({
      id: editing.value.id,
      name: formModel.name,
      // 空串 = 清空（差量契约）：null 落库，undefined 才是"不改动"
      remark: remark || null,
      ...(editing.value.id ? { status: formModel.status, version: editing.value.version } : {}),
    });
    return true;
  } catch {
    return false; // 业务错误已由拦截器统一 toast
  }
}

// 行内启停：复用保存通道带全量字段，避免另设端点；版本沿用行上的 version
function toggleStatus(row: BrandListRow) {
  if (saving.value) return;
  void saveAsync({
    id: row.id,
    name: row.name,
    remark: row.remark ?? null,
    status: row.status === BRAND_STATUS.ENABLED ? BRAND_STATUS.DISABLED : BRAND_STATUS.ENABLED,
    version: row.version,
  });
}

const { mutate: deleteMutate } = useMutation({
  mutationFn: (row: { id: number; version?: number }) =>
    masterDataApi.brandDelete({ id: row.id, version: row.version }),
  onSuccess: () => {
    toastSuccess('删除成功');
    selectedKeys.value = [];
    refreshList();
  },
});

// ---------------- 批量操作（多选 → 启停/删除） ----------------
const selectedKeys = ref<number[]>([]);
const selectedCount = computed(() => selectedKeys.value.length);

// 筛选/分页变化后清空选择：避免把上一视图的不可见行带进批量操作（ProTable 不会自动剪枝）
watch([debouncedKeyword, hideDisabled, page, pageSize], () => {
  selectedKeys.value = [];
});

const BATCH_ACTIONS: DropdownOption[] = [
  { label: '批量启用', key: 'enable' },
  { label: '批量停用', key: 'disable' },
  { label: '批量删除', key: 'delete' },
];

const { mutate: batchStatusMutate, isPending: statusBatching } = useMutation({
  mutationFn: (input: { ids: number[]; status: BrandStatus }) =>
    masterDataApi.brandBatchStatus(input),
  onSuccess: (r, input) => {
    if (r.updated === 0) {
      // 只更新状态需变化的行：全部已是目标状态时如实提示，不报「已启用 0 个」
      toastSuccess(
        input.status === BRAND_STATUS.ENABLED
          ? '所选品牌均已是启用状态，无需变更'
          : '所选品牌均已是停用状态，无需变更',
      );
    } else {
      toastSuccess(
        input.status === BRAND_STATUS.ENABLED
          ? `已启用 ${r.updated} 个品牌`
          : `已停用 ${r.updated} 个品牌（退出新建商品候选，历史商品不受影响）`,
      );
    }
    selectedKeys.value = [];
    refreshList();
  },
});

const { mutate: batchDeleteMutate, isPending: batchDeleting } = useMutation({
  mutationFn: (ids: number[]) => masterDataApi.brandBatchDelete({ ids }),
  onSuccess: (r) => {
    if (r.deleted) toastSuccess(`已删除 ${r.deleted} 个品牌`);
    if (r.skipped.length) {
      toastWarning(`${formatBatchSkipped(r.skipped)}，未删除`);
    }
    selectedKeys.value = [];
    refreshList();
  },
});

function confirmBatchDelete(ids: number[]) {
  dialog.warning({
    title: '批量删除品牌',
    content: `确定删除已选的 ${ids.length} 个品牌？已被商品引用的品牌会被跳过。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => batchDeleteMutate(ids),
  });
}

function onBatchAction(key: string | number) {
  if (!selectedKeys.value.length) {
    toastWarning('请先勾选品牌');
    return;
  }
  const ids = [...selectedKeys.value];
  if (key === 'enable') batchStatusMutate({ ids, status: BRAND_STATUS.ENABLED });
  if (key === 'disable') batchStatusMutate({ ids, status: BRAND_STATUS.DISABLED });
  if (key === 'delete') confirmBatchDelete(ids);
}

// ---------------- 引用明细抽屉（点「商品数」打开） ----------------
const usageBrand = ref<BrandListRow | null>(null);
const usageBrandId = computed(() => usageBrand.value?.id ?? null);
const usageKeyword = ref('');
const usagePage = ref(1);
const usagePageSize = ref(20);

const usageOpen = computed({
  get: () => usageBrand.value !== null,
  set: (v: boolean) => {
    if (!v) usageBrand.value = null;
  },
});

function openUsage(row: BrandListRow) {
  usageKeyword.value = '';
  usagePage.value = 1;
  usageBrand.value = row;
}

const usageQuery = useQuery({
  queryKey: ['master-data', 'brand', 'usage', usageBrandId, usageKeyword, usagePage, usagePageSize],
  queryFn: () =>
    masterDataApi.brandUsage({
      id: usageBrandId.value as number,
      keyword: usageKeyword.value || undefined,
      page: usagePage.value,
      pageSize: usagePageSize.value,
    }),
  enabled: computed(() => usageBrandId.value !== null),
  placeholderData: (prev) => prev,
});
const { data: usageData, isFetching: usageFetching } = usageQuery;

watch(usageKeyword, () => {
  usagePage.value = 1;
});

const usageColumns: ProColumn[] = [
  { key: 'code', title: '编码', width: 130 },
  { key: 'name', title: '商品名称', minWidth: 160 },
  { key: 'spec', title: '规格', width: 120, format: (row) => String(row.spec ?? '') },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'usageStatus' },
];

// ---------------- 品牌合并 ----------------
const mergeSource = ref<BrandListRow | null>(null);
const mergeTargetId = ref<number | null>(null);
const mergeOpen = computed({
  get: () => mergeSource.value !== null,
  set: (v: boolean) => {
    if (!v) {
      mergeSource.value = null;
      mergeTargetId.value = null;
    }
  },
});

const { data: brandOptionsData } = useQuery({
  queryKey: ['master-data', 'brand', 'options'],
  queryFn: () => masterDataApi.brandOptions({}),
});

const mergeTargetOptions = computed(() =>
  (brandOptionsData.value?.list ?? [])
    // 只允许并入启用品牌：并入停用档会让一批商品挂到不可再选用的品牌上
    .filter((b) => b.id !== mergeSource.value?.id && b.status === BRAND_STATUS.ENABLED)
    .map((b) => ({ label: b.name, value: b.id, searchToken: b.searchToken })),
);

const { mutate: mergeMutate, isPending: merging } = useMutation({
  mutationFn: (input: { sourceId: number; targetId: number; sourceVersion: number }) =>
    masterDataApi.brandMerge(input),
  onSuccess: (r) => {
    toastSuccess(`已合并，迁移 ${r.movedProducts} 个商品`);
    mergeOpen.value = false;
    selectedKeys.value = [];
    refreshList();
  },
});

function openMerge(row: BrandListRow) {
  mergeSource.value = row;
  mergeTargetId.value = null;
}

function confirmMerge() {
  const source = mergeSource.value;
  if (!source) return;
  if (mergeTargetId.value == null) {
    toastWarning('请选择要合并到的目标品牌');
    return;
  }
  const target = brandOptionsData.value?.list.find((b) => b.id === mergeTargetId.value);
  dialog.warning({
    title: '品牌合并',
    content: `将「${source.name}」下的 ${source.productCount} 个商品改挂到「${target?.name ?? ''}」，随后删除「${source.name}」。该操作不可恢复，确认合并？`,
    positiveText: '确认合并',
    negativeText: '取消',
    onPositiveClick: () =>
      mergeMutate({
        sourceId: source.id,
        targetId: mergeTargetId.value as number,
        sourceVersion: source.version,
      }),
  });
}

// ---------------- 表格列 ----------------
const columns = computed<ProColumn[]>(() => [
  { key: 'name', title: '名称', minWidth: 160 },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
  { key: 'productCount', title: '商品数', width: 100, align: 'right', slot: 'productCount' },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  { key: 'createdAt', title: '创建时间', width: 170 },
  ...(canManage.value
    ? [
        {
          key: 'actions',
          title: '操作',
          width: 240,
          align: 'center' as const,
          fixed: 'right' as const,
          slot: 'actions',
        },
      ]
    : []),
]);
</script>

<template>
  <list-shell>
    <template #filter>
      <div class="flex flex-wrap items-center gap-3">
        <search-input
          v-model:value="keyword"
          placeholder="品牌名称 / 拼音 / 首字母"
          :search-button="false"
          style="width: 280px"
        />
        <n-checkbox
          :checked="hideDisabled"
          @update:checked="onHideDisabled"
        >
          隐藏停用品牌
        </n-checkbox>
      </div>
    </template>
    <template #toolbar>
      <template v-if="canManage">
        <n-button
          type="primary"
          @click="openCreate"
        >
          <template #icon>
            <ui-icon
              name="plus"
              :size="14"
            />
          </template>
          新增品牌
        </n-button>
        <n-dropdown
          trigger="hover"
          :options="BATCH_ACTIONS"
          :disabled="!selectedCount"
          @select="onBatchAction"
        >
          <n-button
            icon-placement="right"
            :disabled="!selectedCount"
            :loading="statusBatching || batchDeleting"
          >
            <template #icon>
              <ui-icon name="chevron-down" />
            </template>
            批量操作{{ selectedCount ? `（${selectedCount}）` : '' }}
          </n-button>
        </n-dropdown>
      </template>
    </template>
    <template #toolbar-right>
      <n-button @click="refreshList">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
    </template>

    <pro-table
      v-model:selected-keys="selectedKeys"
      v-model:page="page"
      v-model:page-size="pageSize"
      row-key="id"
      persistence-key="master-data.brand.list"
      caption="品牌列表"
      selectable
      remote
      :columns="columns"
      :data="listData?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
    >
      <template #status="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="(row as BrandListRow).status === BRAND_STATUS.ENABLED ? 'success' : undefined"
          :color="(row as BrandListRow).status === BRAND_STATUS.ENABLED ? undefined : DISABLED_TAG_COLOR"
        >
          {{ BRAND_STATUS_NAMES[(row as BrandListRow).status] }}
        </n-tag>
      </template>
      <template #productCount="{ row }">
        <n-button
          text
          size="small"
          :type="(row as BrandListRow).productCount > 0 ? 'primary' : 'default'"
          @click="openUsage(row as BrandListRow)"
        >
          {{ (row as BrandListRow).productCount }}
        </n-button>
      </template>
      <template #actions="{ row }">
        <span class="inline-flex gap-3">
          <n-button
            text
            type="primary"
            size="small"
            @click="openEdit(row as BrandListRow)"
          >
            编辑
          </n-button>
          <n-button
            text
            size="small"
            :disabled="saving"
            :type="(row as BrandListRow).status === BRAND_STATUS.DISABLED ? 'primary' : 'error'"
            @click="toggleStatus(row as BrandListRow)"
          >
            {{ (row as BrandListRow).status === BRAND_STATUS.DISABLED ? '启用' : '停用' }}
          </n-button>
          <n-button
            text
            type="primary"
            size="small"
            @click="openMerge(row as BrandListRow)"
          >
            合并
          </n-button>
          <n-popconfirm @positive-click="deleteMutate(row as BrandListRow)">
            删除后不可恢复，确认删除？
            <template #trigger>
              <n-button
                text
                type="error"
                size="small"
              >
                删除
              </n-button>
            </template>
          </n-popconfirm>
        </span>
      </template>
    </pro-table>

    <!-- 引用明细抽屉：点「商品数」打开，只读 -->
    <n-drawer
      v-model:show="usageOpen"
      width="680"
      placement="right"
    >
      <n-drawer-content
        :title="`${usageBrand?.name ?? ''} · 引用商品（${usageData?.total ?? 0}）`"
        closable
      >
        <div class="mb-3 shrink-0">
          <search-input
            v-model:value="usageKeyword"
            placeholder="编码 / 商品名称"
            :search-button="false"
            style="width: 280px"
          />
        </div>
        <pro-table
          v-model:page="usagePage"
          v-model:page-size="usagePageSize"
          class="min-h-0 flex-1"
          row-key="id"
          persistence-key="master-data.brand.usage"
          caption="品牌引用商品"
          remote
          :columns="usageColumns"
          :data="usageData?.list ?? []"
          :loading="usageFetching"
          :pagination="{ mode: 'remote', total: usageData?.total ?? 0 }"
        >
          <template #usageStatus="{ row }">
            <n-tag
              size="small"
              :bordered="false"
              :type="(row as { status: ProductStatus }).status === PRODUCT_STATUS.ENABLED ? 'success' : undefined"
              :color="(row as { status: ProductStatus }).status === PRODUCT_STATUS.ENABLED ? undefined : DISABLED_TAG_COLOR"
            >
              {{ PRODUCT_STATUS_NAMES[(row as { status: ProductStatus }).status] }}
            </n-tag>
          </template>
        </pro-table>
      </n-drawer-content>
    </n-drawer>

    <!-- 品牌合并弹窗：选目标 → 二次确认（不可恢复） -->
    <n-modal
      v-model:show="mergeOpen"
      preset="card"
      title="品牌合并"
      style="width: 460px"
    >
      <div class="flex flex-col gap-4">
        <div class="text-sm">
          源品牌：
          <span class="font-medium">{{ mergeSource?.name }}</span>
          <span class="text-weak">（{{ mergeSource?.productCount ?? 0 }} 个商品）</span>
        </div>
        <n-form
          label-placement="left"
          :label-width="76"
        >
          <n-form-item label="合并到">
            <n-select
              v-model:value="mergeTargetId"
              :options="mergeTargetOptions"
              :filter="filterBrandOption"
              placeholder="选择目标品牌"
              filterable
            />
          </n-form-item>
        </n-form>
        <div class="text-xs text-weak leading-relaxed">
          合并会把源品牌下所有商品改挂到目标品牌，然后删除源品牌。此前因「改名撞重名、删除撞引用」无法处理的同义品牌（如 小米 / Xiaomi）由此归一。
        </div>
      </div>
      <template #footer>
        <div class="flex justify-end gap-2">
          <n-button
            :disabled="merging"
            @click="mergeOpen = false"
          >
            取消
          </n-button>
          <n-button
            type="primary"
            :loading="merging"
            :disabled="!mergeTargetId"
            @click="confirmMerge"
          >
            确认合并
          </n-button>
        </div>
      </template>
    </n-modal>

    <!-- 新增 / 编辑弹窗 -->
    <n-modal
      v-model:show="modalOpen"
      preset="card"
      :title="editing?.id ? '编辑品牌' : '新增品牌'"
      style="width: 420px"
    >
      <n-form
        ref="formRef"
        :model="formModel"
        :rules="nameRules"
        label-placement="left"
        :label-width="60"
        :show-require-mark="false"
      >
        <n-form-item
          label="名称"
          path="name"
        >
          <n-input
            v-model:value="formModel.name"
            :maxlength="50"
          />
        </n-form-item>
        <n-form-item
          v-if="editing?.id"
          label="状态"
          path="status"
        >
          <n-radio-group v-model:value="formModel.status">
            <n-radio :value="BRAND_STATUS.ENABLED">
              启用
            </n-radio>
            <n-radio :value="BRAND_STATUS.DISABLED">
              停用
            </n-radio>
          </n-radio-group>
        </n-form-item>
        <n-form-item
          label="备注"
          path="remark"
        >
          <n-input
            v-model:value="formModel.remark"
            type="textarea"
            :rows="2"
            :maxlength="200"
          />
        </n-form-item>
      </n-form>
      <template #footer>
        <div class="flex justify-end gap-2">
          <n-button
            :disabled="saving"
            @click="modalOpen = false"
          >
            取消
          </n-button>
          <n-button
            type="primary"
            :loading="saving"
            @click="handleOk"
          >
            确认
          </n-button>
        </div>
      </template>
    </n-modal>
  </list-shell>
</template>
