<template>
  <div class="tb-skin flex h-tabbar flex-none items-center gap-1 border-b border-b-(--tb-edge) bg-(--tb-face) px-2">
    <tabbar-strip
      @activate="activateTab"
      @close="closeAndNavigate"
      @contextmenu="openContextMenu"
    />
    <span class="h-4 w-px flex-none bg-(--tb-tick)" />
    <app-icon-button
      name="refresh"
      label="刷新当前页签"
      :disabled="refreshingCurrent"
      class="flex-none"
      @click="refreshCurrent"
    />
    <n-dropdown
      trigger="manual"
      placement="bottom-start"
      :show="menu.show"
      :x="menu.x"
      :y="menu.y"
      :options="menuOptions"
      @select="onMenuSelect"
      @clickoutside="closeMenu"
      @update:show="onUpdateShow"
    />
  </div>
</template>

<script setup lang="ts">
import { useTabbarStore, tabIdentityOf, type TabRecord } from '@/stores/tabbar';
import { useTabbarCommands } from '@/composables/tabbar/use-tabbar-commands';
import TabbarStrip from './TabbarStrip.vue';
import { useTabbarContextMenu } from './use-tabbar-context-menu';

defineOptions({ name: 'AppTabBar' });

const router = useRouter();
const route = useRoute();
const store = useTabbarStore();
const commands = useTabbarCommands();

const currentTab = computed(() => store.tabs.find((tab) => tab.fullPath === route.fullPath));
const refreshingCurrent = computed(() => {
  const tab = currentTab.value;
  return tab !== undefined && store.isRefreshing(tabIdentityOf(tab));
});

function activateTab(tab: TabRecord) {
  void router.push(tab.fullPath);
}

function closeAndNavigate(tab: TabRecord) {
  void commands.closeTab(tabIdentityOf(tab));
}

const { menu, options: menuOptions, open: openContextMenu, select: onMenuSelect, close: closeMenu, onUpdateShow } =
  useTabbarContextMenu(commands);

async function refreshCurrent() {
  const target = currentTab.value;
  if (!target) return;
  await commands.refreshTab(tabIdentityOf(target));
}
</script>

<style scoped src="./tabbar.css"></style>
