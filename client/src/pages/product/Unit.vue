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
} from 'naive-ui';
import {
  UNIT_NAME_MAX,
  UNIT_STATUS,
  UNIT_STATUS_NAMES,
  ERR,
  type UnitListRow,
  type UnitUpdateDto,
} from '@butler/api-contracts';
import { dictionariesApi } from '@/api/dictionaries';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import ListShell from '@/components/shells/ListShell.vue';
import { buildUnitPatch } from '@/utils/unit-patch';
import { tagDisabled } from '@/styles/tokens';
import { useDictionaryStatusPage } from './use-dictionary-status-page';

const DISABLED_TAG_COLOR = tagDisabled;

const dic = useDictionaryStatusPage({
  domain: 'unit',
  noun: '单位',
  nameMax: UNIT_NAME_MAX,
  enabled: UNIT_STATUS.ENABLED,
  disabled: UNIT_STATUS.DISABLED,
  statusNames: UNIT_STATUS_NAMES,
  versionConflictCode: ERR.DICTIONARY.UNIT_VERSION_CONFLICT,
  notFoundCode: ERR.DICTIONARY.UNIT_NOT_FOUND,
  list: dictionariesApi.unitList,
  create: dictionariesApi.unitCreate,
  update: dictionariesApi.unitUpdate,
  remove: dictionariesApi.unitDelete,
  batchStatus: dictionariesApi.unitBatchStatus,
  batchDelete: dictionariesApi.unitBatchDelete,
  detail: dictionariesApi.unitDetail,
  baselineOf: (e) => ({ name: e.name, status: e.status ?? UNIT_STATUS.ENABLED }),
  buildPatch: (baseline, form) => buildUnitPatch(baseline, { name: form.name, status: form.status }),
  createBody: ({ name }) => ({ name }),
  updateBody: (id, version, patch): UnitUpdateDto => ({ id, version, ...patch }),
});

const {
  keyword,
  hideDisabled,
  onHideDisabled,
  page,
  pageSize,
  listData,
  isFetching,
  refreshList,
  selectedKeys,
  selectedCount,
  batchActions: BATCH_ACTIONS,
  onBatchAction,
  statusBatching,
  batchDeleting,
  editing,
  modalOpen,
  formRef,
  formModel,
  nameRules,
  openCreate,
  openEdit,
  saving,
  handleOk,
  toggleStatus,
  confirmDelete,
} = dic;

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
