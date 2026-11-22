<script setup lang="ts">
import { NCascader, type CascaderOption } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { CATEGORY_MAX_LEVEL, type CategoryNodeDto } from '@butler/api-contracts';
import { masterDataApi } from '@/api/master-data';
defineOptions({ name: 'CategoryCascader' });

const props = withDefaults(
  defineProps<{
    value?: number[] | null;
    placeholder?: string;
    allowClear?: boolean;
    /** 弹窗场景传 false，避免弹窗未开就请求；默认挂载即拉 */
    enabled?: boolean;
  }>(),
  { value: undefined, placeholder: undefined, allowClear: true, enabled: true },
);

const emit = defineEmits<{ 'update:value': [value: number[] | null] }>();

/**
 * 商品分类级联选择（多级树，5 级封顶，任意级可选）：内聚 categoryTree 查询与选项映射，
 * 商品列表 / 商品编辑 / 实时库存 / 盘点范围共用一份查询缓存（key ['master-data','category','tree']，
 * 前缀与分类面板一致，分类增删改后统一失效）。
 */
const { data } = useQuery({
  queryKey: ['master-data', 'category', 'tree'],
  queryFn: () => masterDataApi.categoryTree({}),
  enabled: computed(() => props.enabled),
});

const byParent = computed(() => {
  const m = new Map<number | null, CategoryNodeDto[]>();
  for (const n of data.value?.list ?? []) {
    const bucket = m.get(n.parentId);
    if (bucket) bucket.push(n);
    else m.set(n.parentId, [n]);
  }
  return m;
});

// 深度护栏（2026-10-30）：真库有 FK + 服务层防环，正常数据不会成环；但递归组树没有上限时，
// 一行脏数据（手工 SQL / 将来放开导入）就够栈溢出，整页白屏。分类最深 5 级，越界即截断。
const options = computed(() => {
  const build = (parentId: number | null, depth: number): CascaderOption[] => {
    if (depth > CATEGORY_MAX_LEVEL) return [];
    return (byParent.value.get(parentId) ?? []).map((n) => {
      const children = build(n.id, depth + 1);
      return {
        value: n.id,
        label: n.name,
        ...(children.length ? { children } : {}),
      };
    });
  };
  return build(null, 1);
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
  // 上溯次数按层级上限给（+1 余量），不写死魔法数字
  for (let i = 0; i <= CATEGORY_MAX_LEVEL && cur != null; i++) {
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

// 悬空值自愈（2026-10-30）：分类在别处被删后，消费方（库存筛选 / 商品编辑）手里可能还留着
// 那个 id——筛选结果是空表且无任何提示，编辑框显示成一个裸数字。树数据到手后若末位已不存在，
// 主动清空一次。map 为空（首次加载中）时不动手，否则会把用户刚选的值误清。
watch(
  [byId, () => props.value],
  ([map, value]) => {
    if (!map.size || !value?.length) return;
    const last = value[value.length - 1];
    if (last == null || !map.has(last)) emit('update:value', null);
  },
  { immediate: true },
);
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
