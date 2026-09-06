<script setup lang="ts">
import type { MenuDef } from '../../config/menu-types';
import AppIcon from '../app-icon/app-icon.vue';

defineProps<{
  menus: MenuDef[];
  /** 当前路由路径（判断高亮） */
  pathname: string;
}>();

const emit = defineEmits<{
  'item-enter': [key: string, el: HTMLElement];
  'item-leave': [];
  'item-click': [key: string];
}>();

function isItemActive(key: string, pathname: string): boolean {
  if (key === '/') return pathname === '/';
  return pathname.startsWith(key);
}
</script>

<template>
  <aside class="side">
    <div
      class="side-logo"
      title="butler-pro"
    >
      BP
    </div>
    <nav class="side-nav">
      <div
        v-for="m in menus"
        :key="m.key"
        role="menuitem"
        :title="m.label"
        class="side-item"
        :class="{ active: isItemActive(m.key, pathname) }"
        @mouseenter="emit('item-enter', m.key, $event.currentTarget as HTMLElement)"
        @mouseleave="emit('item-leave')"
        @click="emit('item-click', m.key)"
      >
        <span class="side-icon"><AppIcon
          :name="m.icon"
          :size="19"
        /></span>
        <span class="side-label">{{ m.label }}</span>
      </div>
    </nav>
  </aside>
</template>
