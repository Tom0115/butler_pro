<script setup lang="ts">
import { NSelect } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { useDebounced } from '@/composables/use-debounced';
import { productApi } from '@/api/product';
import type { ProductDto } from '@butler/api-contracts';
defineOptions({ name: 'ProductSelect' });

const props = withDefaults(
  defineProps<{
    value?: number | null;
    /** 选中回调（带完整商品档案，供带出最近进价等场景） */
    onPick?: (product: ProductDto | undefined) => void;
    /** 弹窗场景传 false，避免弹窗未开就请求；默认挂载即启用 */
    enabled?: boolean;
    /** 仅启用商品（开单/采购场景） */
    onlyEnabled?: boolean;
    placeholder?: string;
    /** 搜索空态用组件内建提示（"搜索中…"/"无匹配商品"，采购开单口径）；默认原生空态 */
    searchHints?: boolean;
    /**
     * 编辑回显：注入当前单据已选商品，保证 Select 显示名称
     * （远程搜索结果不含未搜到的已选商品时补位）
     */
    extraOptions?: Array<{
      productId: number;
      productCode: string;
      productName: string;
      spec: string | null;
    }>;
  }>(),
  {
    value: null,
    onPick: undefined,
    extraOptions: undefined,
    enabled: true,
    onlyEnabled: false,
    placeholder: '输入编码/名称/拼音搜索商品',
  },
);

const emit = defineEmits<{ 'update:value': [value: number | undefined] }>();

const search = ref('');
const debouncedSearch = useDebounced(search, 300);

function setSearch(v: string) {
  search.value = v;
}

// 商品远程搜索：输入编码/名称/拼音多关键词，300ms 防抖拉候选（开单/采购/退货通用）
const { data, isFetching } = useQuery({
  queryKey: ['product', 'options', { q: debouncedSearch, onlyEnabled: computed(() => props.onlyEnabled) }],
  queryFn: () =>
    productApi.productList({
      page: 1,
      pageSize: 20,
      status: props.onlyEnabled ? 'enabled' : undefined,
      keywords: debouncedSearch.value || undefined,
    }),
  enabled: computed(() => props.enabled),
});

const options = computed(() => {
  const map = new Map<number, { value: number; label: string }>();
  for (const p of data.value?.list ?? []) {
    map.set(p.id, { value: p.id, label: `${p.code} ${p.name}${p.spec ? ` ${p.spec}` : ''}` });
  }
  for (const it of props.extraOptions ?? []) {
    if (!map.has(it.productId)) {
      map.set(it.productId, {
        value: it.productId,
        label: `${it.productCode} ${it.productName}${it.spec ? ` ${it.spec}` : ''}`,
      });
    }
  }
  return [...map.values()];
});

function handleChange(v: number | null) {
  emit('update:value', v ?? undefined);
  if (props.onPick) {
    const picked = (data.value?.list ?? []).find((p) => p.id === v);
    props.onPick(picked);
  }
}
</script>

<template>
  <n-select
    :value="value ?? null"
    filterable
    :filter="() => true"
    :placeholder="placeholder"
    :options="options"
    :loading="isFetching"
    @search="setSearch"
    @update:value="handleChange"
  >
    <template
      v-if="searchHints"
      #empty
    >
      {{ isFetching ? '搜索中…' : '无匹配商品' }}
    </template>
  </n-select>
</template>
