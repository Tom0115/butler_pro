<script setup lang="ts">
import { NSelect } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { CUSTOMER_STATUS } from '@butler/api-contracts';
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
    /** 置顶"零售散客"选项（2026-09-28，散客可空场景 opt-in）：选中即回散客（emit null），
     *  空值时显示为选中态——解决"选了客户没法选回散客"。收付款等客户必选场景不传 */
    walkin?: boolean;
    /** 置顶"全部"选项（2026-10-09，筛选场景 opt-in）：选中即回 null（不筛），空值显示为
     *  选中态——筛选下拉"无筛选"态惯例（frontend.md：显式"全部"选项，替代占位符 + 清除）；
     *  与 walkin 同改空值回显，不同时使用 */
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

const emit = defineEmits<{ 'update:value': [value: number | undefined] }>();

// 小集合一次拉全，filterable 本地过滤；散客可留空。
// 默认仅启用客户（停用 = 退出开单候选，2026-09-24）；includeDisabled 场景拉全量
const { data, isFetching } = useQuery({
  queryKey: computed(() => ['partner', 'customer', 'options', props.includeDisabled]),
  queryFn: () =>
    partnerApi.customerList({
      page: 1,
      pageSize: 100,
      ...(props.includeDisabled ? {} : { status: CUSTOMER_STATUS.ENABLED }),
    }),
  enabled: computed(() => props.enabled),
});

const baseOptions = computed(() => (data.value?.list ?? []).map((c) => ({ value: c.id, label: c.name })));

// 随手建：输入关键词无命中时置顶注入"新建"虚项（value 用 create: 前缀字符串区分真 id；
// 选中后走 ensure 建档换回真 id）。有命中不注入——防顺手点建造成重档
// 零售散客（walkin 前缀字符串 sentinel 同理区分真 id）：置顶常驻，n-select 本地过滤
// 关键词不匹配"零售散客"时自动隐藏，无需手工参与
const CREATE_PREFIX = 'create:';
const WALKIN = 'walkin';
const ALL = 'all';
const keyword = ref('');
const options = computed(() => {
  let base: Array<{ value: number | string; label: string }> = baseOptions.value;
  if (props.walkin) base = [{ value: WALKIN, label: '零售散客' }, ...base];
  if (props.allOption) base = [{ value: ALL, label: '全部' }, ...base];
  const kw = keyword.value.trim();
  if (!props.allowCreate || !kw) return base;
  const hit = baseOptions.value.some((o) => o.label.includes(kw));
  if (hit) return base;
  return [{ value: CREATE_PREFIX + kw, label: `新建客户「${kw}」` }, ...base];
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
  emit('update:value', (v as number | null) ?? undefined);
}
</script>

<template>
  <n-select
    :value="value ?? (walkin ? WALKIN : allOption ? ALL : null)"
    filterable
    :allow-clear="allowClear ?? false"
    :placeholder="placeholder"
    :options="options"
    :loading="isFetching"
    @update:value="onUpdate"
    @search="(kw: string) => (keyword = kw)"
  />
</template>
