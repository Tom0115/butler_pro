<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput } from 'naive-ui';
import { LoginSchema, type LoginDto } from '@butler/api-contracts';
import { authApi } from '@/api/auth';
import { useAuthStore } from '@/store/auth';
import { RequestError } from '@/api/client';
import AppIcon from '@/components/app-icon/AppIcon.vue';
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
  <div class="flex min-h-screen bg-white">
    <div
      class="hidden md:flex flex-1 flex-col justify-between bg-gradient-to-br from-[#1677ff]/10 via-[#f3f6fb] to-[#dbe7fb] p-[56px]"
    >
      <div class="flex items-center gap-[10px]">
        <app-icon
          name="store"
          :size="26"
          class="text-[#1677ff]"
        />
        <span class="text-[18px] font-semibold text-black/88">butler-pro 进销存</span>
      </div>
      <div>
        <h1 class="text-[42px] font-bold leading-[1.35] text-[#12285f]">
          开单 · 库存 · 往来<br>
          小店生意一站管
        </h1>
        <p class="mt-[16px] text-[16px] text-black/55">
          销售出库自动扣库存，采购入库自动算成本，报表实时生成
        </p>
      </div>
      <p class="text-[13px] text-black/35">
        butler-pro · 店内管理系统
      </p>
    </div>

    <div class="flex w-full items-center justify-center bg-white md:w-[460px] md:border-l md:border-[#f0f0f0] px-[40px]">
      <div class="w-full max-w-[340px]">
        <h2 class="mb-[28px] text-[24px] font-semibold text-black/88">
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
                <app-icon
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
                <app-icon
                  name="lock"
                  :size="14"
                />
              </template>
            </n-input>
          </n-form-item>
          <p
            v-if="error"
            class="mb-[12px] text-[14px] text-[#ff4d4f]"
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
