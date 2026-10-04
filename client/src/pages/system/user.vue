<script setup lang="ts">
defineOptions({ name: 'SystemUser' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NPopconfirm, NSelect, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { USER_STATUS, type UserDto } from '@butler/api-contracts';
import { systemApi } from '@/api/system';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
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

const columns = computed<ProColumn[]>(() => [
  { key: 'username', title: '用户名', width: 120 },
  { key: 'name', title: '姓名', width: 120 },
  { key: 'roleName', title: '角色', width: 100 },
  { key: 'status', title: '状态', width: 90, align: 'center', slot: 'status' },
  { key: 'lastLoginAt', title: '最近登录', width: 170, format: (row) => String(row.lastLoginAt ?? '') },
  { key: 'remark', title: '备注', minWidth: 120 },
  { key: 'actions', title: '操作', width: 210, align: 'center', fixed: 'right', slot: 'actions' },
]);

function onCreateUser() {
  editing.value = { id: 0, username: '', name: '', roleId: roleOptions.value[0]?.value ?? 0 };
}

// slot 行取值（ProRow → UserDto 一次收窄供模板消费）
function asUser(row: ProRow): UserDto {
  return row as UserDto;
}
</script>

<template>
  <list-shell
    title="用户管理"
    description="账号启停与角色分配（本人不可停用）"
  >
    <template #actions>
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
    </template>
    <template #filter>
      <div class="flex flex-wrap items-center gap-[8px]">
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
      </div>
    </template>

    <pro-table
      v-model:page="params.page"
      v-model:page-size="params.pageSize"
      row-key="id"
      persistence-key="system.user"
      caption="用户列表"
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
          :type="asUser(row).status === USER_STATUS.ENABLED ? 'success' : 'error'"
        >
          {{ asUser(row).status === USER_STATUS.ENABLED ? '启用' : '停用' }}
        </n-tag>
      </template>
      <template #actions="{ row }">
        <span class="inline-flex gap-[8px]">
          <n-button
            text
            type="primary"
            size="small"
            @click="
              editing = {
                id: asUser(row).id,
                username: asUser(row).username,
                name: asUser(row).name,
                roleId: asUser(row).roleId,
                remark: asUser(row).remark ?? undefined,
              }
            "
          >
            编辑
          </n-button>
          <n-button
            text
            type="primary"
            size="small"
            @click="resetTarget = asUser(row)"
          >
            重置密码
          </n-button>
          <!-- 本人不可停用/启用（后端同口径拦截，前端直接不渲染） -->
          <n-popconfirm
            v-if="asUser(row).id !== me?.id && asUser(row).status === USER_STATUS.ENABLED"
            @positive-click="toggleMutate(asUser(row).id)"
          >
            停用后该账号将无法登录，确认停用？
            <template #trigger>
              <n-button
                text
                type="error"
                size="small"
              >
                停用
              </n-button>
            </template>
          </n-popconfirm>
          <n-popconfirm
            v-else-if="asUser(row).id !== me?.id"
            @positive-click="toggleMutate(asUser(row).id)"
          >
            确认恢复启用该账号？
            <template #trigger>
              <n-button
                text
                type="primary"
                size="small"
              >
                启用
              </n-button>
            </template>
          </n-popconfirm>
        </span>
      </template>
    </pro-table>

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
