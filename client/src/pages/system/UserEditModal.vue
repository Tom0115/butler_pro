<script lang="ts">
export interface UserEditTarget {
  /** 0 = 新增 */
  id: number;
  username: string;
  name: string;
  roleId: number;
  remark?: string;
}
</script>

<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput, NModal, NSelect, type FormInst, type FormItemRule } from 'naive-ui';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { systemApi } from '@/api/system';
import { toastSuccess } from '@/api/toast';
defineOptions({ name: 'UserEditModal' });

/** 新增/编辑用户弹窗（编辑不改用户名、无密码项） */
const props = defineProps<{ editing: UserEditTarget | null }>();
const emit = defineEmits<{ close: [] }>();

const queryClient = useQueryClient();
const formRef = ref<FormInst | null>(null);
const submitting = ref(false);

const roleQuery = useQuery({
  queryKey: ['system', 'roleOptions'],
  queryFn: () => systemApi.roleOptions(),
});
const roleOptions = computed(
  () => (roleQuery.data.value?.list ?? []).map((r) => ({ value: r.id, label: r.name })),
);

const formModel = reactive<{ username: string; name: string; password: string; roleId: number | null; remark: string }>({
  username: '',
  name: '',
  password: '',
  roleId: null,
  remark: '',
});

// 打开时清残留再灌值（防回显串值，见 3b308db 提交教训）
watch(
  () => props.editing,
  (editing) => {
    if (!editing) return;
    formModel.username = editing.username;
    formModel.name = editing.name;
    formModel.password = '';
    formModel.roleId = editing.roleId;
    formModel.remark = editing.remark ?? '';
    formRef.value?.restoreValidation();
  },
  { immediate: true },
);

const usernameRules: FormItemRule[] = [
  { required: true, message: '请输入用户名', trigger: 'blur' },
  { min: 2, message: '用户名至少 2 位', trigger: 'blur' },
];
const nameRule: FormItemRule = { required: true, message: '请输入姓名', trigger: 'blur' };
const passwordRules: FormItemRule[] = [
  { required: true, message: '请输入初始密码', trigger: 'blur' },
  { min: 6, message: '密码至少 6 位', trigger: 'blur' },
];
const roleRule: FormItemRule = { required: true, type: 'number', message: '请选择角色', trigger: 'change' };

async function handleOk(): Promise<boolean> {
  if (!props.editing) return false;
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  submitting.value = true;
  try {
    if (props.editing.id) {
      await systemApi.userUpdate({
        id: props.editing.id,
        name: formModel.name,
        roleId: formModel.roleId!,
        remark: formModel.remark || undefined,
      });
      toastSuccess('保存成功');
    } else {
      await systemApi.userCreate({
        username: formModel.username,
        name: formModel.name,
        password: formModel.password,
        roleId: formModel.roleId!,
        remark: formModel.remark || undefined,
      });
      toastSuccess('新增用户成功');
    }
    emit('close');
    void queryClient.invalidateQueries({ queryKey: ['system', 'users'] });
    return true;
  } catch {
    return false; // 业务错误已由拦截器统一提示
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <n-modal
    :show="!!editing"
    preset="card"
    :title="editing?.id ? `编辑用户：${editing.username}` : '新增用户'"
    style="width: 460px"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-form
      ref="formRef"
      :model="formModel"
      label-placement="left"
      :label-width="76"
      :show-require-mark="true"
    >
      <n-form-item
        v-if="editing?.id"
        label="用户名"
      >
        <n-input
          :value="editing.username"
          disabled
        />
      </n-form-item>
      <n-form-item
        v-else
        label="用户名"
        path="username"
        :rule="usernameRules"
      >
        <n-input
          v-model:value="formModel.username"
          placeholder="登录账号"
        />
      </n-form-item>
      <n-form-item
        label="姓名"
        path="name"
        :rule="nameRule"
      >
        <n-input v-model:value="formModel.name" />
      </n-form-item>
      <n-form-item
        v-if="!editing?.id"
        label="初始密码"
        path="password"
        :rule="passwordRules"
      >
        <n-input
          v-model:value="formModel.password"
          type="password"
          show-password-on="click"
        />
      </n-form-item>
      <n-form-item
        label="角色"
        path="roleId"
        :rule="roleRule"
      >
        <n-select
          v-model:value="formModel.roleId"
          :options="roleOptions"
          placeholder="选择角色"
        />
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
      <div class="flex justify-end gap-[8px]">
        <n-button
          :disabled="submitting"
          @click="emit('close')"
        >
          取消
        </n-button>
        <n-button
          type="primary"
          :loading="submitting"
          @click="handleOk"
        >
          确认
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
