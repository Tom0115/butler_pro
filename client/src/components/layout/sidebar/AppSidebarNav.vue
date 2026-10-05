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
  <aside class="relative z-20 flex w-[100px] flex-none flex-col border-r border-zinc-200 bg-white">
    <!-- 品牌头（shadcn SidebarHeader 模式）：侧栏通到顶，64px 与顶栏同高、下缘线对齐顶栏分隔线；
         品牌章用主色（bg-primary）承接 accent -->
    <div class="flex h-[64px] flex-none items-center justify-center border-b border-zinc-200">
      <n-flex
        justify="center"
        align="center"
        class=" h-[36px] w-[36px] rounded-lg bg-primary text-lg font-bold text-white"
      >
        BP
      </n-flex>
    </div>
    <n-scrollbar
      class="min-h-0 flex-1 overflow-visible! [&_.n-scrollbar-rail--vertical--right]:[--n-scrollbar-rail-right-vertical-right:-6px]"
    >
      <!-- shadcn SidebarMenu 原生配方：项不贴边——容器 px-[8px] 让圆角药丸与侧栏两缘留白，
           项间 gap-[4px] 呼吸缝（通栏贴边 + 圆角是"贴边不好看"的根源，2026-10-05 用户走查） -->
      <nav class="flex flex-1 flex-col gap-[4px] px-[8px] py-[12px]">
        <!-- shadcn Sidebar 菜单语言：rounded-md 项；悬停与展开态（openKey）同用主色浅底 +
             主色文字承 accent（bg-primary/10 走 color-mix 随 token 联动）——直达项（首页）
             无弹卡激活态，悬停主色是它唯一的 accent 反馈（2026-10-05 用户走查定稿），无缩放动效 -->
        <div
          v-for="m in menus"
          :key="m.key"
          role="menuitem"
          class="flex h-[46px] cursor-pointer items-center justify-center gap-[4px] rounded-md transition-colors duration-150"
          :class="
            m.key === openKey
              ? 'bg-primary/10 font-medium text-primary'
              : 'text-zinc-600 hover:bg-primary/10 hover:text-primary'
          "
          @mouseenter="itemEnter(m.key, $event.currentTarget as HTMLElement)"
          @mouseleave="itemLeave"
          @click="onItemClick(m.key)"
        >
          <span class="text-[20px] leading-none">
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
