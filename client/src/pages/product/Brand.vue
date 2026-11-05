<script setup lang="ts">
defineOptions({ name: 'ProductBrand' });
import {
  NButton,
  NCheckbox,
  NDropdown,
  NForm,
  NFormItem,
  NInput,
  NModal,
  NPopconfirm,
  NRadio,
  NRadioGroup,
  NTag,
  type DropdownOption,
  type FormInst,
  type FormRules,
} from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  BRAND_NAME_MAX,
  BRAND_STATUS,
  BRAND_STATUS_NAMES,
  ERR,
  type BrandListRow,
  type BrandStatus,
} from '@butler/api-contracts';
import { masterDataApi } from '@/api/master-data';
import type { RequestError } from '@/api/client';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import ListShell from '@/components/shells/ListShell.vue';
import ArchiveUsageDrawer from '@/components/shells/ArchiveUsageDrawer.vue';
import { usePagination } from '@/composables/use-pagination';
import { useDebounced } from '@/composables/use-debounced';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import { newSubmitIntent, type SubmitIntent } from '@/api/idempotency';
import { formatBatchSkipped } from '@/utils/batch-skip';
import { buildBrandPatch, type BrandBaseline, type BrandPatch } from '@/utils/brand-patch';
import { tagDisabled } from '@/styles/tokens';

/**
 * 品牌管理（2026-10-28 从共享 MasterDataPage 拆出为独立页）：
 * 品牌域已长出「引用可见性 / 状态筛选 / 批量操作」三类专属能力，
 * 不适合继续塞进与单位共用的极简壳（单位仍用 MasterDataPage）。
 *
 * 三条能力对应的产品语义：
 * 1) 引用可见性：列表展示引用商品数，点数字进抽屉看明细；删除/停用前先心里有数；
 * 2) 状态筛选：默认只看在用（「隐藏停用」默认勾选，与商品列表同款视图开关），
 *    取消勾选后列表才带出停用档——作废的牌子不该占满管理视角第一屏；
 * 3) 批量操作：多选批量启停/删除，被引用品牌由服务端跳过并回报。
 */

const DISABLED_TAG_COLOR = tagDisabled;

const queryClient = useQueryClient();

// ---------------- 列表查询（关键字防抖 + 隐藏停用 + 服务端分页） ----------------
const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
// 与商品列表「隐藏停用商品」同款视图开关：勾选只看启用（默认），取消勾选可看停用档
const hideDisabled = ref(true);
const { page, pageSize, setPage, pageCount, clampTo } = usePagination();

watch(debouncedKeyword, () => setPage(1));

function onHideDisabled(v: boolean) {
  hideDisabled.value = v;
  setPage(1);
}

const listQuery = useQuery({
  queryKey: ['master-data', 'brand', 'list', debouncedKeyword, hideDisabled, page, pageSize],
  queryFn: () =>
    masterDataApi.brandList({
      keyword: debouncedKeyword.value || undefined,
      status: hideDisabled.value ? BRAND_STATUS.ENABLED : undefined,
      page: page.value,
      pageSize: pageSize.value,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching } = listQuery;

// 页码回收：删除/批量删除后 total 变小，当前页可能已越界——不拉回就是「空表 + 共 N 条」
watch(
  () => listData.value?.total,
  (t) => clampTo(t),
);

function refreshList() {
  void queryClient.invalidateQueries({ queryKey: ['master-data', 'brand'] });
  // 商品列表的 brandName、库存列表的品牌列都是联表取值：品牌改名/合并/启停后必须
  // 让这两处重拉，否则 keep-alive 页签会一直显示旧名字（refetchOnWindowFocus 已关，不会自愈）
  void queryClient.invalidateQueries({ queryKey: ['product'] });
  void queryClient.invalidateQueries({ queryKey: ['inventory'] });
}

// ---------------- 新增 / 编辑弹窗 ----------------
interface BrandEditShape {
  id: number;
  name: string;
  remark?: string;
  status?: BrandStatus;
  version?: number;
}

const editing = ref<BrandEditShape | null>(null);
const formRef = ref<FormInst | null>(null);
const formModel = reactive<{ name: string; remark: string; status: BrandStatus }>({
  name: '',
  remark: '',
  status: BRAND_STATUS.ENABLED,
});

const nameRules = computed<FormRules>(() => ({
  name: [
    { required: true, whitespace: true, message: '请输入品牌名称', trigger: ['input', 'blur'] },
    { max: BRAND_NAME_MAX, message: `名称最长 ${BRAND_NAME_MAX} 个字符`, trigger: ['input', 'blur'] },
  ],
}));

// 编辑基线：进入弹窗那一刻服务端给出的内容。保存时只发「与基线不同」的字段（差量提交），
// 冲突后换新令牌重发也只重发这些字段——不会把别人刚改过的其它字段写回旧值（crud.md §12.1）
const baseline = ref<BrandBaseline | null>(null);

watch(editing, (e) => {
  if (!e) return;
  formModel.name = e.name;
  formModel.remark = e.remark ?? '';
  formModel.status = e.status ?? BRAND_STATUS.ENABLED;
  formRef.value?.restoreValidation();
  baseline.value = e.id
    ? { name: e.name, remark: e.remark ?? null, status: e.status ?? BRAND_STATUS.ENABLED }
    : null;
});

const modalOpen = computed({
  get: () => !!editing.value,
  set: (v: boolean) => {
    if (!v) editing.value = null;
  },
});

// 一次「保存意图」= 一个幂等键：弹窗开着期间重试沿用同一个键（服务端只建一条），
// 成功或换单（重开弹窗）才换新键——每次请求都生成新键等于把重试变成新的一次提交
const saveIntent = ref<SubmitIntent | null>(null);

function openCreate() {
  editing.value = { id: 0, name: '', remark: '' };
  saveIntent.value = newSubmitIntent('brand-create');
}
function openEdit(row: BrandListRow) {
  editing.value = {
    id: row.id,
    name: row.name,
    remark: row.remark ?? undefined,
    status: row.status,
    version: row.version,
  };
  // 换单必换键：同键换内容会被服务端判 content-changed 拒绝（坑 158）
  saveIntent.value = newSubmitIntent(`brand-update-${row.id}`);
}

// 行内启停标记：onSuccess 据此判断这次保存是"启停"还是"编辑弹窗保存"，文案分开
const statusToggleId = ref<number | null>(null);

const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: (values: {
    id: number;
    patch: BrandPatch;
    version?: number;
    intent: SubmitIntent;
    presentFailure?: (err: RequestError) => boolean;
  }) => {
    const opts: { idempotencyKey: string; presentFailure?: (err: RequestError) => boolean } = {
      idempotencyKey: values.intent.key,
    };
    if (values.presentFailure) opts.presentFailure = values.presentFailure;
    return values.id
      ? masterDataApi.brandUpdate(
          { id: values.id, version: values.version ?? 0, ...values.patch },
          opts,
        )
      : masterDataApi.brandCreate(
          { name: values.patch.name ?? '', remark: values.patch.remark },
          opts,
        );
  },
  onSuccess: (_saved, values) => {
    // 意图作废：下一次提交（新建第二个品牌 / 再编辑一次）必须是新键
    values.intent.done();
    saveIntent.value = null;
    // 行内启停复用保存通道：按意图给文案，点「停用」不该回弹一句「保存成功」
    const toggling = statusToggleId.value === values.id;
    toastSuccess(
      toggling
        ? values.patch.status === BRAND_STATUS.DISABLED
          ? '已停用品牌'
          : '已启用品牌'
        : '保存成功',
    );
    editing.value = null;
    // 升序列表里新建的品牌落在最末页：不翻过去，用户停在第 1 页会以为没存上
    if (!values.id) setPage(pageCount((listData.value?.total ?? 0) + 1));
    refreshList();
  },
  onSettled: () => {
    statusToggleId.value = null;
  },
});

async function handleOk(): Promise<boolean> {
  if (!editing.value) return false;
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  const id = editing.value.id;
  // 幂等键取「本次编辑会话」的那一个：弹窗不关、用户重试就还是同一次提交
  const intent = saveIntent.value ?? newSubmitIntent(`brand-save-${id || 'new'}`);
  saveIntent.value = intent;

  // 编辑走差量：只把改过的字段发出去（新建没有基线，照旧发名称+备注）
  let patch: BrandPatch;
  if (!id || baseline.value == null) {
    const remark = formModel.remark.trim();
    patch = { name: formModel.name, remark: remark === '' ? null : remark };
  } else {
    const diff = buildBrandPatch(baseline.value, {
      name: formModel.name,
      remark: formModel.remark,
      status: formModel.status,
    });
    if (!diff.changed) {
      // 什么都没改：不发写请求（服务端也会判「无变化」而返回当前行，没必要占一次幂等键）
      intent.done();
      saveIntent.value = null;
      editing.value = null;
      toastSuccess('没有需要保存的改动');
      return true;
    }
    patch = diff.patch;
  }

  try {
    await saveAsync({
      id,
      patch,
      ...(id ? { version: editing.value.version } : {}),
      intent,
      presentFailure: (err) => presentSaveFailure(err, { id, patch }),
    });
    return true;
  } catch {
    return false;
  }
}

// 保存失败的自呈现（唯一弹点，frontend.md）：只接管版本冲突，其它错返回 false 交回拦截器 toast
function presentSaveFailure(err: RequestError, ctx: { id: number; patch: BrandPatch }): boolean {
  if (err.code !== ERR.PRODUCT.BRAND_VERSION_CONFLICT) return false;
  // 建档路径不该出这个码；真出了交回兜底 toast——绝不静默
  if (!ctx.id) return false;
  showVersionConflict(ctx, err);
  return true;
}

/**
 * 版本冲突的两条真出路（坑 164，2026-11-05）：服务端在 details 里给了 currentVersion。
 * 两条都必须真的换掉状态，否则用户按同一份旧令牌再点保存只会再撞同一个冲突：
 * 「保留我的修改」用 currentVersion 直接重发同一份差量（内容一个字不动）；
 * 「重新加载最新数据」从服务端重取该行（列表是唯一真源），取不到就明说没保存。
 */
function showVersionConflict(ctx: { id: number; patch: BrandPatch }, err: RequestError): void {
  const details = err.details as { currentVersion?: unknown } | undefined;
  const currentVersion =
    typeof details?.currentVersion === 'number' ? details.currentVersion : null;
  dialog.warning({
    title: '这个品牌刚被其他人改过',
    content:
      '为避免覆盖他人的改动，本次修改没有保存。你可以保留当前填写的内容、用最新版本号重新保存；也可以放弃本次修改、重新加载最新档案。',
    positiveText: '保留我的修改',
    negativeText: '重新加载最新数据',
    onPositiveClick: async () => {
      if (currentVersion == null) {
        toastWarning('没能取到最新版本号，本次修改仍未保存，请刷新页面后重试');
        return;
      }
      // 换键：令牌变了就是一次新提交，沿用旧键会被服务端判 content-changed
      saveIntent.value?.done();
      const intent = newSubmitIntent(`brand-update-${ctx.id}`);
      saveIntent.value = intent;
      try {
        await saveAsync({
          id: ctx.id,
          patch: ctx.patch,
          version: currentVersion,
          intent,
          presentFailure: (e) => presentSaveFailure(e, ctx),
        });
      } catch {
        toastWarning('仍未保存成功，请稍后重试');
      }
    },
    onNegativeClick: async () => {
      // 换单：放弃这份修改，下一次保存必须是新意图
      saveIntent.value?.done();
      saveIntent.value = null;
      // 「重新加载」拿的必须是服务端最新值——列表里那行旧快照不能当它用
      const res = await listQuery.refetch();
      const fresh = res.data?.list.find((r) => r.id === ctx.id);
      if (!fresh) {
        editing.value = null;
        toastWarning('这个品牌可能已被删除或已停用（当前筛选看不到），已关闭编辑窗口');
        return;
      }
      editing.value = {
        id: fresh.id,
        name: fresh.name,
        remark: fresh.remark ?? undefined,
        status: fresh.status,
        version: fresh.version,
      };
      toastWarning('已加载服务端最新内容，请确认后再保存');
    },
  });
}

// 行内启停：走保存通道但**只发 status 一个字段**（差量）——带上整行旧值会把你没看到的改名一起写回
function toggleStatus(row: BrandListRow) {
  if (saving.value) return;
  statusToggleId.value = row.id;
  // 启停是独立命令：每次点击都是一个新意图（同键再来一次会被服务端当成回放，第二次点不动）
  const intent = newSubmitIntent(`brand-toggle-${row.id}`);
  void saveAsync({
    id: row.id,
    patch: {
      status: row.status === BRAND_STATUS.ENABLED ? BRAND_STATUS.DISABLED : BRAND_STATUS.ENABLED,
    },
    version: row.version,
    intent,
    // 启停没有弹窗可留：冲突时刷新列表让用户看到别人的最新状态，再点一次即可
    presentFailure: (err) => {
      if (err.code !== ERR.PRODUCT.BRAND_VERSION_CONFLICT) return false;
      refreshList();
      toastWarning('这个品牌刚被其他人改过，列表已刷新，请确认后再操作');
      return true;
    },
  }).catch(() => intent.done());
}

const { mutate: deleteMutate } = useMutation({
  mutationFn: (input: { row: BrandListRow; intent: SubmitIntent }) =>
    masterDataApi.brandDelete(
      { id: input.row.id, version: input.row.version },
      { idempotencyKey: input.intent.key },
    ),
  onSuccess: (_r, input) => {
    input.intent.done();
    toastSuccess('删除成功');
    selectedKeys.value = [];
    refreshList();
  },
});

// 删除是一次性命令：确认那一刻建意图，成功/失败都作废（服务端失败会释放占位，重试本就该拿新键）
function confirmDelete(row: BrandListRow) {
  const intent = newSubmitIntent(`brand-delete-${row.id}`);
  deleteMutate({ row, intent }, { onError: () => intent.done() });
}

// ---------------- 批量操作（多选 → 启停/删除） ----------------
const selectedKeys = ref<number[]>([]);
const selectedCount = computed(() => selectedKeys.value.length);

// 筛选/分页变化后清空选择：避免把上一视图的不可见行带进批量操作（ProTable 不会自动剪枝）
watch([debouncedKeyword, hideDisabled, page, pageSize], () => {
  selectedKeys.value = [];
});

const BATCH_ACTIONS: DropdownOption[] = [
  { label: '批量启用', key: 'enable' },
  { label: '批量停用', key: 'disable' },
  { label: '批量删除', key: 'delete' },
];

const { mutate: batchStatusMutate, isPending: statusBatching } = useMutation({
  mutationFn: (input: { ids: number[]; status: BrandStatus; intent: SubmitIntent }) =>
    masterDataApi.brandBatchStatus(
      { ids: input.ids, status: input.status },
      { idempotencyKey: input.intent.key },
    ),
  onSuccess: (r, input) => {
    input.intent.done();
    const label = input.status === BRAND_STATUS.ENABLED ? '启用' : '停用';
    // skipped 里区分「本来就是目标状态」与「行已经不存在」：后者必须提示刷新，否则用户会对着过期列表反复点
    const missing = r.skipped.filter((s) => s.reason === 'missing').length;
    if (r.updated === 0 && missing === 0) {
      // 只更新状态需变化的行：全部已是目标状态时如实提示，不报「已启用 0 个」
      toastSuccess(`所选品牌均已是${label}状态，无需变更`);
    } else if (r.updated === 0) {
      toastSuccess(`所选 ${missing} 个品牌已不存在（可能刚被他人删除），请刷新列表`);
    } else {
      const base =
        input.status === BRAND_STATUS.ENABLED
          ? `已启用 ${r.updated} 个品牌`
          : `已停用 ${r.updated} 个品牌（退出新建商品候选，历史商品不受影响）`;
      toastSuccess(missing > 0 ? `${base}；${missing} 个已不存在` : base);
    }
    selectedKeys.value = [];
    refreshList();
  },
  onError: (_e, input) => input.intent.done(),
});

const { mutate: batchDeleteMutate, isPending: batchDeleting } = useMutation({
  mutationFn: (input: { ids: number[]; intent: SubmitIntent }) =>
    masterDataApi.brandBatchDelete({ ids: input.ids }, { idempotencyKey: input.intent.key }),
  onSuccess: (r, input) => {
    input.intent.done();
    if (r.deleted) toastSuccess(`已删除 ${r.deleted} 个品牌`);
    if (r.skipped.length) {
      toastWarning(`${formatBatchSkipped(r.skipped)}，未删除`);
    }
    // 两路都空：选中行在别处刚被删干净了（并发双击删除的可达结果）。不吭声用户会当成按钮没生效
    if (!r.deleted && !r.skipped.length) {
      toastWarning('没有可删除的品牌（可能已被他人删除，请刷新）');
    }
    selectedKeys.value = [];
    refreshList();
  },
});

function confirmBatchDelete(ids: number[]) {
  dialog.warning({
    title: '批量删除品牌',
    content: `确定删除已选的 ${ids.length} 个品牌？已被商品引用的品牌会被跳过。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => {
      // 键按「这批 ids」作用域：同一批重试沿用同键，换一批就是新意图
      const intent = newSubmitIntent(`brand-batch-delete-${[...ids].sort((a, b) => a - b).join('-')}`);
      batchDeleteMutate({ ids, intent }, { onError: () => intent.done() });
    },
  });
}

function onBatchAction(key: string | number) {
  if (!selectedKeys.value.length) {
    toastWarning('请先勾选品牌');
    return;
  }
  const ids = [...selectedKeys.value];
  if (key === 'enable' || key === 'disable') {
    const status = key === 'enable' ? BRAND_STATUS.ENABLED : BRAND_STATUS.DISABLED;
    // 键按「批次 + 目标状态」作用域：同一批同一动作重试沿用同键，换一批/换动作就是新意图
    const intent = newSubmitIntent(
      `brand-batch-status-${status}-${[...ids].sort((a, b) => a - b).join('-')}`,
    );
    batchStatusMutate({ ids, status, intent });
  }
  if (key === 'delete') confirmBatchDelete(ids);
}

// ---------------- 引用明细抽屉（点「商品数」打开） ----------------
// 抽屉本体与单位页共用 ArchiveUsageDrawer；本页只注入数据通道与标题名词
const usageBrand = ref<BrandListRow | null>(null);
const usageBrandId = computed(() => usageBrand.value?.id ?? null);

const usageOpen = computed({
  get: () => usageBrand.value !== null,
  set: (v: boolean) => {
    if (!v) usageBrand.value = null;
  },
});

function openUsage(row: BrandListRow) {
  usageBrand.value = row;
}

// 关键字/分页由抽屉自管（每次打开复位），这里只把「查询」作为一个函数注入
function useBrandUsage(
  id: Ref<number | null>,
  keyword: Ref<string>,
  page: Ref<number>,
  pageSize: Ref<number>,
) {
  return useQuery({
    queryKey: ['master-data', 'brand', 'usage', id, keyword, page, pageSize],
    queryFn: () =>
      masterDataApi.brandUsage({
        id: id.value as number,
        keyword: keyword.value || undefined,
        page: page.value,
        pageSize: pageSize.value,
      }),
    enabled: computed(() => id.value !== null),
    // 只对「同一档案」沿用上一屏：换品牌时用旧数据顶替，标题计数和表格都变成上一个品牌的
    // （queryKey 第 4 位是 id，见上方 key 定义）
    placeholderData: (prev, prevQuery) =>
      prevQuery?.queryKey?.[3] === id.value ? prev : undefined,
  });
}

// ---------------- 表格列 ----------------
const columns = computed<ProColumn[]>(() => [
  { key: 'name', title: '名称', minWidth: 160 },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
  { key: 'productCount', title: '引用商品数', width: 100, align: 'right', slot: 'productCount' },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  { key: 'createdAt', title: '创建时间', width: 170 },
  {
    key: 'actions',
    title: '操作',
    width: 240,
    align: 'center',
    fixed: 'right',
    slot: 'actions',
  },
]);
</script>

<template>
  <list-shell>
    <template #filter>
      <div class="flex flex-wrap items-center gap-3">
        <search-input
          v-model:value="keyword"
          placeholder="品牌名称 / 拼音 / 首字母"
          :search-button="false"
          style="width: 280px"
        />
        <n-checkbox
          :checked="hideDisabled"
          @update:checked="onHideDisabled"
        >
          隐藏停用品牌
        </n-checkbox>
      </div>
    </template>
    <template #toolbar>
      <n-button
        type="primary"
        @click="openCreate"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        新增品牌
      </n-button>
      <n-dropdown
        trigger="hover"
        :options="BATCH_ACTIONS"
        :disabled="!selectedCount"
        @select="onBatchAction"
      >
        <n-button
          icon-placement="right"
          :disabled="!selectedCount"
          :loading="statusBatching || batchDeleting"
        >
          <template #icon>
            <ui-icon name="chevron-down" />
          </template>
          批量操作{{ selectedCount ? `（${selectedCount}）` : '' }}
        </n-button>
      </n-dropdown>
    </template>
    <template #toolbar-right>
      <n-button @click="refreshList">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
    </template>

    <pro-table
      v-model:selected-keys="selectedKeys"
      v-model:page="page"
      v-model:page-size="pageSize"
      row-key="id"
      persistence-key="master-data.brand.list"
      caption="品牌列表"
      selectable
      remote
      :columns="columns"
      :data="listData?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
    >
      <template #status="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="(row as BrandListRow).status === BRAND_STATUS.ENABLED ? 'success' : undefined"
          :color="(row as BrandListRow).status === BRAND_STATUS.ENABLED ? undefined : DISABLED_TAG_COLOR"
        >
          {{ BRAND_STATUS_NAMES[(row as BrandListRow).status] }}
        </n-tag>
      </template>
      <template #productCount="{ row }">
        <n-button
          text
          size="small"
          :type="(row as BrandListRow).productCount > 0 ? 'primary' : 'default'"
          @click="openUsage(row as BrandListRow)"
        >
          {{ (row as BrandListRow).productCount }}
        </n-button>
      </template>
      <template #actions="{ row }">
        <span class="inline-flex gap-3">
          <n-button
            text
            type="primary"
            size="small"
            @click="openEdit(row as BrandListRow)"
          >
            编辑
          </n-button>
          <n-button
            text
            size="small"
            :disabled="saving"
            :type="(row as BrandListRow).status === BRAND_STATUS.DISABLED ? 'primary' : 'error'"
            @click="toggleStatus(row as BrandListRow)"
          >
            {{ (row as BrandListRow).status === BRAND_STATUS.DISABLED ? '启用' : '停用' }}
          </n-button>
          <n-popconfirm @positive-click="confirmDelete(row as BrandListRow)">
            删除后不可恢复，确认删除？
            <template #trigger>
              <n-button
                text
                type="error"
                size="small"
              >
                删除
              </n-button>
            </template>
          </n-popconfirm>
        </span>
      </template>
    </pro-table>

    <!-- 引用明细抽屉：点「商品数」打开，只读；与单位页共用 ArchiveUsageDrawer -->
    <archive-usage-drawer
      :id="usageBrandId"
      v-model:show="usageOpen"
      :name="usageBrand?.name ?? null"
      cache-key="master-data.brand"
      caption="品牌引用商品"
      :use-usage="useBrandUsage"
    />

    <!-- 新增 / 编辑弹窗 -->
    <n-modal
      v-model:show="modalOpen"
      preset="card"
      :title="editing?.id ? '编辑品牌' : '新增品牌'"
      style="width: 420px"
    >
      <n-form
        ref="formRef"
        :model="formModel"
        :rules="nameRules"
        label-placement="left"
        :label-width="60"
        :show-require-mark="false"
      >
        <n-form-item
          label="名称"
          path="name"
        >
          <n-input
            v-model:value="formModel.name"
            :maxlength="BRAND_NAME_MAX"
          />
        </n-form-item>
        <n-form-item
          v-if="editing?.id"
          label="状态"
          path="status"
        >
          <n-radio-group v-model:value="formModel.status">
            <n-radio :value="BRAND_STATUS.ENABLED">
              启用
            </n-radio>
            <n-radio :value="BRAND_STATUS.DISABLED">
              停用
            </n-radio>
          </n-radio-group>
        </n-form-item>
        <n-form-item
          label="备注"
          path="remark"
        >
          <n-input
            v-model:value="formModel.remark"
            type="textarea"
            :rows="2"
            :maxlength="200"
          />
        </n-form-item>
      </n-form>
      <template #footer>
        <div class="flex justify-end gap-2">
          <n-button
            :disabled="saving"
            @click="modalOpen = false"
          >
            取消
          </n-button>
          <n-button
            type="primary"
            :loading="saving"
            @click="handleOk"
          >
            确认
          </n-button>
        </div>
      </template>
    </n-modal>
  </list-shell>
</template>
