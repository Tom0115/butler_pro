<script setup lang="ts">
import type { MenuDef } from '@/config/menu-types';
import AppIcon from '@/components/app-icon/app-icon.vue';

defineProps<{
  menus: MenuDef[];
  /** 当前展开悬浮卡片的菜单 key：该 item 在鼠标移到卡片上时保持激活样式 */
  activeKey?: string | null;
}>();

const emit = defineEmits<{
  'item-enter': [key: string, el: HTMLElement];
  'item-leave': [];
  'item-click': [key: string];
}>();
</script>

<template>
  <aside
    class="relative z-20 flex w-[100px] flex-none flex-col border-r border-[#f0f0f0] bg-white"
  >
    <div
      class="flex h-[56px] select-none items-center justify-center border-b border-[#f5f5f5] text-[22px] font-bold tracking-[1px] text-[#1677ff]"
      title="butler-pro"
    >
      BP
    </div>
    <!-- 滚动条画在侧栏右边界外：wrapper overflow visible 解除裁剪，rail 定位变量改负偏移
         （naive 的 rail 定位走 --n-scrollbar-* 变量，元素自身变量优先于从 wrapper 继承的值）。
         flex-1 min-h-0：overflow visible 会让 flex 最小高度回到内容高度导致侧栏不再收缩，须显式约束在剩余空间 -->
    <NScrollbar
      class="min-h-0 flex-1 overflow-visible! [&_.n-scrollbar-rail--vertical--right]:[--n-scrollbar-rail-right-vertical-right:-6px]"
    >
      <nav class="flex-1 py-[8px]">
        <div
          v-for="m in menus"
          :key="m.key"
          role="menuitem"
          class="group flex h-[44px] cursor-pointer items-center justify-center gap-[5px] transition-colors duration-150 hover:bg-[#f0f5ff] hover:text-[#1677ff]"
          :class="m.key === activeKey ? 'bg-[#f0f5ff] text-[#1677ff]' : undefined"
          @mouseenter="emit('item-enter', m.key, $event.currentTarget as HTMLElement)"
          @mouseleave="emit('item-leave')"
          @click="emit('item-click', m.key)"
        >
          <span
            class="text-[19px] leading-none transition-transform duration-150 group-hover:scale-[1.12]"
            :class="m.key === activeKey ? 'scale-[1.12]' : undefined"
          >
            <AppIcon
              :name="m.icon"
              :size="18"
            />
          </span>
          <span class="overflow-hidden text-ellipsis whitespace-nowrap leading-none">
            {{ m.label }}
          </span>
        </div>
      </nav>
    </NScrollbar>
  </aside>
</template>
