<script setup lang="ts">
import { NButton, NInput, NInputGroup } from 'naive-ui';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
defineOptions({ name: 'SearchInput' });

/**
 * 搜索框统一组件：NInput + 按钮形态为默认（NInputGroup 无缝拼接主色"搜索"按钮，
 * 点击触发 search 事件，与回车等效）；"即输即搜 / 内联小搜索"场景显式传
 * :search-button="false" 退回放大镜图标形态。
 * 只承载关键字文本本身——防抖、翻页复位、回车应用等仍由页面接线；
 * 宽度由使用方经 class/style 指定（单根节点，属性透传到根元素）。
 */
withDefaults(
  defineProps<{
    /** 受控关键字文本；null/undefined 视为空（兼容可选筛选字段） */
    value?: string | null;
    placeholder?: string;
    disabled?: boolean;
    size?: 'small' | 'medium' | 'large';
    /** 按钮形态（默认开启）：false = 退回右端放大镜图标形态（即输即搜型页面用） */
    searchButton?: boolean;
    /**
     * 输入上限（2026-10-26）：与契约侧 searchKeyword 的上限对齐，默认取 100。
     * 即输即搜的页面（品牌/单位/分类）会在防抖后自动发请求，超长会先撞契约校验
     * ——拦在输入框比"敲到 101 字才弹校验提示"更省事；纯按钮形态无副作用。
     */
    maxLength?: number;
  }>(),
  {
    value: '',
    placeholder: '搜索',
    disabled: false,
    size: 'medium',
    searchButton: true,
    maxLength: 100,
  },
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
      :maxlength="maxLength"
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
    :maxlength="maxLength"
    clearable
    @update:value="(v: string) => emit('update:value', v)"
  >
    <template #suffix>
      <ui-icon
        name="search"
        :size="16"
        class="text-(--n-icon-color)"
      />
    </template>
  </n-input>
</template>
