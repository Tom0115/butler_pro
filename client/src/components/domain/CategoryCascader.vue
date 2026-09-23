<script setup lang="ts">
import { NCascader, type CascaderOption } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import type { CategoryNode } from '@butler/api-contracts';
import { catalogApi } from '@/api/catalog';
defineOptions({ name: 'CategoryCascader' });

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
 * 商品分类级联选择（多级树，5 级封顶，任意级可选）：内聚 categoryTree 查询与选项映射，
 * 商品列表 / 商品编辑 / 实时库存 / 盘点范围共用一份查询缓存（key ['catalog','category','tree']，
 * 前缀与分类面板一致，分类增删改后统一失效）。
 */
const { data } = useQuery({
  queryKey: ['catalog', 'category', 'tree'],
  queryFn: () => catalogApi.categoryTree({}),
  enabled: computed(() => props.enabled),
});

const byParent = computed(() => {
  const m = new Map<number | null, CategoryNode[]>();
  for (const n of data.value?.list ?? []) {
    const bucket = m.get(n.parentId);
    if (bucket) bucket.push(n);
    else m.set(n.parentId, [n]);
  }
  return m;
});

const options = computed(() => {
  const build = (parentId: number | null): CascaderOption[] =>
    (byParent.value.get(parentId) ?? []).map((n) => {
      const children = build(n.id);
      return {
        value: n.id,
        label: n.name,
        // 停用分类灰显禁选（不隐藏：历史商品的分类值得展示，子级仍可达）
        disabled: n.status === 'disabled',
        ...(children.length ? { children } : {}),
      };
    });
  return build(null);
});

// NCascader 单选模式的 value 是**标量**（选中项 id），不是路径数组；本组件对外契约保持
// number[]（根→选中项的路径，消费方取末位即选中 id），在此做双向归一：
// 入：路径末位 → 标量喂给 naive；出：naive 标量 → 沿 parentId 上溯还原为路径数组
const byId = computed(() => new Map((data.value?.list ?? []).map((n) => [n.id, n])));
const naiveValue = computed(() =>
  props.value?.length ? (props.value[props.value.length - 1] ?? null) : null,
);
function pathOf(id: number): number[] {
  const path: number[] = [];
  let cur: number | null = id;
  for (let i = 0; i < 6 && cur != null; i++) {
    path.unshift(cur);
    cur = byId.value.get(cur)?.parentId ?? null;
  }
  return path;
}
function onUpdate(v: number | number[] | string | null) {
  if (v == null) {
    emit('update:value', null);
    return;
  }
  const id = Array.isArray(v) ? Number(v[v.length - 1]) : Number(v);
  emit('update:value', Number.isFinite(id) ? pathOf(id) : null);
}
</script>

<template>
  <n-cascader
    :value="naiveValue"
    :options="options"
    :placeholder="placeholder"
    :clearable="allowClear"
    :leaf-only="false"
    @update:value="onUpdate"
  />
</template>
