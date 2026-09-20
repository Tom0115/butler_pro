<script setup lang="ts">
import type { MenuDef } from '@/config/menu-types';
import AppIcon from '@/components/ui/AppIcon.vue';
import NavHoverCard from './NavHoverCard.vue';
import { useHoverIntent } from './use-hover-intent';
defineOptions({ name: 'SideNav' });

const props = defineProps<{
  menus: MenuDef[];
  /** 当前用户权限码集合：卡片内 action 级过滤用 */
  permissions: string[];
}>();

const router = useRouter();

// 悬浮卡片意图机（开/切/收与轨迹判定）在 use-hover-intent.ts；直达菜单不弹卡，悬停即收起已开卡片
const { openKey, anchorEl, close, itemEnter, itemLeave, cardEnter, cardLeave } = useHoverIntent({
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
  <aside class="relative z-20 flex w-[100px] flex-none flex-col bg-[#e7eef6]">
    <!-- 滚动条画在侧栏右边界外：wrapper overflow visible 解除裁剪，rail 定位变量改负偏移
         （naive 的 rail 定位走 --n-scrollbar-* 变量，元素自身变量优先于从 wrapper 继承的值）。
         flex-1 min-h-0：overflow visible 会让 flex 最小高度回到内容高度导致侧栏不再收缩，须显式约束在剩余空间 -->
    <n-scrollbar
      class="min-h-0 flex-1 overflow-visible! [&_.n-scrollbar-rail--vertical--right]:[--n-scrollbar-rail-right-vertical-right:-6px]"
    >
      <nav class="flex-1 py-[10px]">
        <div
          v-for="m in menus"
          :key="m.key"
          role="menuitem"
          class="group flex h-[46px] cursor-pointer items-center justify-center gap-[5px] transition-colors duration-150 hover:bg-white/70 hover:text-[#1677ff]"
          :class="
            m.key === openKey
              ? 'bg-white font-medium text-[#1677ff] shadow-[0_1px_2px_rgba(15,40,80,0.06)]'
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
            <app-icon :name="m.icon" :size="18" />
          </span>
          <span class="overflow-hidden text-ellipsis whitespace-nowrap leading-none">
            {{ m.label }}
          </span>
        </div>
      </nav>
    </n-scrollbar>

    <!-- 悬浮卡片：fixed 定位逃逸 aside 盒子（祖先无 transform/裁剪），aside 的 z-20 层叠仍盖过主内容 -->
    <nav-hover-card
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
