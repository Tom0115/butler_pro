<script setup lang="ts">
defineOptions({ name: 'ProductUnit' });
import {
  NButton,
  NCheckbox,
  NDropdown,
  NForm,
  NFormItem,
  NInput,
  NModal,
  NPopconfirm,
  NRadio,
  NRadioGroup,
  NTag,
  type DropdownOption,
  type FormInst,
  type FormRules,
} from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  UNIT_NAME_MAX,
  UNIT_STATUS,
  UNIT_STATUS_NAMES,
  ERR,
  type UnitListRow,
  type UnitStatus,
} from '@butler/api-contracts';
import { dictionariesApi } from '@/api/dictionaries';
import type { RequestError } from '@/api/client';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import ListShell from '@/components/shells/ListShell.vue';
import { usePagination } from '@/composables/use-pagination';
import { useDebounced } from '@/composables/use-debounced';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import { formatBatchSkipped, summarizeBatchStatus } from '@/utils/batch-skip';
import { buildUnitPatch, type UnitBaseline, type UnitPatch } from '@/utils/unit-patch';
import { tagDisabled } from '@/styles/tokens';

const DISABLED_TAG_COLOR = tagDisabled;

const queryClient = useQueryClient();

const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const hideDisabled = ref(true);
const { page, pageSize, setPage, clampTo } = usePagination();

watch(debouncedKeyword, () => setPage(1));

function onHideDisabled(v: boolean) {
  hideDisabled.value = v;
  setPage(1);
}

const listQuery = useQuery({
  queryKey: ['dictionaries', 'unit', 'list', debouncedKeyword, hideDisabled, page, pageSize],
  queryFn: () =>
    dictionariesApi.unitList({
      keyword: debouncedKeyword.value || undefined,
      status: hideDisabled.value ? UNIT_STATUS.ENABLED : undefined,
      page: page.value,
      pageSize: pageSize.value,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching } = listQuery;

watch(
  () => listData.value?.total,
  (t) => clampTo(t),
);

function refreshList() {
  void queryClient.invalidateQueries({ queryKey: ['dictionaries', 'unit'] });
  // 商品列表的单位列、库存列表都是联表取值：单位改名/启停后必须让这些页签重拉，
  // 否则 keep-alive 页签会一直显示旧名字（refetchOnWindowFocus 已关，不会自愈）
  void queryClient.invalidateQueries({ queryKey: ['product'] });
  void queryClient.invalidateQueries({ queryKey: ['inventory'] });
}

interface UnitEditShape {
  id: string;
  name: string;
  status?: UnitStatus;
  version?: number;
}

const editing = ref<UnitEditShape | null>(null);
const formRef = ref<FormInst | null>(null);
const formModel = reactive<{ name: string; status: UnitStatus }>({
  name: '',
  status: UNIT_STATUS.ENABLED,
});

const nameRules = computed<FormRules>(() => ({
  name: [
    { required: true, whitespace: true, message: '请输入单位名称', trigger: ['input', 'blur'] },
    { max: UNIT_NAME_MAX, message: `名称最长 ${UNIT_NAME_MAX} 个字符`, trigger: ['input', 'blur'] },
  ],
}));

const baseline = ref<UnitBaseline | null>(null);

watch(editing, (e) => {
  if (!e) return;
  formModel.name = e.name;
  formModel.status = e.status ?? UNIT_STATUS.ENABLED;
  formRef.value?.restoreValidation();
  baseline.value = e.id
    ? { name: e.name, status: e.status ?? UNIT_STATUS.ENABLED }
    : null;
});

const modalOpen = computed({
  get: () => !!editing.value,
  set: (v: boolean) => {
    if (!v) editing.value = null;
  },
});

function openCreate() {
  editing.value = { id: '', name: '' };
}
function openEdit(row: UnitListRow) {
  editing.value = {
    id: row.id,
    name: row.name,
    status: row.status,
    version: row.version,
  };
}

const statusToggleId = ref<string | null>(null);

const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: (values: {
    id: string;
    patch: UnitPatch;
    version?: number;
    presentFailure?: (err: RequestError) => boolean;
  }) => {
    const opts: { presentFailure?: (err: RequestError) => boolean } = {};
    if (values.presentFailure) opts.presentFailure = values.presentFailure;
    return values.id
      ? dictionariesApi.unitUpdate(
          { id: values.id, version: values.version ?? 0, ...values.patch },
          opts,
        )
      : dictionariesApi.unitCreate({ name: values.patch.name ?? '' }, opts);
  },
  onSuccess: (_saved, values) => {
    const toggling = statusToggleId.value === values.id;
    toastSuccess(
      toggling
        ? values.patch.status === UNIT_STATUS.DISABLED
          ? '已停用单位'
          : '已启用单位'
        : '保存成功',
    );
    editing.value = null;
    if (!values.id) setPage(1);
    refreshList();
  },
  onSettled: () => {
    statusToggleId.value = null;
  },
});

async function handleOk(): Promise<boolean> {
  if (!editing.value) return false;
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  const id = editing.value.id;

  let patch: UnitPatch;
  if (!id || baseline.value == null) {
    patch = { name: formModel.name };
  } else {
    const diff = buildUnitPatch(baseline.value, {
      name: formModel.name,
      status: formModel.status,
    });
    if (!diff.changed) {
      editing.value = null;
      toastSuccess('没有需要保存的改动');
      return true;
    }
    patch = diff.patch;
  }

  try {
    await saveAsync({
      id,
      patch,
      ...(id ? { version: editing.value.version } : {}),
      presentFailure: (err) => presentSaveFailure(err, { id, patch }),
    });
    return true;
  } catch {
    return false;
  }
}

function presentSaveFailure(err: RequestError, ctx: { id: string; patch: UnitPatch }): boolean {
  if (err.code !== ERR.PRODUCT.UNIT_VERSION_CONFLICT) return false;
  if (!ctx.id) return false;
  showVersionConflict(ctx, err);
  return true;
}

function showVersionConflict(ctx: { id: string; patch: UnitPatch }, err: RequestError): void {
  const details = err.details as { currentVersion?: unknown } | undefined;
  const currentVersion =
    typeof details?.currentVersion === 'number' ? details.currentVersion : null;
  dialog.warning({
    title: '这个单位刚被其他人改过',
    content:
      '为避免覆盖他人的改动，本次修改没有保存。你可以保留当前填写的内容、用最新版本号重新保存；也可以放弃本次修改、重新加载最新档案。',
    positiveText: '保留我的修改',
    negativeText: '重新加载最新数据',
    onPositiveClick: async () => {
      if (currentVersion == null) {
        toastWarning('没能取到最新版本号，本次修改仍未保存，请刷新页面后重试');
        return;
      }
      try {
        await saveAsync({
          id: ctx.id,
          patch: ctx.patch,
          version: currentVersion,
          presentFailure: (e) => presentSaveFailure(e, ctx),
        });
      } catch {
        toastWarning('仍未保存成功，请稍后重试');
      }
    },
    onNegativeClick: async () => {
      try {
        const fresh = await dictionariesApi.unitDetail({ id: ctx.id });
        editing.value = {
          id: fresh.id,
          name: fresh.name,
          status: fresh.status,
          version: fresh.version,
        };
        toastWarning('已加载服务端最新内容，请确认后再保存');
      } catch (e) {
        editing.value = null;
        toastWarning(
          (e as RequestError).code === ERR.PRODUCT.UNIT_NOT_FOUND
            ? '这个单位已被删除，已关闭编辑窗口'
            : '没能取到最新内容，已关闭编辑窗口，请刷新列表后重试',
        );
      }
    },
  });
}

function toggleStatus(row: UnitListRow) {
  if (saving.value) return;
  statusToggleId.value = row.id;
  void saveAsync({
    id: row.id,
    patch: {
      status: row.status === UNIT_STATUS.ENABLED ? UNIT_STATUS.DISABLED : UNIT_STATUS.ENABLED,
    },
    version: row.version,
    presentFailure: (err) => {
      if (err.code !== ERR.PRODUCT.UNIT_VERSION_CONFLICT) return false;
      refreshList();
      toastWarning('这个单位刚被其他人改过，列表已刷新，请确认后再操作');
      return true;
    },
  }).catch(() => undefined);
}

const { mutate: deleteMutate } = useMutation({
  mutationFn: (input: { row: UnitListRow }) =>
    dictionariesApi.unitDelete({ id: input.row.id, version: input.row.version }),
  onSuccess: () => {
    toastSuccess('删除成功');
    selectedKeys.value = [];
    refreshList();
  },
});

function confirmDelete(row: UnitListRow) {
  deleteMutate({ row });
}

const selectedKeys = ref<string[]>([]);
const selectedCount = computed(() => selectedKeys.value.length);

watch([debouncedKeyword, hideDisabled, page, pageSize], () => {
  selectedKeys.value = [];
});

const BATCH_ACTIONS: DropdownOption[] = [
  { label: '批量启用', key: 'enable' },
  { label: '批量停用', key: 'disable' },
  { label: '批量删除', key: 'delete' },
];

const { mutate: batchStatusMutate, isPending: statusBatching } = useMutation({
  mutationFn: (input: { ids: string[]; status: UnitStatus }) =>
    dictionariesApi.unitBatchStatus({ ids: input.ids, status: input.status }),
  onSuccess: (r, input) => {
    const label = UNIT_STATUS_NAMES[input.status];
    const { updated, missing } = summarizeBatchStatus(r);
    if (updated === 0 && missing === 0) {
      toastSuccess(`所选单位均已是${label}状态，无需变更`);
    } else if (updated === 0) {
      toastSuccess(`所选 ${missing} 个单位已不存在（可能刚被他人删除），请刷新列表`);
    } else {
      const base =
        input.status === UNIT_STATUS.ENABLED
          ? `已启用 ${updated} 个单位`
          : `已停用 ${updated} 个单位（退出新建商品候选，历史商品不受影响）`;
      toastSuccess(missing > 0 ? `${base}；${missing} 个已不存在` : base);
    }
    selectedKeys.value = [];
    refreshList();
  },
});

const { mutate: batchDeleteMutate, isPending: batchDeleting } = useMutation({
  mutationFn: (input: { ids: string[] }) =>
    dictionariesApi.unitBatchDelete({ ids: input.ids }),
  onSuccess: (r) => {
    if (r.deleted) toastSuccess(`已删除 ${r.deleted} 个单位`);
    if (r.skipped.length) {
      toastWarning(`${formatBatchSkipped(r.skipped)}，未删除`);
    }
    if (!r.deleted && !r.skipped.length) {
      toastWarning('没有可删除的单位（可能已被他人删除，请刷新）');
    }
    selectedKeys.value = [];
    refreshList();
  },
});

function confirmBatchDelete(ids: string[]) {
  dialog.warning({
    title: '批量删除单位',
    content: `确定删除已选的 ${ids.length} 个单位？已被商品引用的单位会被跳过。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => {
      batchDeleteMutate({ ids });
    },
  });
}

function onBatchAction(key: string | number) {
  if (!selectedKeys.value.length) {
    toastWarning('请先勾选单位');
    return;
  }
  const ids = selectedKeys.value.map(String);
  if (key === 'enable' || key === 'disable') {
    const status = key === 'enable' ? UNIT_STATUS.ENABLED : UNIT_STATUS.DISABLED;
    batchStatusMutate({ ids, status });
  }
  if (key === 'delete') confirmBatchDelete(ids);
}

const columns = computed<ProColumn[]>(() => [
  { key: 'name', title: '名称', minWidth: 160 },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
  { key: 'createdAt', title: '创建时间', width: 170 },
  {
    key: 'actions',
    title: '操作',
    width: 240,
    align: 'center',
    fixed: 'right',
    slot: 'actions',
  },
]);
</script>

<template>
  <list-shell>
    <template #filter>
      <div class="flex flex-wrap items-center gap-3">
        <search-input
          v-model:value="keyword"
          placeholder="单位名称"
          :search-button="false"
          style="width: 280px"
        />
        <n-checkbox
          :checked="hideDisabled"
          @update:checked="onHideDisabled"
        >
          隐藏停用单位
        </n-checkbox>
      </div>
    </template>
    <template #toolbar>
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
        新增单位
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
      persistence-key="dictionaries.unit.list"
      caption="单位列表"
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
          :type="(row as UnitListRow).status === UNIT_STATUS.ENABLED ? 'success' : undefined"
          :color="(row as UnitListRow).status === UNIT_STATUS.ENABLED ? undefined : DISABLED_TAG_COLOR"
        >
          {{ UNIT_STATUS_NAMES[(row as UnitListRow).status] }}
        </n-tag>
      </template>
      <template #actions="{ row }">
        <span class="inline-flex gap-3">
          <n-button
            text
            type="primary"
            size="small"
            @click="openEdit(row as UnitListRow)"
          >
            编辑
          </n-button>
          <n-button
            text
            size="small"
            :disabled="saving"
            :type="(row as UnitListRow).status === UNIT_STATUS.DISABLED ? 'primary' : 'error'"
            @click="toggleStatus(row as UnitListRow)"
          >
            {{ UNIT_STATUS_NAMES[(row as UnitListRow).status === UNIT_STATUS.DISABLED ? UNIT_STATUS.ENABLED : UNIT_STATUS.DISABLED] }}
          </n-button>
          <n-popconfirm @positive-click="confirmDelete(row as UnitListRow)">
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

    <n-modal
      v-model:show="modalOpen"
      preset="card"
      :title="editing?.id ? '编辑单位' : '新增单位'"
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
            :maxlength="UNIT_NAME_MAX"
          />
        </n-form-item>
        <n-form-item
          v-if="editing?.id"
          label="状态"
          path="status"
        >
          <n-radio-group v-model:value="formModel.status">
            <n-radio :value="UNIT_STATUS.ENABLED">
              启用
            </n-radio>
            <n-radio :value="UNIT_STATUS.DISABLED">
              停用
            </n-radio>
          </n-radio-group>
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
