<script setup lang="ts">
import { computed } from 'vue';
import { NCascader } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { catalogApi } from '../../api/catalog';

const props = withDefaults(
  defineProps<{
    value?: number[] | null;
    placeholder?: string;
    allowClear?: boolean;
    /** 弹窗场景传 false，避免弹窗未开就请求；默认挂载即拉 */
    enabled?: boolean;
  }>(),
  { allowClear: true, enabled: true },
);

const emit = defineEmits<{ 'update:value': [value: number[] | null] }>();

/**
 * 商品分类级联选择（两级，任意级可选）：内聚 categoryTree 查询与选项映射，
 * 商品列表 / 商品编辑 / 实时库存 / 盘点范围共用一份查询缓存（key ['catalog','category','tree']，
 * 前缀与分类维护页一致，分类增删改后统一失效）。
 */
const { data } = useQuery({
  queryKey: ['catalog', 'category', 'tree'],
  queryFn: () => catalogApi.categoryTree({}),
  enabled: computed(() => props.enabled),
});

const options = computed(() =>
  (data.value?.list ?? []).map((p) => ({
    value: p.id,
    label: p.name,
    children: p.children.length ? p.children.map((c) => ({ value: c.id, label: c.name })) : undefined,
  })),
);
</script>

<template>
  <NCascader
    :value="value ?? null"
    :options="options"
    :placeholder="placeholder"
    :clearable="allowClear"
    :leaf-only="false"
    @update:value="(v: number[] | number | null) => emit('update:value', v == null ? null : (v as number[]))"
  />
</template>
