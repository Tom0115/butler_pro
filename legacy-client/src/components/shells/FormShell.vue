<script setup lang="ts">
defineOptions({ name: 'FormShell' });

/**
 * 表单型页面公共布局：内容区滚动（NScrollbar）+ 可选固定底栏（#footer 插槽）。
 * 滚动边界保留在页面内部（页签保活时滚动位置随 DOM 保留），main 布局不做全局滚动。
 */
const props = withDefaults(
  defineProps<{
    /** 内容区内边距等类 */
    contentClass?: string;
    // 竖向滚动条轨道相对容器右缘的位移 px：正值 = 向卡片内缩，负值 = 向外悬挂进 main 右侧的灰缝
    // （贴窗口缘方向，MainLayout 的 main 已为此放开 overflow-hidden）。缺省 -8 = 悬挂出卡片外 8px
    // （2026-10-08 全站统一外挂定稿，首例商品表单）；0 = naive 默认贴容器右缘（要内嵌时显式传 0）。
    // 纯绘制层平移：轨道元素整体平移、可点区域随动，滚动几何与 footer 布局零改动
    railInset?: number;
  }>(),
  { contentClass: 'px-[60px] py-[30px]', railInset: -8 },
);

// rail 位移经 naive 的 verticalRailStyle 下发（内部 Scrollbar 声明并合并进 rail 行内 style，公开层经
// 单根 fallthrough 透传）——声明式 prop，比 scoped CSS/CSS 变量选择器直接（坑㉞）。
// 根常开 overflow: visible（+ min-h-0 压住 flex 自动最小高度，坑㉖）：naive 根默认 hidden，
// 悬挂出容器右缘的 rail 会被裁掉——EntryTable 配置面板同款解法；滚动边界仍在内层 container，不受影响
const railStyle = computed(() => (props.railInset ? { right: `${props.railInset}px` } : undefined));
</script>

<template>
  <div class="flex h-full min-h-0 w-full flex-col">
    <n-scrollbar
      class="min-h-0 flex-1"
      style="overflow: visible"
      :vertical-rail-style="railStyle"
    >
      <div :class="contentClass">
        <slot />
      </div>
    </n-scrollbar>
    <!-- rounded-b-inner-xl：footer 白底直角会盖掉 main 卡 rounded-xl 的底角（main 不可
         overflow-hidden——悬挂滚动条所需），由 footer 自持内径圆弧（= 12 − 1px 边框） -->
    <div
      v-if="$slots.footer"
      class="flex flex-none items-center justify-center gap-3 rounded-b-inner-xl border-t border-line-weak bg-surface px-5 py-3"
    >
      <slot name="footer" />
    </div>
  </div>
</template>
