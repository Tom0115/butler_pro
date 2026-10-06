<script setup lang="ts">
import { NButton } from 'naive-ui';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
defineOptions({ name: 'UiSearchBar' });

/**
 * 列表检索行（站点级模式单源；2026-10-06 定稿现形态并自 FilterBar 更名——两轮瘦身去
 * #default 左区槽与 #before-search 槽后组件不再承载任何页面筛选控件，职责收敛为
 * 搜索为主、筛选折叠为辅，旧名会误导往里塞筛选控件）。命名层级：SearchInput = 裸输入
 * 控件（原子），SearchBar = 检索行（组合）。关键词草稿值回车/点搜索 emit search 由父级
 * apply；#advanced 槽存在才出"筛选"开关（无槽页面零变化），展开区渲染在行下方（结构化
 * 条件即时生效，页面筛选控件一律放本组件外自布局）。activeCount = 已激活的高级条件数
 * ——"哪些算非默认"由页面定义（组件不猜），折叠态按钮亮 primary + 计数，一眼可见
 * "列表被筛过"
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
    <div class="flex flex-wrap items-center gap-[12px]">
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
    <!-- 展开区：结构化条件即时生效（v-show 保挂载不闪重渲染，输入控件状态不丢） -->
    <div
      v-show="open"
      class="mt-[12px] flex flex-wrap items-center gap-x-[32px] gap-y-[10px]"
    >
      <slot name="advanced" />
    </div>
  </div>
</template>
