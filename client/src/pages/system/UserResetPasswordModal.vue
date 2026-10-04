<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput, NModal, type FormInst, type FormItemRule } from 'naive-ui';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { UserDto } from '@butler/api-contracts';
import { systemApi } from '@/api/system';
import { toastSuccess } from '@/api/toast';
defineOptions({ name: 'UserResetPasswordModal' });

/** 重置密码弹窗：重置后用户下次登录须修改密码 */
const props = defineProps<{ target: UserDto | null }>();
const emit = defineEmits<{ close: [] }>();

const queryClient = useQueryClient();
const formRef = ref<FormInst | null>(null);
const newPassword = ref('');

// 重置密码弹窗：不清理会残留上一次输入的密码
watch(
  () => props.target,
  (target) => {
    if (!target) return;
    newPassword.value = '';
    formRef.value?.restoreValidation();
  },
  { immediate: true },
);

const passwordRules: FormItemRule[] = [
  { required: true, message: '请输入新密码', trigger: 'blur' },
  { min: 6, message: '密码至少 6 位', trigger: 'blur' },
];

const { mutateAsync: resetAsync, isPending: submitting } = useMutation({
  mutationFn: (args: { id: number; newPassword: string }) => systemApi.userResetPassword(args),
  onSuccess: () => {
    toastSuccess('密码已重置，用户下次登录须修改');
    emit('close');
    void queryClient.invalidateQueries({ queryKey: ['system', 'users'] });
  },
});

async function handleOk(): Promise<boolean> {
  if (!props.target) return false;
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  try {
    await resetAsync({ id: props.target.id, newPassword: newPassword.value });
    return true;
  } catch {
    return false;
  }
}
</script>

<template>
  <n-modal
    :show="!!target"
    preset="card"
    :title="`重置密码：${target?.username ?? ''}`"
    style="width: 420px"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <p style="color: var(--bp-warning); margin: 0 0 12px">
      重置后用户下次登录须修改密码。
    </p>
    <n-form
      ref="formRef"
      :model="{ newPassword }"
      label-placement="left"
      :label-width="64"
      :show-require-mark="true"
    >
      <n-form-item
        label="新密码"
        path="newPassword"
        :rule="passwordRules"
      >
        <n-input
          v-model:value="newPassword"
          type="password"
          show-password-on="click"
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
