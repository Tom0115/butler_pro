<template>
  <div
    class="relative flex min-h-screen items-center justify-center overflow-hidden bg-plane-canvas px-6 py-10"
  >
    <div
      class="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-primary-bg opacity-60 blur-3xl"
    />
    <div
      class="pointer-events-none absolute -bottom-24 -right-20 h-72 w-72 rounded-full bg-info-bg opacity-50 blur-3xl"
    />
    <div class="relative w-full max-w-96">
      <div class="mb-6 text-center">
        <n-text
          depth="1"
          tag="h1"
          class="text-24 font-semibold"
        >
          管家进销存
        </n-text>
        <n-text
          depth="3"
          tag="p"
          class="mt-2 text-13"
        >
          登录后开始工作
        </n-text>
      </div>
      <section class="rounded-container border border-line-divider bg-plane-card p-8 shadow-card">
        <n-form
          ref="formRef"
          :model="form"
          :rules="rules"
          label-placement="top"
          :disabled="submitting"
        >
          <n-form-item
            label="用户名"
            path="username"
            :validation-status="fieldErrors.username ? 'error' : undefined"
            :feedback="fieldErrors.username"
          >
            <n-input
              ref="usernameInputRef"
              v-model:value="form.username"
              size="large"
              clearable
              :maxlength="TEXT_LIMITS.username"
              placeholder="请输入用户名"
              :input-props="{ autocomplete: 'username', name: 'username' }"
              @keydown.enter.prevent="onSubmit"
            />
          </n-form-item>
          <n-form-item
            label="密码"
            path="password"
            :validation-status="fieldErrors.password ? 'error' : undefined"
            :feedback="fieldErrors.password"
          >
            <n-input
              v-model:value="form.password"
              size="large"
              type="password"
              show-password-on="click"
              placeholder="请输入密码"
              :input-props="{ autocomplete: 'current-password', name: 'password' }"
              @keydown.enter.prevent="onSubmit"
            />
          </n-form-item>
          <app-alert
            v-if="formError"
            type="error"
            class="mt-2"
          >
            {{ formError }}
          </app-alert>
          <div class="mt-6">
            <n-button
              type="primary"
              size="large"
              block
              :loading="submitting"
              :disabled="submitting"
              @click="onSubmit"
            >
              {{ submitting ? '登录中…' : '登录' }}
            </n-button>
          </div>
        </n-form>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NText,
  type FormInst,
  type FormRules,
  type InputInst,
} from 'naive-ui';
import { TEXT_LIMITS } from '@butler/api-contracts';
import AppAlert from '@/components/ui/app-alert/AppAlert.vue';
import { isApiError } from '@/api/error';
import { sanitizeLoginRedirect } from '@/app/login-route';
import { HOME_ROUTE_KEY } from '@/app/route-manifest';
import { queryClient } from '@/query/client';
import { useAuthStore } from '@/stores/auth';

defineOptions({ name: 'Login' });

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

const formRef = ref<FormInst | null>(null);
const usernameInputRef = ref<InputInst | null>(null);
const form = reactive({ username: '', password: '' });
const submitting = ref(false);
const formError = ref('');
const fieldErrors = reactive<{ username?: string; password?: string }>({});

const rules: FormRules = {
  username: {
    required: true,
    trigger: ['blur', 'input'],
    validator: (_rule, value) => typeof value === 'string' && value.trim().length > 0,
    message: '请输入用户名',
  },
  password: {
    required: true,
    trigger: ['blur', 'input'],
    validator: (_rule, value) => typeof value === 'string' && value.length > 0,
    message: '请输入密码',
  },
};

function applyLoginError(error: unknown): void {
  if (!isApiError(error)) {
    formError.value = '登录失败，请稍后重试';
    return;
  }
  const unmatched: string[] = [];
  for (const item of error.fieldErrors) {
    if (item.field === 'username') fieldErrors.username = item.message;
    else if (item.field === 'password') fieldErrors.password = item.message;
    else unmatched.push(item.message);
  }
  if (unmatched.length) formError.value = unmatched.join('；');
  else if (!fieldErrors.username && !fieldErrors.password) formError.value = error.message;
}

function clearLoginError(): void {
  formError.value = '';
  fieldErrors.username = undefined;
  fieldErrors.password = undefined;
}

async function onSubmit(): Promise<void> {
  if (submitting.value || !formRef.value) return;
  submitting.value = true;
  clearLoginError();
  try {
    try {
      await formRef.value.validate();
    } catch {
      return;
    }
    try {
      await authStore.login(
        { username: form.username, password: form.password },
        { presentFailure: () => true },
      );
    } catch (error) {
      applyLoginError(error);
      return;
    }
    queryClient.clear();
    form.password = '';
    const target = sanitizeLoginRedirect(route.query.redirect);
    try {
      await router.replace(target ?? { name: HOME_ROUTE_KEY });
    } catch (error) {
      console.error('[login] navigation failed', error);
      formError.value = '登录成功，但页面跳转失败，请刷新重试';
    }
  } finally {
    submitting.value = false;
  }
}

watch(
  () => form.username,
  () => {
    formError.value = '';
    fieldErrors.username = undefined;
  },
);

watch(
  () => form.password,
  () => {
    formError.value = '';
    fieldErrors.password = undefined;
  },
);

onMounted(() => {
  usernameInputRef.value?.focus();
});
</script>
