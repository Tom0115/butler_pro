<script setup lang="ts">
import { computed, provide } from 'vue';
import { NButton } from 'naive-ui';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { SEARCH_BAR_OPEN_KEY } from './search-bar-context';
defineOptions({ name: 'UiSearchBar' });

/**
 * 列表检索行（站点级模式单源；2026-10-11 修订为「行为归页面、结构归组件」成对组件范式）——组件 = 搜索 + 筛选开关行为：关键词草稿回车/点搜索 emit search 由父级 apply；`filterable` 才渲染“筛选”开关（箭头动画、开放/激活态亮 primary，`:aria-expanded` 可达性），开关状态经 `v-model:open` 页面持有并 **provide 给配对组件 SearchBarFilters**（provide/inject：零 props 零失联）。**展开区容器由 SearchBarFilters 渲染**（本组件的兄弟节点，默认插槽供条件控件、`#append` 插槽放第一行常驻件如视图开关）——筛选容器块级文档流，全宽推挤表格、零定位；容器不收进本组件内部（组件盒宽随所处 flex 项收窄，展开区会被困在搜索框下方窄盒里换行，且全宽定位方案必然脱离文档流盖内容——2026-10-06 复现过的否决理由，成对组件正是为绕开它）。activeCount = 已激活的高级条件数（哪些算非默认由页面定义——组件不猜，折叠态按钮亮 primary + 计数，一眼可见“列表被筛过”）；`pending` = 页面表单模式下的待应用草稿提示（填了还没查），开关点亮引导点开筛选区
 */
const props = withDefaults(
  defineProps<{
    /** 关键词（草稿值） */
    value?: string;
    placeholder?: string;
    /** 搜索框悬停提示（SearchInput title，如多关键词语法说明） */
    title?: string;
    /** 搜索框宽（默认 300px；占位文案长可放宽） */
    searchWidth?: string;
    /** 渲染"筛选"开关（页面有高级条件行才开；无则零变化） */
    filterable?: boolean;
    /** 筛选开区展开态（v-model，页面持有并自渲染展开区） */
    open?: boolean;
    /** 已激活的高级条件数（折叠态按钮 primary + 计数徽标） */
    activeCount?: number;
    /** 有待应用的草稿条件（表单模式页面传：折叠态开关点亮提示"填了还没查"，日期即时类不适用） */
    pending?: boolean;
  }>(),
  {
    value: '',
    placeholder: '请输入关键词',
    title: undefined,
    searchWidth: '300px',
    filterable: false,
    open: false,
    activeCount: 0,
    pending: false,
  },
);
const emit = defineEmits<{ search: []; 'update:value': [v: string]; 'update:open': [v: boolean] }>();

// 展开态下放给配对组件 SearchBarFilters（provide/inject 成对组件范式：零 props 零失联）
provide(SEARCH_BAR_OPEN_KEY, computed(() => props.open));
</script>

<template>
  <div class="flex flex-wrap items-center gap-3">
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
      v-if="filterable"
      text
      icon-placement="right"
      :type="open || activeCount > 0 || pending ? 'primary' : 'default'"
      :aria-expanded="open"
      @click="emit('update:open', !open)"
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
    <!-- 第一行尾部常驻件插槽（视图开关 checkbox 等）：布局归组件，页面只供控件 -->
    <slot name="append" />
  </div>
</template>
