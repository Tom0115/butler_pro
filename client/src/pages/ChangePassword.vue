<script setup lang="ts">
defineOptions({ name: 'ChangePassword' });
import { NButton, NForm, NFormItem, NInput, type FormInst, type FormRules } from 'naive-ui';
import { ChangePasswordSchema, type ChangePasswordDto } from '@butler/api-contracts';
import { authApi } from '@/api/auth';
import { useAuthStore } from '@/store/auth';
import { toastError, toastSuccess } from '@/api/toast';

const router = useRouter();
const store = useAuthStore();
const user = store.user;
const loading = ref(false);
const formRef = ref<FormInst | null>(null);

const formModel = reactive<ChangePasswordDto & { confirm: string }>({
  oldPassword: '',
  newPassword: '',
  confirm: '',
});

const rules: FormRules = {
  oldPassword: { required: true, message: '请输入原密码', trigger: 'blur' },
  newPassword: [
    { required: true, message: '请输入新密码', trigger: 'blur' },
    {
      validator: (_rule, value: string) => !value || value.length >= 6,
      message: '新密码至少 6 位',
      trigger: 'blur',
    },
  ],
  confirm: [
    { required: true, message: '请再次输入新密码', trigger: 'blur' },
    {
      validator: (_rule, value: string) =>
        !value || value === formModel.newPassword,
      message: '两次输入的密码不一致',
      trigger: 'input',
    },
  ],
};

async function onFinish() {
  const parsed = ChangePasswordSchema.safeParse({
    oldPassword: formModel.oldPassword,
    newPassword: formModel.newPassword,
  });
  if (!parsed.success) {
    toastError(parsed.error.issues[0]?.message ?? '请检查输入');
    return;
  }
  loading.value = true;
  try {
    const result = await authApi.changePassword(parsed.data);
    // 改密后旧 token 已失效（tokenVersion 递增），用返回的新 token 续期登录态
    store.setAuth(result.token, result.user);
    toastSuccess('密码修改成功');
    void router.replace('/');
  } catch {
    // 错误已由拦截器统一提示（原密码错误等）
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div style="max-width: 420px; margin: 80px auto; padding: 0 16px">
    <!-- shadcn Card 原生配方（与仪表盘卡同构）：rounded-xl + border + py-24 + 区块 px-24 + shadow-sm -->
    <div class="flex flex-col gap-[24px] rounded-xl border border-zinc-200 bg-white py-[24px] shadow-sm">
      <div class="flex flex-col gap-[8px] px-[24px]">
        <h4 class="text-lg font-semibold leading-none">
          修改密码
        </h4>
        <p
          v-if="user?.mustChangePassword"
          class="text-sm text-warning"
        >
          首次登录（或密码已被重置），请先设置新密码。
        </p>
      </div>
      <div class="px-[24px]">
        <n-form
          ref="formRef"
          :model="formModel"
          :rules="rules"
          label-placement="top"
          :show-require-mark="true"
        >
          <n-form-item
            label="原密码"
            path="oldPassword"
          >
            <n-input
              v-model:value="formModel.oldPassword"
              type="password"
              show-password-on="click"
              :input-props="{ autofocus: true }"
            />
          </n-form-item>
          <n-form-item
            label="新密码"
            path="newPassword"
          >
            <n-input
              v-model:value="formModel.newPassword"
              type="password"
              show-password-on="click"
            />
          </n-form-item>
          <n-form-item
            label="确认新密码"
            path="confirm"
          >
            <n-input
              v-model:value="formModel.confirm"
              type="password"
              show-password-on="click"
            />
          </n-form-item>
          <n-button
            type="primary"
            block
            :loading="loading"
            @click="onFinish"
          >
            保存新密码
          </n-button>
        </n-form>
      </div>
    </div>
  </div>
</template>
