<template>
  <n-modal
    :show="show"
    preset="card"
    title="修改密码"
    :style="{ width: 'min(420px, calc(100vw - 32px))' }"
    :mask-closable="!submitting"
    :close-on-esc="!submitting"
    :closable="!submitting"
    @update:show="handleShowUpdate"
  >
    <n-form
      ref="formRef"
      :model="form"
      :rules="rules"
      label-placement="top"
      :disabled="submitting"
    >
      <n-form-item
        label="原密码"
        path="oldPassword"
        :validation-status="fieldErrors.oldPassword ? 'error' : undefined"
        :feedback="fieldErrors.oldPassword"
      >
        <n-input
          ref="oldPasswordInputRef"
          v-model:value="form.oldPassword"
          type="password"
          show-password-on="click"
          placeholder="请输入原密码"
          :input-props="{ autocomplete: 'current-password', name: 'oldPassword' }"
        />
      </n-form-item>
      <n-form-item
        label="新密码"
        path="newPassword"
        :validation-status="fieldErrors.newPassword ? 'error' : undefined"
        :feedback="fieldErrors.newPassword"
      >
        <n-input
          v-model:value="form.newPassword"
          type="password"
          show-password-on="click"
          placeholder="请输入新密码"
          :input-props="{ autocomplete: 'new-password', name: 'newPassword' }"
        />
      </n-form-item>
      <n-form-item
        label="确认新密码"
        path="confirmPassword"
        :validation-status="fieldErrors.confirmPassword ? 'error' : undefined"
        :feedback="fieldErrors.confirmPassword"
      >
        <n-input
          v-model:value="form.confirmPassword"
          type="password"
          show-password-on="click"
          placeholder="请再次输入新密码"
          :input-props="{ autocomplete: 'new-password', name: 'confirmPassword' }"
          @keydown.enter.prevent="onSubmit"
        />
      </n-form-item>
      <app-alert
        v-if="formError"
        type="error"
      >
        {{ formError }}
      </app-alert>
    </n-form>
    <div class="mt-6 flex justify-end gap-2">
      <n-button
        :disabled="submitting"
        @click="close"
      >
        取消
      </n-button>
      <n-button
        type="primary"
        :loading="submitting"
        :disabled="submitting"
        @click="onSubmit"
      >
        保存
      </n-button>
    </div>
  </n-modal>
</template>

<script setup lang="ts">
import { nextTick, reactive, ref, watch } from 'vue';
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NModal,
  type FormInst,
  type FormRules,
  type InputInst,
} from 'naive-ui';
import { ERR, newPasswordSchema } from '@butler/api-contracts';
import { isApiError } from '@/api/error';
import { toastSuccess } from '@/api/toast';
import AppAlert from '@/components/ui/app-alert/AppAlert.vue';
import { useAuthStore } from '@/stores/auth';

const props = defineProps<{ show: boolean }>();
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>();

const authStore = useAuthStore();
const formRef = ref<FormInst | null>(null);
const oldPasswordInputRef = ref<InputInst | null>(null);
const form = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' });
const submitting = ref(false);
const formError = ref('');
const fieldErrors = reactive<{
  oldPassword?: string;
  newPassword?: string;
  confirmPassword?: string;
}>({});

const rules: FormRules = {
  oldPassword: [
    { required: true, trigger: ['blur', 'input'], message: '请输入原密码' },
  ],
  newPassword: [
    { required: true, trigger: ['blur', 'input'], message: '请输入新密码' },
    {
      trigger: ['blur', 'input'],
      validator: (_rule, value) => {
        if (typeof value !== 'string' || value.length === 0) return true;
        const parsed = newPasswordSchema.safeParse(value);
        if (parsed.success) return true;
        return new Error(parsed.error.issues[0]?.message ?? '密码不符合要求');
      },
    },
  ],
  confirmPassword: [
    { required: true, trigger: ['blur', 'input'], message: '请再次输入新密码' },
    {
      trigger: ['blur', 'input'],
      validator: (_rule, value) => {
        if (typeof value !== 'string' || value.length === 0) return true;
        if (value !== form.newPassword) return new Error('两次输入的密码不一致');
        return true;
      },
    },
  ],
};

function clearErrors(): void {
  formError.value = '';
  fieldErrors.oldPassword = undefined;
  fieldErrors.newPassword = undefined;
  fieldErrors.confirmPassword = undefined;
}

function reset(): void {
  form.oldPassword = '';
  form.newPassword = '';
  form.confirmPassword = '';
  clearErrors();
}

function applyError(error: unknown): void {
  if (!isApiError(error)) {
    formError.value = '密码修改失败，请稍后重试';
    return;
  }
  if (error.code === ERR.AUTH.OLD_PASSWORD_WRONG) {
    fieldErrors.oldPassword = error.message;
    return;
  }
  const unmatched: string[] = [];
  for (const item of error.fieldErrors) {
    if (item.field === 'oldPassword') fieldErrors.oldPassword = item.message;
    else if (item.field === 'newPassword') fieldErrors.newPassword = item.message;
    else unmatched.push(item.message);
  }
  if (unmatched.length) formError.value = unmatched.join('；');
  else if (!fieldErrors.oldPassword && !fieldErrors.newPassword) formError.value = error.message;
}

function handleShowUpdate(value: boolean): void {
  if (submitting.value && !value) return;
  if (!value) reset();
  emit('update:show', value);
}

function close(): void {
  handleShowUpdate(false);
}

async function onSubmit(): Promise<void> {
  if (submitting.value || !formRef.value) return;
  submitting.value = true;
  clearErrors();
  try {
    try {
      await formRef.value.validate();
    } catch {
      return;
    }
    try {
      await authStore.changePassword(
        { oldPassword: form.oldPassword, newPassword: form.newPassword },
        { presentFailure: () => true },
      );
    } catch (error) {
      applyError(error);
      return;
    }
    toastSuccess('密码修改成功');
    reset();
    emit('update:show', false);
  } finally {
    submitting.value = false;
  }
}

watch(
  () => form.oldPassword,
  () => {
    formError.value = '';
    fieldErrors.oldPassword = undefined;
  },
);

watch(
  () => form.newPassword,
  () => {
    formError.value = '';
    fieldErrors.newPassword = undefined;
    fieldErrors.confirmPassword = undefined;
  },
);

watch(
  () => form.confirmPassword,
  () => {
    formError.value = '';
    fieldErrors.confirmPassword = undefined;
  },
);

watch(
  () => props.show,
  (show) => {
    reset();
    if (show) void nextTick(() => oldPasswordInputRef.value?.focus());
  },
);
</script>
