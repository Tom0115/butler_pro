<script setup lang="ts">
import { NSelect } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { partnerApi } from '@/api/partner';
defineOptions({ name: 'CustomerSelect' });

const props = withDefaults(
  defineProps<{
    value?: number | null;
    /** 弹窗场景传 false，避免弹窗未开时就拉选项；默认挂载即拉 */
    enabled?: boolean;
    placeholder?: string;
    allowClear?: boolean;
  }>(),
  { enabled: true },
);

const emit = defineEmits<{ 'update:value': [value: number | undefined] }>();

// 小集合一次拉全，filterable 本地过滤；散客可留空
const { data, isFetching } = useQuery({
  queryKey: ['partner', 'customer', 'options'],
  queryFn: () => partnerApi.customerList({ page: 1, pageSize: 100 }),
  enabled: computed(() => props.enabled),
});

const options = computed(() => (data.value?.list ?? []).map((c) => ({ value: c.id, label: c.name })));
</script>

<template>
  <n-select
    :value="value ?? null"
    filterable
    :allow-clear="allowClear ?? false"
    :placeholder="placeholder"
    :options="options"
    :loading="isFetching"
    @update:value="(v: number | null) => emit('update:value', v ?? undefined)"
  />
</template>
