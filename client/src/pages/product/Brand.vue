<script setup lang="ts">
defineOptions({ name: 'ProductBrand' });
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
  BRAND_NAME_MAX,
  BRAND_STATUS,
  BRAND_STATUS_NAMES,
  ERR,
  TEXT_LIMITS,
  type BrandListRow,
  type BrandUpdateDto,
} from '@butler/api-contracts';
import { dictionariesApi } from '@/api/dictionaries';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import ListShell from '@/components/shells/ListShell.vue';
import { buildBrandPatch } from '@/utils/brand-patch';
import { tagDisabled } from '@/styles/tokens';
import { useDictionaryStatusPage } from './use-dictionary-status-page';

/**
 * 品牌管理（2026-10-28 从共享 DictionaryPage 拆出为独立页；2026-11-26 脚本层重新收敛进
 * use-dictionary-status-page，模板保持显式——当年外壳的行为级隐患在「共享保存路径」，
 * 如今差量 patch 构造（buildBrandPatch）仍是本页注入，外壳教训不随收敛回归）
 */

const DISABLED_TAG_COLOR = tagDisabled;

const dic = useDictionaryStatusPage({
  domain: 'brand',
  noun: '品牌',
  nameMax: BRAND_NAME_MAX,
  enabled: BRAND_STATUS.ENABLED,
  disabled: BRAND_STATUS.DISABLED,
  statusNames: BRAND_STATUS_NAMES,
  versionConflictCode: ERR.DICTIONARY.BRAND_VERSION_CONFLICT,
  notFoundCode: ERR.DICTIONARY.BRAND_NOT_FOUND,
  list: dictionariesApi.brandList,
  create: dictionariesApi.brandCreate,
  update: dictionariesApi.brandUpdate,
  remove: dictionariesApi.brandDelete,
  batchStatus: dictionariesApi.brandBatchStatus,
  batchDelete: dictionariesApi.brandBatchDelete,
  detail: dictionariesApi.brandDetail,
  baselineOf: (e) => ({
    name: e.name,
    remark: e.remark ?? null,
    status: e.status ?? BRAND_STATUS.ENABLED,
  }),
  buildPatch: (baseline, form) => buildBrandPatch(baseline, form),
  createBody: ({ name, remark }) => ({ name, remark: remark === '' ? null : remark }),
  updateBody: (id, version, patch): BrandUpdateDto => ({ id, version, ...patch }),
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
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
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
      persistence-key="dictionaries.brand.list"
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
            {{ BRAND_STATUS_NAMES[(row as BrandListRow).status === BRAND_STATUS.DISABLED ? BRAND_STATUS.ENABLED : BRAND_STATUS.DISABLED] }}
          </n-button>
          <n-popconfirm @positive-click="confirmDelete(row as BrandListRow)">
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
            :maxlength="BRAND_NAME_MAX"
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
            :maxlength="TEXT_LIMITS.remark"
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
