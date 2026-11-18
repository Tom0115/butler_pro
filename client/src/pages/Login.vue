<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput } from 'naive-ui';
import { LoginSchema, type LoginDto } from '@butler/api-contracts';
import { authApi } from '@/api/auth';
import { useAuthStore } from '@/store/auth';
import { RequestError } from '@/api/client';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
defineOptions({ name: 'Login' });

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
  <!-- 分栏结构（对标智慧记登录页）：左品牌渐变区 + 右白色登录卡 -->
  <div class="flex min-h-screen bg-surface">
    <div
      class="hidden md:flex flex-1 flex-col justify-between bg-surface-dark p-[56px]"
    >
      <div class="flex items-center gap-2.5">
        <ui-icon
          name="store"
          :size="26"
          class="text-invert"
        />
        <span class="text-xl font-semibold text-invert">butler-pro 进销存</span>
      </div>
      <div>
        <h1 class="text-[40px] font-bold leading-[1.35] tracking-tight text-invert">
          开单 · 库存 · 客户<br>
          小店生意一站管
        </h1>
        <p class="mt-4 text-lg text-faint">
          销售出库自动扣库存，报表实时生成
        </p>
      </div>
      <p class="text-sm text-muted">
        butler-pro · 店内管理系统
      </p>
    </div>

    <div class="flex w-full items-center justify-center bg-surface md:w-[460px] md:border-l md:border-line px-[40px]">
      <div class="w-full max-w-[340px]">
        <h2 class="mb-[28px] text-2xl font-semibold tracking-tight text-strong">
          欢迎登录
        </h2>
        <n-form
          :model="formModel"
          size="large"
          :show-require-mark="false"
        >
          <n-form-item
            path="username"
            :show-label="false"
          >
            <n-input
              v-model:value="formModel.username"
              placeholder="用户名"
              :input-props="{ autofocus: true }"
              @keydown.enter="onFinish"
            >
              <template #prefix>
                <ui-icon
                  name="user"
                  :size="14"
                />
              </template>
            </n-input>
          </n-form-item>
          <n-form-item
            path="password"
            :show-label="false"
          >
            <n-input
              v-model:value="formModel.password"
              type="password"
              show-password-on="click"
              placeholder="密码"
              @keydown.enter="onFinish"
            >
              <template #prefix>
                <ui-icon
                  name="lock"
                  :size="14"
                />
              </template>
            </n-input>
          </n-form-item>
          <p
            v-if="error"
            class="mb-3 text-base text-error"
          >
            {{ error }}
          </p>
          <n-button
            type="primary"
            block
            :loading="loading"
            @click="onFinish"
          >
            登 录
          </n-button>
        </n-form>
      </div>
    </div>
  </div>
</template>
