<script setup lang="ts">
import { NFormItem, NInput, type FormItemRule } from 'naive-ui';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { UserDto } from '@butler/api-contracts';
import { systemApi } from '@/api/system';
import ModalForm from '@/components/ui/ModalForm.vue';
import { toastSuccess } from '@/api/toast';
defineOptions({ name: 'UserResetPasswordModal' });

/** 重置密码弹窗：重置后用户下次登录须修改密码 */
const props = defineProps<{ target: UserDto | null }>();
const emit = defineEmits<{ close: [] }>();

const queryClient = useQueryClient();
const newPassword = ref('');

// 重置密码弹窗：不清理会残留上一次输入的密码（校验态由 ModalForm 打开时复位）
watch(
  () => props.target,
  (target) => {
    if (!target) return;
    newPassword.value = '';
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

async function handleOk(): Promise<void> {
  if (!props.target) return;
  try {
    await resetAsync({ id: props.target.id, newPassword: newPassword.value });
  } catch {
    // 业务错误已由拦截器统一提示
  }
}
</script>

<template>
  <modal-form
    :show="!!target"
    :title="`重置密码：${target?.username ?? ''}`"
    :width="420"
    :label-width="64"
    :model="{ newPassword }"
    :loading="submitting"
    @update:show="(v: boolean) => !v && emit('close')"
    @confirm="handleOk"
  >
    <p style="color: var(--bp-warning); margin: 0 0 12px">
      重置后用户下次登录须修改密码。
    </p>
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
  </modal-form>
</template>
