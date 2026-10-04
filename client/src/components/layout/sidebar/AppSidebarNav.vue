<script setup lang="ts">
import type { MenuDef } from '@/config/menu-types';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SidebarSubmenuPopup from './SidebarSubmenuPopup.vue';
import { useSidebarHoverIntent } from './use-sidebar-hover-intent';
defineOptions({ name: 'AppSidebarNav' });

const props = defineProps<{
  menus: MenuDef[];
  /** 当前用户权限码集合：卡片内 action 级过滤用 */
  permissions: string[];
}>();

const router = useRouter();

// 悬浮卡片意图机（开/切/收与轨迹判定）在 use-sidebar-hover-intent.ts；直达菜单不弹卡，悬停即收起已开卡片
const { openKey, anchorEl, close, itemEnter, itemLeave, cardEnter, cardLeave } =
  useSidebarHoverIntent({
    isPoppable: (key) => !props.menus.find((m) => m.key === key)?.direct,
  });
const openMenu = computed(() => props.menus.find((m) => m.key === openKey.value) ?? null);

// 直达菜单（首页）：点击取第一个有权限的 action 直接跳转；弹卡菜单的跳转全在卡片内
function onItemClick(key: string) {
  const def = props.menus.find((m) => m.key === key);
  if (!def?.direct) return;
  for (const mod of def.modules) {
    for (const action of mod.actions) {
      if (!action.permission || props.permissions.includes(action.permission)) {
        go(action.path);
        return;
      }
    }
  }
}

function go(path: string) {
  close();
  void router.push(path);
}
</script>

<template>
  <aside class="relative z-20 flex w-[100px] flex-none flex-col border-r border-zinc-200 bg-zinc-50">
    <!-- 品牌头（shadcn SidebarHeader 模式）：侧栏通到顶，64px 与顶栏同高、下缘线对齐顶栏分隔线 -->
    <div class="flex h-[64px] flex-none items-center justify-center border-b border-zinc-200">
      <n-flex
        justify="center"
        align="center"
        class=" h-[36px] w-[36px] rounded-[10px] bg-zinc-900 text-[15px] font-bold text-white"
      >
        BP
      </n-flex>
    </div>
    <n-scrollbar
      class="min-h-0 flex-1 overflow-visible! [&_.n-scrollbar-rail--vertical--right]:[--n-scrollbar-rail-right-vertical-right:-6px]"
    >
      <nav class="flex-1 py-[10px]">
        <div
          v-for="m in menus"
          :key="m.key"
          role="menuitem"
          class="group flex h-[46px] cursor-pointer items-center justify-center gap-[5px] text-zinc-600 transition-colors duration-150 hover:bg-zinc-200/60 hover:text-zinc-900"
          :class="
            m.key === openKey
              ? 'bg-white font-medium text-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,0.05)]'
              : undefined
          "
          @mouseenter="itemEnter(m.key, $event.currentTarget as HTMLElement)"
          @mouseleave="itemLeave"
          @click="onItemClick(m.key)"
        >
          <span
            class="text-[19px] leading-none transition-transform duration-150 group-hover:scale-[1.12]"
            :class="m.key === openKey ? 'scale-[1.12]' : undefined"
          >
            <ui-icon
              :name="m.icon"
              :size="18"
            />
          </span>
          <span class="overflow-hidden text-ellipsis whitespace-nowrap leading-none">
            {{ m.label }}
          </span>
        </div>
      </nav>
    </n-scrollbar>

    <sidebar-submenu-popup
      v-if="openMenu"
      :menu="openMenu"
      :anchor="anchorEl"
      :permissions="permissions"
      @go="go"
      @mouseenter="cardEnter"
      @mouseleave="cardLeave"
    />
  </aside>
</template>
