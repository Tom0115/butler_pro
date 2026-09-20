<script setup lang="ts">
import type { MenuDef } from '@/config/menu-types';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
defineOptions({ name: 'SidebarSubmenuPopup' });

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
  const isUpper = itemCenter < window.innerHeight / 2;
  // 上半屏：卡片"第一组第一个 item"与锚点 item 顶部齐平（卡片本体随之高出锚点上沿），
  // 鼠标从侧栏横向平移直接落在第一个菜单项上；偏移量实测（内边距/列头高度变了也不失效）；
  // 下半屏：卡片底部对齐菜单项底部
  let idealTop = isUpper ? rect.top : rect.bottom - height;
  if (isUpper) {
    // 结构：grid 子元素按"列头、列表"成对排列，首个列表的 child[0] 即第一个菜单项
    const firstItem = root.children[0]?.children[1]?.children[0];
    if (firstItem) {
      idealTop = rect.top - (firstItem.getBoundingClientRect().top - root.getBoundingClientRect().top);
    }
  }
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
  return (
    !!action.plus &&
    (!action.plus.permission || props.permissions.includes(action.plus.permission))
  );
}
</script>

<template>
  <div
    ref="rootRef"
    class="nav-hover-card fixed left-[99px] z-[1000] max-h-[calc(100vh-32px)] p-[24px] rounded-[3px] border-l-2 border-l-[#1677ff] bg-white shadow-[0_2px_10px_rgba(0,0,0,0.15)] animate-hc-in"
    :style="{ top: `${top}px` }"
  >
    <div class="grid grid-flow-col grid-rows-[auto_auto] auto-cols-[160px] gap-x-[24px]">
      <template
        v-for="(mod, modIndex) in menu.modules"
        :key="modIndex"
      >
        <div class="flex items-center gap-[6px] px-[10px] pb-[10px]">
          <span
            v-if="mod.title"
            class="text-[16px] text-black/88"
          >{{ mod.title }}</span>
          <span
            v-if="mod.badge"
            class="flex items-center gap-[2px] text-[12px] text-[#fa8c16]"
          >
            <ui-icon
              name="route"
              :size="13"
            />
            {{ mod.badge }}
          </span>
        </div>
        <div class="flex flex-col gap-[8px]">
          <div
            v-for="action in visibleActions(mod)"
            :key="action.path"
            class="flex w-full h-[36px] items-center justify-between rounded-[3px] overflow-hidden text-[#333] cursor-pointer"
            @click="go(action.path)"
          >
            <div
              class="w-full h-full leading-[36px] pl-[10px] transition-colors duration-[120ms] bg-[rgb(248,250,250)] hover:text-[#1677ff]"
              :class="
                plusVisible(action)
                  ? 'hover:bg-[rgb(240,242,242)]'
                  : 'hover:bg-[rgb(246,247,247)]'
              "
            >
              {{ action.label }}
            </div>
            <div
              v-if="plusVisible(action)"
              role="button"
              :title="action.plus!.label"
              :aria-label="action.plus!.label"
              class="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-r-[3px] text-[#8c8c8c] transition-colors duration-[120ms] bg-[rgb(248,250,250)] hover:bg-[rgb(240,242,242)] hover:text-[#1677ff]"
              @click.stop="go(action.plus!.path)"
            >
              <ui-icon
                name="plus"
                :size="24"
              />
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
