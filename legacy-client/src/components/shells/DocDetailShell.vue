<script setup lang="ts">
import { NButton, NSpin } from 'naive-ui';
import DocShell from '@/components/shells/DocShell.vue';

defineOptions({ name: 'DocDetailShell' });

/**
 * 单据详情壳：DocShell + 单头/明细/金额三段固定骨架 + 错误/加载态 + 底部操作槽。
 * 只读文书页共用；页面只供各段内容与按钮条件，段间距/分割线/9 行封顶不各写一套。
 */
withDefaults(
  defineProps<{
    loading: boolean;
    error: boolean;
    backPath: string;
    errorText?: string;
    /** 由页面按按钮条件算好；false 时整条操作栏不渲染 */
    actionsVisible?: boolean;
  }>(),
  { errorText: '单据不存在或已被删除', actionsVisible: true },
);

const router = useRouter();
</script>

<template>
  <doc-shell
    content-class="px-5 pt-5 pb-6"
    actions-align="end"
  >
    <div
      v-if="error"
      class="flex items-center justify-center gap-3 py-[80px] text-base text-weak"
    >
      {{ errorText }}
      <n-button
        size="small"
        @click="router.push(backPath)"
      >
        返回列表
      </n-button>
    </div>
    <div
      v-else-if="loading"
      class="flex justify-center py-[80px]"
    >
      <n-spin />
    </div>
    <template v-else>
      <section class="px-6 py-4">
        <slot name="header" />
      </section>
      <section class="border-t border-(--tbl-border) px-6 py-4">
        <div class="detail-items-cap">
          <slot name="items" />
        </div>
      </section>
      <section class="border-t border-(--tbl-border) px-6 py-4">
        <div class="w-[420px]">
          <slot name="amount" />
        </div>
      </section>
      <section
        v-if="$slots.extra"
        class="border-t border-(--tbl-border) px-6 py-4"
      >
        <slot name="extra" />
      </section>
    </template>
    <template
      v-if="actionsVisible"
      #actions
    >
      <slot name="actions" />
    </template>
  </doc-shell>
</template>

<style scoped>
/* 明细表封顶（与原两页同口径）：正好 9 行，表内滚动；:deep 穿透 slot 内容 */
.detail-items-cap :deep(.pt-root) {
  height: auto;
  /* (表头 + 9 行) × 40 + 合计条 36 + 表格岛边框 2 = 438 */
  max-height: 438px;
}
</style>
