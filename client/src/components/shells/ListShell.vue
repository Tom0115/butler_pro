<script setup lang="ts">
defineOptions({ name: 'ListShell' });

// 页头（可选，shadcn 页头模式）：大标题 + 一句话说明 + 右侧主操作；不传 title 且无 actions 时不占位
const props = withDefaults(defineProps<{ title?: string; description?: string }>(), {
  title: '',
  description: '',
});
const slots = useSlots();
const hasHeader = computed(() => !!props.title || !!slots.actions);
const hasRows = computed(() => !!(slots.stat || slots.filter || slots.toolbar));
</script>

<template>
  <!-- rounded-inner-xl：main 卡 12px 外径 - 1px 边框的内径，白底页根与卡角严格嵌套
       （main 不可 overflow-hidden——FormShell 悬挂轨道出界所需，角由页根自持） -->
  <div class="flex-1 min-h-0 rounded-inner-xl bg-white flex flex-col overflow-hidden">
    <div
      v-if="hasHeader"
      class="flex flex-none items-start justify-between gap-[16px] px-[16px] pt-[16px] pb-[16px]"
    >
      <div class="min-w-0">
        <h2 class="text-2xl font-semibold leading-tight tracking-tight text-zinc-900">
          {{ title }}
        </h2>
        <p
          v-if="description"
          class="mt-[4px] text-sm text-zinc-500"
        >
          {{ description }}
        </p>
      </div>
      <div class="flex flex-none items-center gap-[8px] pt-[4px]">
        <slot name="actions" />
      </div>
    </div>

    <div
      v-if="$slots.stat"
      class="flex-none border-b border-zinc-100"
    >
      <slot name="stat" />
    </div>

    <div
      v-if="$slots.filter"
      class="flex-none px-[16px] py-[12px]"
      :class="{ 'border-b border-zinc-100': $slots.toolbar || $slots['toolbar-right'] }"
    >
      <slot name="filter" />
    </div>

    <n-flex
      v-if="$slots.toolbar || $slots['toolbar-right']"
      justify="space-between"
      class="px-[16px] py-[16px]"
    >
      <n-flex>
        <slot name="toolbar" />
      </n-flex>
      <n-flex>
        <slot name="toolbar-right" />
      </n-flex>
    </n-flex>

    <!-- min-h-0 必须有：flex 子项默认 min-height:auto 不肯缩到内容以下，窗口变矮时内容区
         会撑破外层 overflow-hidden 被裁、且无处出滚动条（坑㉟ 家族，2026-10-03 商品列表实测） -->
    <n-flex
      vertical
      class="flex-1 min-h-0"
      :class="hasRows ? 'px-[16px] pb-[16px]' : 'px-[16px] pt-[12px] pb-[16px]'"
    >
      <slot />
    </n-flex>
  </div>
</template>
