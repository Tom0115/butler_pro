<script setup lang="ts">
import { NSelect } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { partnerApi } from '@/api/partner';
import { toastError, toastSuccess } from '@/api/toast';
defineOptions({ name: 'CustomerSelect' });

const props = withDefaults(
  defineProps<{
    value?: number | null;
    /** 弹窗场景传 false，避免弹窗未开时就拉选项；默认挂载即拉 */
    enabled?: boolean;
    placeholder?: string;
    allowClear?: boolean;
    /** 含停用客户（收款登记等存量往来场景需要可选已停用客户）；默认只拉启用（开单新引用口径） */
    includeDisabled?: boolean;
    /** 随手建（2026-09-24，开单场景）：输入无匹配时注入"新建客户「xx」"选项，选中即建并选中 */
    allowCreate?: boolean;
  }>(),
  { enabled: true, includeDisabled: false, allowCreate: false },
);

const emit = defineEmits<{ 'update:value': [value: number | undefined] }>();

// 小集合一次拉全，filterable 本地过滤；散客可留空。
// 默认仅启用客户（停用 = 退出开单候选，2026-09-24）；includeDisabled 场景拉全量
const { data, isFetching } = useQuery({
  queryKey: computed(() => ['partner', 'customer', 'options', props.includeDisabled]),
  queryFn: () =>
    partnerApi.customerList({
      page: 1,
      pageSize: 100,
      ...(props.includeDisabled ? {} : { status: 'enabled' as const }),
    }),
  enabled: computed(() => props.enabled),
});

const baseOptions = computed(() => (data.value?.list ?? []).map((c) => ({ value: c.id, label: c.name })));

// 随手建：输入关键词无命中时置顶注入"新建"虚项（value 用 create: 前缀字符串区分真 id；
// 选中后走 ensure 建档换回真 id）。有命中不注入——防顺手点建造成重档
const CREATE_PREFIX = 'create:';
const keyword = ref('');
const options = computed(() => {
  const kw = keyword.value.trim();
  if (!props.allowCreate || !kw) return baseOptions.value;
  const hit = baseOptions.value.some((o) => o.label.includes(kw));
  if (hit) return baseOptions.value;
  return [{ value: CREATE_PREFIX + kw, label: `新建客户「${kw}」` }, ...baseOptions.value];
});

const queryClient = useQueryClient();
const { mutateAsync: ensureAsync } = useMutation({
  mutationFn: (name: string) => partnerApi.customerEnsure({ name }),
  onSuccess: (r) => {
    toastSuccess(r.created ? `已建档客户「${r.name}」` : `已选择「${r.name}」`);
    void queryClient.invalidateQueries({ queryKey: ['partner', 'customer'] });
  },
});

async function onUpdate(v: number | string | null) {
  if (typeof v === 'string' && v.startsWith(CREATE_PREFIX)) {
    const name = v.slice(CREATE_PREFIX.length).trim();
    if (!name) return;
    try {
      const r = await ensureAsync(name);
      emit('update:value', r.id);
    } catch {
      // 业务错误（停用撞名等）已由拦截器 toast；选值不动
      toastError('建档未成功');
    }
    return;
  }
  emit('update:value', (v as number | null) ?? undefined);
}
</script>

<template>
  <n-select
    :value="value ?? null"
    filterable
    :allow-clear="allowClear ?? false"
    :placeholder="placeholder"
    :options="options"
    :loading="isFetching"
    @update:value="onUpdate"
    @search="(kw: string) => (keyword = kw)"
  />
</template>
