<script setup lang="ts">
import { NButton } from 'naive-ui';
import AppIcon from '@/components/app-icon/AppIcon.vue';
import SearchInput from '@/components/search-input/SearchInput.vue';
defineOptions({ name: 'FilterBar' });

/** 列表筛选行：左侧页面自定义筛选（#default），右侧关键词搜索 + 可选"高级查询"展开开关 */
withDefaults(
  defineProps<{
    /** 关键词（草稿值，回车/点搜索时由父级 apply） */
    value?: string;
    placeholder?: string;
    /** 是否显示"高级查询"展开开关 */
    expandable?: boolean;
    expand?: boolean;
  }>(),
  { value: '', placeholder: '请输入关键词', expandable: false, expand: false },
);
const emit = defineEmits<{
  search: [];
  'update:value': [v: string];
  'update:expand': [v: boolean];
}>();
</script>

<template>
  <div class="flex flex-wrap items-center justify-between gap-[12px]">
    <div class="flex flex-wrap items-center gap-[16px]">
      <slot />
    </div>
    <div class="flex items-center gap-[12px]">
      <slot name="before-search" />
      <search-input
        :value="value"
        :placeholder="placeholder"
        search-button
        style="width: 300px"
        @update:value="(v: string) => emit('update:value', v)"
        @keyup.enter="emit('search')"
        @search="emit('search')"
      />
      <n-button
        v-if="expandable"
        text
        :type="expand ? 'primary' : 'default'"
        icon-placement="right"
        @click="emit('update:expand', !expand)"
      >
        高级查询
        <template #icon>
          <app-icon
            name="chevron-down"
            :size="14"
            class="transition-transform duration-200"
            :class="expand ? 'rotate-180' : undefined"
          />
        </template>
      </n-button>
    </div>
  </div>
</template>
