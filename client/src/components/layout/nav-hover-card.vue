<script setup lang="ts">
import type { MenuDef } from '../../config/menu-types';
import AppIcon from '../app-icon/app-icon.vue';

const props = defineProps<{
  /** 当前展开的菜单定义 */
  menu: MenuDef;
  /** 卡片垂直位置（随触发的侧边栏 item 对齐） */
  top: number;
  /** 当前用户权限码集合（过滤不可见 action） */
  permissions: string[];
}>();

const emit = defineEmits<{ go: [path: string] }>();

function go(path: string) {
  emit('go', path);
}

function visibleActions(mod: MenuDef['modules'][number]) {
  return mod.actions.filter((a) => !a.permission || props.permissions.includes(a.permission));
}

function plusVisible(action: MenuDef['modules'][number]['actions'][number]) {
  return !!action.plus && (!action.plus.permission || props.permissions.includes(action.plus.permission));
}
</script>

<template>
  <!-- 父级的 mouseenter/mouseleave 监听经 attrs 透传到根元素，卡片悬停保持显示由父级调度 -->
  <div
    class="hover-card"
    :style="{ top }"
  >
    <div class="hc-header">
      {{ menu.label }}
    </div>
    <template
      v-for="mod in menu.modules"
      :key="mod.title"
    >
      <div
        v-if="visibleActions(mod).length"
        class="hc-module"
      >
        <div class="hc-module-title">
          {{ mod.title }}
        </div>
        <div
          v-for="action in visibleActions(mod)"
          :key="action.path"
          class="hc-row"
          @click="go(action.path)"
        >
          <span class="hc-row-label">{{ action.label }}</span>
          <span
            v-if="plusVisible(action)"
            role="button"
            :title="action.plus!.label"
            :aria-label="action.plus!.label"
            class="hc-plus"
            @click.stop="go(action.plus!.path)"
          >
            <AppIcon
              name="plus-circle"
              :size="15"
            />
          </span>
        </div>
      </div>
    </template>
  </div>
</template>
