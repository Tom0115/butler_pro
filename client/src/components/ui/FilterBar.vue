<script setup lang="ts">
import { NButton } from 'naive-ui';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
defineOptions({ name: 'FilterBar' });

/**
 * 列表筛选行（站点级模式单源，2026-10-06 收编"筛选折叠区"）：一行 = 左 #default 页面
 * 自定义控件 + 右 #before-search + 关键词搜索（草稿值，回车/点搜索 emit search 由父级
 * apply）+ 可选"筛选"折叠开关；#advanced 槽存在才出开关（无槽页面零变化），展开区渲染
 * 在行下方（结构化条件即时生效，商品列表 2026-10-06 起同源）。activeCount = 已激活的
 * 高级条件数——"哪些算非默认"由页面定义（组件不猜），折叠态按钮亮 primary + 计数，
 * 一眼可见"列表被筛过"
 */
withDefaults(
  defineProps<{
    /** 关键词（草稿值） */
    value?: string;
    placeholder?: string;
    /** 搜索框悬停提示（SearchInput title，如多关键词语法说明） */
    title?: string;
    /** 搜索框宽（默认 300px；占位文案长可放宽） */
    searchWidth?: string;
    /** 已激活的高级条件数（折叠态按钮 primary + 计数徽标） */
    activeCount?: number;
  }>(),
  { value: '', placeholder: '请输入关键词', title: undefined, searchWidth: '300px', activeCount: 0 },
);
const emit = defineEmits<{ search: []; 'update:value': [v: string] }>();
const slots = useSlots();
// 展开态组件自持（页面无程序控制诉求）；切换按钮/徽标语义见上方组件注释
const open = ref(false);
</script>

<template>
  <div class="flex flex-col">
    <div class="flex flex-wrap items-center justify-between gap-[12px]">
      <div class="flex flex-wrap items-center gap-[16px]">
        <slot />
      </div>
      <div class="flex items-center gap-[12px]">
        <slot name="before-search" />
        <search-input
          :value="value"
          :placeholder="placeholder"
          :title="title"
          :style="{ width: searchWidth }"
          @update:value="(v: string) => emit('update:value', v)"
          @keyup.enter="emit('search')"
          @search="emit('search')"
        />
        <n-button
          v-if="slots.advanced"
          text
          icon-placement="right"
          :type="open || activeCount > 0 ? 'primary' : 'default'"
          @click="open = !open"
        >
          筛选{{ activeCount > 0 ? ` ·${activeCount}` : '' }}
          <template #icon>
            <ui-icon
              name="chevron-down"
              :size="14"
              class="transition-transform duration-200"
              :class="open ? 'rotate-180' : undefined"
            />
          </template>
        </n-button>
      </div>
    </div>
    <!-- 展开区：结构化条件即时生效（v-show 保挂载不闪重渲染，输入控件状态不丢） -->
    <div
      v-show="open"
      class="mt-[12px] flex flex-wrap items-center gap-x-[32px] gap-y-[10px]"
    >
      <slot name="advanced" />
    </div>
  </div>
</template>
