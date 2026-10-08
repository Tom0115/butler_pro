<script setup lang="ts">
defineOptions({ name: 'ListShell' });

// 列表壳（2026-10-07 header 退役——页标题职责移交全局页签/菜单，主操作走 toolbar 右区）：
// stat（统计带）→ filter（检索带）→ toolbar（动作带：左 toolbar / 右 toolbar-right）→ 内容。
// hasRows = 上方有任一横带时内容区免上内边距（横带自带分隔），一条不占时补 pt-3 做呼吸位
const slots = useSlots();
const hasRows = computed(() => !!(slots.stat || slots.filter || slots.toolbar || slots['toolbar-right']));
</script>

<template>
  <!-- rounded-inner-xl：main 卡 12px 外径 - 1px 边框的内径，白底页根与卡角严格嵌套
       （main 不可 overflow-hidden——FormShell 悬挂轨道出界所需，角由页根自持） -->
  <div class="flex-1 min-h-0 rounded-inner-xl bg-surface flex flex-col overflow-hidden">
    <div
      v-if="$slots.stat"
      class="flex-none border-b border-line-weak"
    >
      <slot name="stat" />
    </div>

    <div
      v-if="$slots.filter"
      class="flex-none px-4 py-3"
      :class="{ 'border-b border-line-weak': $slots.toolbar || $slots['toolbar-right'] }"
    >
      <slot name="filter" />
    </div>

    <n-flex
      v-if="$slots.toolbar || $slots['toolbar-right']"
      justify="space-between"
      class="px-4 py-4"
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
      :class="hasRows ? 'px-4 pb-4' : 'px-4 pt-3 pb-4'"
    >
      <slot />
    </n-flex>
  </div>
</template>
