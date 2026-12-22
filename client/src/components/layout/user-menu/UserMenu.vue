<template>
  <div class="flex items-center">
    <n-dropdown
      trigger="click"
      placement="bottom-end"
      :options="menuOptions"
      @select="onSelect"
    >
      <n-button
        quaternary
        :disabled="loggingOut"
      >
        <span class="flex items-center gap-2">
          <span
            v-if="avatarText"
            class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-bg text-12 font-semibold text-primary-text"
          >
            {{ avatarText }}
          </span>
          <span
            v-else
            class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-bg text-primary-text"
          >
            <app-icon
              name="user"
              class="text-14"
            />
          </span>
          <n-text
            depth="1"
            class="block max-w-32 truncate text-13"
          >
            {{ displayName }}
          </n-text>
          <app-icon
            name="chevrons-up-down"
            class="text-12"
          />
        </span>
      </n-button>
    </n-dropdown>
    <change-password-dialog v-model:show="showChangePassword" />
  </div>
</template>

<script setup lang="ts">
import { computed, h, ref } from 'vue';
import { useRouter } from 'vue-router';
import { NButton, NDropdown, NText, type DropdownOption, type DropdownRenderOption } from 'naive-ui';
import { dialog, toastError } from '@/api/toast';
import { LOGIN_PATH } from '@/app/login-route';
import { clearSessionState } from '@/app/session-end';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import { hasDirtyTabGuard } from '@/composables/tabbar/tab-guard';
import { useAuthStore } from '@/stores/auth';
import ChangePasswordDialog from './ChangePasswordDialog.vue';
import { avatarTextOf, displayNameOf } from './user-display';

defineOptions({ name: 'UserMenu' });

type UserMenuOption =
  | DropdownOption
  | DropdownRenderOption
  | { type: 'divider'; key: string };

const authStore = useAuthStore();
const router = useRouter();
const showChangePassword = ref(false);
const loggingOut = ref(false);

const displayName = computed(() => displayNameOf(authStore.user));
const avatarText = computed(() => avatarTextOf(authStore.user));

const menuOptions = computed<UserMenuOption[]>(() => [
  {
    key: 'account',
    type: 'render',
    render: () =>
      h('div', { class: 'flex flex-col gap-0.5 px-4 py-2' }, [
        h(NText, { depth: 1, class: 'text-13 font-semibold' }, { default: () => displayName.value }),
        h(
          NText,
          { depth: 3, class: 'text-12' },
          { default: () => (authStore.user ? `@${authStore.user.username}` : '') },
        ),
      ]),
  },
  { type: 'divider', key: 'divider-account' },
  { key: 'change-password', label: '修改密码' },
  { type: 'divider', key: 'divider-actions' },
  {
    key: 'logout',
    label: () => h(NText, { type: 'error' }, { default: () => '退出登录' }),
  },
]);

async function performLogout(): Promise<void> {
  if (loggingOut.value) return;
  loggingOut.value = true;
  authStore.setLoggingOut(true);
  try {
    const failure = await router.replace(LOGIN_PATH);
    if (failure) throw failure;
  } catch (error) {
    authStore.setLoggingOut(false);
    loggingOut.value = false;
    console.error('[logout] navigation failed', error);
    toastError('退出登录失败，请重试');
    return;
  }
  clearSessionState({ clearTabbar: true });
  loggingOut.value = false;
}

function requestLogout(): void {
  if (loggingOut.value) return;
  const dirty = hasDirtyTabGuard();
  dialog.warning({
    title: '退出登录',
    content: dirty
      ? '当前存在未保存的修改，退出登录后将丢失，确定退出吗？'
      : '确定退出登录吗？',
    positiveText: '退出登录',
    negativeText: '取消',
    onPositiveClick: () => {
      void performLogout();
    },
  });
}

function onSelect(key: string | number): void {
  if (key === 'change-password') {
    showChangePassword.value = true;
    return;
  }
  if (key === 'logout') requestLogout();
}
</script>
