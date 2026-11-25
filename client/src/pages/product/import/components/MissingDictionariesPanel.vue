<script setup lang="ts">
import { NButton, NTag } from 'naive-ui';
import { toastSuccess } from '@/api/toast';
import type { ImportMissingDictionaryDto } from '../import-types';

defineOptions({ name: 'MissingDictionariesPanel' });

const props = defineProps<{ missing: ImportMissingDictionaryDto }>();

function copy() {
  const lines: string[] = [];
  if (props.missing.brands.length) lines.push(`缺少品牌：${props.missing.brands.join('、')}`);
  if (props.missing.units.length) lines.push(`缺少单位：${props.missing.units.join('、')}`);
  if (props.missing.categories.length) {
    lines.push(`缺少分类：${props.missing.categories.map((c) => c.path).join('、')}`);
  }
  if (!lines.length) return;
  void navigator.clipboard?.writeText(lines.join('\n')).then(() => toastSuccess('缺失清单已复制'));
}

const hasAny = () =>
  props.missing.brands.length + props.missing.units.length + props.missing.categories.length > 0;
</script>

<template>
  <div
    v-if="hasAny()"
    class="rounded-lg border border-[var(--warning-color)]/40 bg-[var(--warning-color)]/5 p-4"
  >
    <div class="mb-2 flex items-center justify-between">
      <div class="font-medium text-[var(--warning-color)]">
        缺少以下主数据，请先在对应管理中补建，补建后重新预检
      </div>
      <n-button
        size="tiny"
        @click="copy"
      >
        复制清单
      </n-button>
    </div>
    <div
      v-if="missing.brands.length"
      class="mb-1 flex flex-wrap items-center gap-1"
    >
      <span class="text-xs text-[var(--text-color-3)]">品牌：</span>
      <n-tag
        v-for="b in missing.brands"
        :key="b"
        size="small"
      >
        {{ b }}
      </n-tag>
    </div>
    <div
      v-if="missing.units.length"
      class="mb-1 flex flex-wrap items-center gap-1"
    >
      <span class="text-xs text-[var(--text-color-3)]">单位：</span>
      <n-tag
        v-for="u in missing.units"
        :key="u"
        size="small"
      >
        {{ u }}
      </n-tag>
    </div>
    <div
      v-if="missing.categories.length"
      class="flex flex-wrap items-center gap-1"
    >
      <span class="text-xs text-[var(--text-color-3)]">分类：</span>
      <n-tag
        v-for="c in missing.categories"
        :key="c.path"
        size="small"
      >
        {{ c.path }}
      </n-tag>
    </div>
  </div>
</template>
