<script setup lang="ts">
import { NButton, NInput, NInputGroup } from 'naive-ui';
import AppIcon from '@/components/app-icon/AppIcon.vue';
defineOptions({ name: 'SearchInput' });

/**
 * 搜索框统一组件：NInput + 最右侧搜索图标 + 可清除（清除 × 悬停时出现在图标左侧）。
 * 只承载关键字文本本身——防抖、翻页复位、回车应用等仍由页面接线；
 * 宽度由使用方经 class/style 指定（单根节点，属性透传到根元素）。
 *
 * 按钮形态（search-button）：输入框右端附加主色"搜索"按钮（NInputGroup 无缝拼接，
 * 点击触发 search 事件，与回车等效），用于"回车/按钮双触发"的应用制搜索页；
 * 未开启时保持放大镜图标形态，全站既有用法零变化。
 */
withDefaults(
  defineProps<{
    /** 受控关键字文本；null/undefined 视为空（兼容可选筛选字段） */
    value?: string | null;
    placeholder?: string;
    disabled?: boolean;
    size?: 'small' | 'medium' | 'large';
    /** 按钮形态：右端附加主色"搜索"按钮 */
    searchButton?: boolean;
  }>(),
  { value: '', placeholder: '搜索', disabled: false, size: 'medium', searchButton: false },
);

const emit = defineEmits<{ 'update:value': [value: string]; search: [] }>();
</script>

<template>
  <n-input-group v-if="searchButton">
    <n-input
      :value="value ?? ''"
      :placeholder="placeholder"
      :disabled="disabled"
      :size="size"
      clearable
      class="flex-1"
      @update:value="(v: string) => emit('update:value', v)"
    />
    <n-button
      type="primary"
      :disabled="disabled"
      @click="emit('search')"
    >
      搜索
    </n-button>
  </n-input-group>
  <n-input
    v-else
    :value="value ?? ''"
    :placeholder="placeholder"
    :disabled="disabled"
    :size="size"
    clearable
    @update:value="(v: string) => emit('update:value', v)"
  >
    <template #suffix>
      <app-icon
        name="search"
        :size="16"
        class="text-(--n-icon-color)"
      />
    </template>
  </n-input>
</template>
