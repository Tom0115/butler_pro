<script setup lang="ts">
import { computed } from 'vue';
import { NScrollbar } from 'naive-ui';
defineOptions({ name: 'FormShell' });

/**
 * 表单型页面公共布局：内容区滚动（NScrollbar）+ 可选固定底栏（#footer 插槽）。
 * 滚动边界保留在页面内部（页签保活时滚动位置随 DOM 保留），main 布局不做全局滚动。
 */
const props = withDefaults(
  defineProps<{
    /** 内容区内边距等类 */
    contentClass?: string;
    // 竖向滚动条轨道距容器右缘的内缩 px（缺省 0 = naive 默认贴容器右缘）。
    // 纯绘制层平移：轨道元素整体内移、可点区域随动，滚动几何与 footer 布局零改动
    railInset?: number;
  }>(),
  { contentClass: 'px-[60px] py-[30px]', railInset: 0 },
);

// rail 内缩走 naive 的 verticalRailStyle（内部 Scrollbar 声明并合并进 rail 行内 style，公开层经单根
// fallthrough 透传）——写成 rail 的行内 right，比 scoped CSS/CSS 变量选择器直接（坑㉞），且只平移轨道、
// 绝不动 wrapper 的 overflow（坑㉖红线），内缩方向永远在容器内无裁剪风险。
// 0/缺省不传该 prop，DOM 与 naive 默认逐像素一致，存量页面零回归
const railStyle = computed(() => (props.railInset > 0 ? { right: `${props.railInset}px` } : undefined));
</script>

<template>
  <div class="flex h-full min-h-0 w-full flex-col">
    <n-scrollbar
      class="flex-1"
      :vertical-rail-style="railStyle"
    >
      <div :class="contentClass">
        <slot />
      </div>
    </n-scrollbar>
    <div
      v-if="$slots.footer"
      class="flex flex-none items-center justify-center gap-[12px] border-t border-[#f0f0f0] bg-white px-[20px] py-[12px]"
    >
      <slot name="footer" />
    </div>
  </div>
</template>
