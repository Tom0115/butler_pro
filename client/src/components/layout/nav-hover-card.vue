<script setup lang="ts">
import type { MenuDef } from '@/config/menu-types';
import AppIcon from '@/components/app-icon/app-icon.vue';

const props = defineProps<{
  /** 当前展开的菜单定义 */
  menu: MenuDef;
  /** 触发卡片的侧边栏菜单项元素：卡片按它对齐，并在窗口缩放/侧栏滚动时跟随 */
  anchor: HTMLElement | null;
  /** 当前用户权限码集合（过滤不可见 action） */
  permissions: string[];
}>();

const emit = defineEmits<{ go: [path: string] }>();

// 卡片垂直位置由自身实测高度计算，勿从外部传入
const rootRef = ref<HTMLElement | null>(null);
const top = ref(0);
const SAFE_MARGIN = 12;

function layout() {
  const root = rootRef.value;
  const anchor = props.anchor;
  if (!root || !anchor) return;
  const rect = anchor.getBoundingClientRect();
  const height = root.offsetHeight;
  const itemCenter = rect.top + rect.height / 2;
  // 上半屏：卡片顶部对齐菜单项顶部；下半屏：卡片底部对齐菜单项底部
  const idealTop = itemCenter < window.innerHeight / 2 ? rect.top : rect.bottom - height;
  // 上下各留 SAFE_MARGIN，卡片永不越过视口边缘
  const maxTop = Math.max(window.innerHeight - height - SAFE_MARGIN, SAFE_MARGIN);
  top.value = Math.min(Math.max(idealTop, SAFE_MARGIN), maxTop);
}

onMounted(() => {
  layout();
  // 卡片存活期间跟随窗口缩放与任何祖先滚动（侧栏 NScrollbar）；卡片内部滚动会算出同值，无副作用
  window.addEventListener('resize', layout);
  document.addEventListener('scroll', layout, { capture: true, passive: true });
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', layout);
  document.removeEventListener('scroll', layout, { capture: true });
});
// 切换菜单项后在新内容渲染完成再测高度（flush: post），避免拿旧菜单的高度做底部对齐
watch(() => props.anchor, layout, { flush: 'post' });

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
  <!-- 位置值必须自带单位：Vue 的 style 绑定原样写 CSSOM，无单位数字会被静默拒绝（React 才会自动补 px） -->
  <div
    ref="rootRef"
    class="nav-hover-card fixed left-[99px] z-[1000] max-h-[calc(100vh-32px)] w-80 overflow-y-auto rounded-[3px] border border-[#f0f0f0] bg-white px-3.5 py-3 shadow-[0_6px_24px_rgba(0,0,0,0.12)] animate-hc-in"
    :style="{ top: `${top}px` }"
  >
    <div
      class="border-b border-[#f5f5f5] px-2.5 pb-2 pt-0.5 text-sm font-semibold text-[#262626]"
    >
      {{ menu.label }}
    </div>
    <template
      v-for="mod in menu.modules"
      :key="mod.title"
    >
      <div
        v-if="visibleActions(mod).length"
        class="mb-1.5 mt-2.5 px-2.5 text-xs text-[#8c8c8c]"
      >
        {{ mod.title }}
      </div>
      <div
        v-for="action in visibleActions(mod)"
        :key="action.path"
        class="flex h-9 cursor-pointer items-center justify-between rounded-[3px] px-2.5 text-[#333] transition-colors duration-[120ms] hover:bg-[#f5f7fa] hover:text-[#1677ff]"
        @click="go(action.path)"
      >
        <span class="text-[13px]">{{ action.label }}</span>
        <span
          v-if="plusVisible(action)"
          role="button"
          :title="action.plus!.label"
          :aria-label="action.plus!.label"
          class="flex h-[26px] w-[26px] items-center justify-center rounded-[3px] text-[15px] text-[#8c8c8c] transition-colors duration-[120ms] hover:bg-[#e6f4ff] hover:text-[#1677ff]"
          @click.stop="go(action.plus!.path)"
        >
          <AppIcon
            name="plus-circle"
            :size="15"
          />
        </span>
      </div>
    </template>
  </div>
</template>
