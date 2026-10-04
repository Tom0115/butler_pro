<script setup lang="ts">
import { useAuthStore } from '@/store/auth';
import { useTabbarStore } from '@/store/tabbar';
import { MENU } from '@/config/menu';
import AppSidebarNav from './sidebar/AppSidebarNav.vue';
import AppTabBar from './tabbar/AppTabBar.vue';
import AppHeader from '@/components/layout/header/AppHeader.vue';
defineOptions({ name: 'AppLayout' });

const route = useRoute();
const store = useAuthStore();
const tabbar = useTabbarStore();

const permissions = computed(() => store.user?.permissions ?? []);
const menus = computed(() => MENU.filter((m) => permissions.value.includes(m.permission)));
</script>

<template>
  <div class="flex h-screen flex-col overflow-hidden">
    <app-header />
    <div class="flex min-h-0 flex-1">
      <app-sidebar-nav
        :menus="menus"
        :permissions="permissions"
      />
      <div
        class="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#e7eef6] pr-[16px] pb-[10px]"
      >
        <app-tab-bar />
        <!-- 不加 overflow-hidden：FormShell 的滚动条轨道要悬挂到卡片右侧灰缝里（railInset 负值），
             卡片自身裁剪会把出界 rail 裁掉；圆角由 main 自身背景呈现不受影响，各页溢出由页内
             滚动容器自持（ListShell/DataTable/EntryTable wrap），最外层布局根仍有 overflow-hidden 兜底 -->
        <main class="mt-[8px] flex min-h-0 flex-1 rounded-[3px] bg-white">
          <router-view v-slot="{ Component }">
            <keep-alive :include="tabbar.cachedNames">
              <component
                :is="Component"
                :key="route.fullPath"
              />
            </keep-alive>
          </router-view>
        </main>
      </div>
    </div>
  </div>
</template>
