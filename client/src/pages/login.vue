<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { NButton, NCard, NForm, NFormItem, NInput } from 'naive-ui';
import { LoginSchema, type LoginDto } from '@butler/api-contracts';
import { authApi } from '../api/auth';
import { useAuthStore } from '../store/auth';
import { RequestError } from '../api/client';
import AppIcon from '../components/app-icon/app-icon.vue';

const router = useRouter();
const store = useAuthStore();
const loading = ref(false);
const error = ref<string | null>(null);
const formModel = reactive<LoginDto>({ username: '', password: '' });

async function onFinish() {
  const parsed = LoginSchema.safeParse({ ...formModel });
  if (!parsed.success) {
    error.value = parsed.error.issues[0]?.message ?? '请输入用户名和密码';
    return;
  }
  loading.value = true;
  error.value = null;
  try {
    const { token, user } = await authApi.login(parsed.data);
    store.setAuth(token, user);
    void router.replace(user.mustChangePassword ? '/change-password' : '/');
  } catch (e) {
    error.value = e instanceof RequestError ? e.message : '登录失败，请稍后重试';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div
    style="min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #f0f2f5"
  >
    <NCard style="width: 360px">
      <h3 style="text-align: center; margin: 0 0 20px; font-size: 22px">
        butler-pro 进销存
      </h3>
      <NForm
        :model="formModel"
        size="large"
        :show-require-mark="false"
      >
        <NFormItem
          path="username"
          :show-label="false"
        >
          <NInput
            v-model:value="formModel.username"
            placeholder="用户名"
            :input-props="{ autofocus: true }"
            @keydown.enter="onFinish"
          >
            <template #prefix>
              <AppIcon
                name="user"
                :size="14"
              />
            </template>
          </NInput>
        </NFormItem>
        <NFormItem
          path="password"
          :show-label="false"
        >
          <NInput
            v-model:value="formModel.password"
            type="password"
            show-password-on="click"
            placeholder="密码"
            @keydown.enter="onFinish"
          >
            <template #prefix>
              <AppIcon
                name="key-round"
                :size="14"
              />
            </template>
          </NInput>
        </NFormItem>
        <p
          v-if="error"
          style="color: #ff4d4f; margin: 0 0 12px; font-size: 14px"
        >
          {{ error }}
        </p>
        <NButton
          type="primary"
          block
          :loading="loading"
          @click="onFinish"
        >
          登录
        </NButton>
      </NForm>
    </NCard>
  </div>
</template>
