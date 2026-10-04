<script setup lang="ts">
defineOptions({ name: 'SystemUser' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NPopconfirm, NSelect, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { USER_STATUS } from '@butler/api-contracts';
import type { UserDto } from '@butler/api-contracts';
import { systemApi } from '@/api/system';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { useAuthStore } from '@/store/auth';
import { toastSuccess } from '@/api/toast';
import UserEditModal from './UserEditModal.vue';
import type { UserEditTarget } from './UserEditModal.vue';
import UserResetPasswordModal from './UserResetPasswordModal.vue';

/** 用户管理（M1）：新增/编辑/重置密码/启停（本人不可停用） */
const queryClient = useQueryClient();
const store = useAuthStore();
const me = computed(() => store.user);

const search = reactive<{ username?: string; name?: string; status?: 'enabled' | 'disabled' }>({});
const editing = ref<UserEditTarget | null>(null); // null=关闭, id=0 表示新增
const resetTarget = ref<UserDto | null>(null);

// 查询条件在点"查询"时才并入 params（输入不即时触发请求）
const params = reactive<{
  page: number;
  pageSize: number;
  username?: string;
  name?: string;
  status?: 'enabled' | 'disabled';
}>({ page: 1, pageSize: 10 });

const listQuery = useQuery({
  queryKey: ['system', 'users', params],
  queryFn: () => systemApi.userList(params),
});
const { data: listData, isFetching } = listQuery;
const roleQuery = useQuery({
  queryKey: ['system', 'roleOptions'],
  queryFn: () => systemApi.roleOptions(),
});

const { mutate: toggleMutate } = useMutation({
  mutationFn: (id: number) => systemApi.userToggleStatus({ id }),
  onSuccess: () => {
    toastSuccess('操作成功');
    refresh();
  },
});

function refresh() {
  void queryClient.invalidateQueries({ queryKey: ['system', 'users'] });
}

function submitSearch() {
  Object.assign(params, { page: 1, ...search });
}

const roleOptions = computed(() =>
  (roleQuery.data.value?.list ?? []).map((r) => ({ value: r.id, label: r.name })),
);

const columns = computed<DataTableColumn<UserDto>[]>(() => [
  { field: 'username', headerName: '用户名', width: 120 },
  { field: 'name', headerName: '姓名', width: 120 },
  { field: 'roleName', headerName: '角色', width: 100 },
  {
    field: 'status',
    headerName: '状态',
    width: 90,
    cellRenderer: cellRendererFn<UserDto, UserDto['status']>((p) =>
      p.value === USER_STATUS.ENABLED
        ? h(NTag, { type: 'success' }, () => '启用')
        : h(NTag, { type: 'error' }, () => '停用'),
    ),
  },
  {
    field: 'lastLoginAt',
    headerName: '最近登录',
    width: 170,
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'remark', headerName: '备注', flex: 1, minWidth: 120, tooltipField: 'remark' },
  {
    colId: 'actions',
    headerName: '操作',
    width: 210,
    pinned: 'right',
    cellRenderer: cellRendererFn<UserDto, unknown>((p) => {
      const record = p.data;
      if (!record) return h('span');
      const buttons: ReturnType<typeof h>[] = [
        h(
          NButton,
          {
            text: true,
            type: 'primary',
            size: 'small',
            onClick: () =>
              (editing.value = {
                id: record.id,
                username: record.username,
                name: record.name,
                roleId: record.roleId,
                remark: record.remark ?? undefined,
              }),
          },
          () => '编辑',
        ),
        h(
          NButton,
          { text: true, type: 'primary', size: 'small', onClick: () => (resetTarget.value = record) },
          () => '重置密码',
        ),
      ];
      if (record.id !== me.value?.id) {
        if (record.status === USER_STATUS.ENABLED) {
          buttons.push(
            h(
              NPopconfirm,
              { onPositiveClick: () => toggleMutate(record.id) },
              {
                default: () => '停用后该账号将无法登录，确认停用？',
                trigger: () => h(NButton, { text: true, type: 'error', size: 'small' }, () => '停用'),
              },
            ),
          );
        } else {
          buttons.push(
            h(
              NPopconfirm,
              { onPositiveClick: () => toggleMutate(record.id) },
              {
                default: () => '确认恢复启用该账号？',
                trigger: () => h(NButton, { text: true, type: 'primary', size: 'small' }, () => '启用'),
              },
            ),
          );
        }
      }
      return h('span', { style: { display: 'inline-flex', gap: '4px' } }, buttons);
    }),
  },
]);

function onCreateUser() {
  editing.value = { id: 0, username: '', name: '', roleId: roleOptions.value[0]?.value ?? 0 };
}
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      用户管理
    </h4>
    <div style="margin-bottom: 16px; display: flex; gap: 8px; flex-wrap: wrap">
      <search-input
        v-model:value="search.username"
        :search-button="false"
        placeholder="用户名"
        style="width: 160px"
      />
      <search-input
        v-model:value="search.name"
        :search-button="false"
        placeholder="姓名"
        style="width: 160px"
      />
      <n-select
        v-model:value="search.status"
        placeholder="状态"
        style="width: 120px"
        clearable
        :options="[
          { value: USER_STATUS.ENABLED, label: '启用' },
          { value: USER_STATUS.DISABLED, label: '停用' },
        ]"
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
      <n-button
        type="primary"
        @click="onCreateUser"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        新增用户
      </n-button>
    </div>

    <data-table
      row-key="id"
      persistence-key="system.user"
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

    <user-edit-modal
      :editing="editing"
      @close="editing = null"
    />
    <user-reset-password-modal
      :target="resetTarget"
      @close="resetTarget = null"
    />
  </list-shell>
</template>
