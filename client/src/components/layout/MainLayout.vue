<script setup lang="ts">
import { useAuthStore } from '@/store/auth';
import { useTabbarStore } from '@/store/tabbar';
import { MENU } from '@/config/menu';
import SideNav from './SideNav.vue';
import UserDropdown from './UserDropdown.vue';
import TabBar from './TabBar.vue';
defineOptions({ name: 'MainLayout' });

/** 主布局：侧边栏 + 顶栏用户区 + 页签栏 + 内容出口（导航交互自洽在 SideNav 内） */
const route = useRoute();
const store = useAuthStore();
const tabbar = useTabbarStore();

const permissions = computed(() => store.user?.permissions ?? []);
const menus = computed(() => MENU.filter((m) => permissions.value.includes(m.permission)));
</script>

<template>
  <div class="flex h-screen flex-col overflow-hidden">
    <header
      class="flex h-[64px] flex-none items-center justify-between bg-[#e7eef6] px-[20px]"
    >
      <div class="flex select-none items-center gap-[10px]">
        <span
          class="flex h-[36px] w-[36px] items-center justify-center rounded-[10px] bg-[#1677ff] text-[15px] font-bold text-white"
        >
          BP
        </span>
        <span class="text-[17px] font-semibold tracking-[0.5px] text-black/88">
          进销存管理系统
        </span>
      </div>
      <user-dropdown />
    </header>

    <div class="flex min-h-0 flex-1">
      <side-nav
        :menus="menus"
        :permissions="permissions"
      />

      <div
        class="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#e7eef6] pr-[16px] pb-[10px]"
      >
        <tab-bar />
        <!-- 不加 overflow-hidden：FormShell 的滚动条轨道要悬挂到卡片右侧灰缝里（railInset 负值），
             卡片自身裁剪会把出界 rail 裁掉；圆角由 main 自身背景呈现不受影响，各页溢出由页内
             滚动容器自持（ListShell/DataTable/EntryTable wrap），最外层布局根仍有 overflow-hidden 兜底 -->
        <main class="mt-[8px] flex min-h-0 flex-1 rounded-[3px] bg-white">
          <router-view v-slot="{ Component }">
            <keep-alive :include="tabbar.cachedNames">
              <component :is="Component" :key="route.fullPath" />
            </keep-alive>
          </router-view>
        </main>
      </div>
    </div>
  </div>
</template>
