<script setup lang="ts">
import { NSelect } from 'naive-ui';
import type { SelectOption } from 'naive-ui';
import { CUSTOMER_STATUS } from '@butler/api-contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { customerApi } from '@/api/customer';
import { toastError, toastSuccess } from '@/api/toast';
defineOptions({ name: 'CustomerSelect' });

const props = withDefaults(
  defineProps<{
    value?: string | null;
    /** 弹窗场景传 false，避免弹窗未开时就拉选项；默认挂载即拉 */
    enabled?: boolean;
    placeholder?: string;
    allowClear?: boolean;
    /** 停用客户可选（筛选/对账等存量往来场景，2026-11-26 起服务端恒全量、本 prop 只决定可选/灰显）；
     *  默认灰显禁选 + 标「（已停用）」（开单新引用口径，编辑老单已挂停用客户不丢回显） */
    includeDisabled?: boolean;
    /** 随手建（开单场景）：本地搜索无匹配时注入"新建客户「xx」"选项，选中即建并选中 */
    allowCreate?: boolean;
    /** 置顶"零售散客"选项（散客可空场景 opt-in）：选中即回散客（emit null），
     *  空值时显示为选中态——解决"选了客户没法选回散客"；搜索中不置顶（结果只含命中项） */
    walkin?: boolean;
    /** 置顶"全部"选项（筛选场景 opt-in）：选中即回 null（不筛），空值显示为
     *  选中态——筛选下拉"无筛选"态惯例（frontend.md：显式"全部"选项，替代占位符 + 清除），
     *  搜索中不置顶（结果只含命中项）；与 walkin 同改空值回显，不同时使用 */
    allOption?: boolean;
  }>(),
  {
    value: undefined,
    placeholder: undefined,
    enabled: true,
    includeDisabled: false,
    allowCreate: false,
    walkin: false,
    allOption: false,
  },
);

const emit = defineEmits<{ 'update:value': [value: string | undefined] }>();

const { data, isFetching } = useQuery({
  queryKey: ['customer', 'options'],
  queryFn: () => customerApi.customerOptions(),
  enabled: computed(() => props.enabled),
});

function matchOption(pattern: string, option: SelectOption): boolean {
  const term = pattern.trim().toLowerCase();
  if (!term) return true;
  const token = typeof option.searchToken === 'string' ? option.searchToken.toLowerCase() : '';
  const label = typeof option.label === 'string' ? option.label.toLowerCase() : '';
  return token.includes(term) || label.includes(term);
}

const baseOptions = computed(() => {
  const all = (data.value?.list ?? []).map((c) => {
    const disabled = !props.includeDisabled && c.status === CUSTOMER_STATUS.DISABLED;
    return {
      value: c.id,
      label: disabled ? `${c.name}（已停用）` : c.name,
      disabled,
      searchToken: c.searchToken,
    };
  });
  return props.includeDisabled ? all : all.sort((a, b) => Number(a.disabled) - Number(b.disabled));
});

const keyword = ref('');

const CREATE_PREFIX = 'create:';
const WALKIN = 'walkin';
const ALL = 'all';
const options = computed(() => {
  let base: Array<{ value: number | string; label: string }> = baseOptions.value;
  const kw = keyword.value.trim();
  if (!kw) {
    if (props.walkin) base = [{ value: WALKIN, label: '零售散客' }, ...base];
    if (props.allOption) base = [{ value: ALL, label: '全部' }, ...base];
  }
  if (!props.allowCreate || !kw) return base;
  if (base.some((o) => matchOption(kw, o as SelectOption))) return base;
  return [{ value: CREATE_PREFIX + kw, label: `新建客户「${kw}」` }, ...base];
});

const queryClient = useQueryClient();
const { mutateAsync: ensureAsync } = useMutation({
  mutationFn: (name: string) => customerApi.customerEnsure({ name }),
  onSuccess: (r) => {
    toastSuccess(r.created ? `已建档客户「${r.name}」` : `已选择「${r.name}」`);
    void queryClient.invalidateQueries({ queryKey: ['customer'] });
  },
});

async function onUpdate(v: number | string | null) {
  if (v === WALKIN || v === ALL) {
    // 零售散客 = 散客（customerId 空语义），与 allow-clear 清空等价；全部 = 不筛（同空语义）
    emit('update:value', undefined);
    return;
  }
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
  emit('update:value', (v as string | null) ?? undefined);
}
</script>

<template>
  <n-select
    :value="value ?? (walkin ? WALKIN : allOption ? ALL : null)"
    filterable
    :allow-clear="allowClear ?? false"
    :placeholder="placeholder"
    :options="options"
    :filter="matchOption"
    :loading="isFetching"
    @update:value="onUpdate"
    @search="(kw: string) => (keyword = kw)"
  />
</template>
