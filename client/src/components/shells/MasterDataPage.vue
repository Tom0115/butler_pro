<script lang="ts">
import type { BrandStatus, UnitStatus } from '@butler/api-contracts';

/** 品牌页与单位页共用的启停状态域（两域同构、常量各自独立；任一域扩状态值时 NAMES_OF 的 Record 类型失配报错） */
export type ArchiveStatus = BrandStatus | UnitStatus;

/** 写请求可选参数：幂等键 + 「失败要不要自己弹窗」的请求期声明（api/failure.ts 的 presentFailure 口径） */
export interface MasterDataWriteOpts {
  idempotencyKey?: string;
  presentFailure?: (err: unknown) => boolean;
}

/** 保存入参：id = 0 表示新建 */
export interface MasterDataSavePayload {
  id: number;
  name: string;
  /** 备注：undefined = 不改动、null = 清空（差量契约 api.md:15）；新建时空备注落 null */
  remark?: string | null;
  /** 状态（supportsStatus 域有效；仅编辑传，undefined = 不改动） */
  status?: ArchiveStatus;
  /** 乐观锁版本（version CAS 域有效；编辑时回传列表拿到的当前版本，新建不传） */
  version?: number;
}
</script>

<script setup lang="ts" generic="T extends { id: number; name: string }">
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
import { useMutation, useQueryClient, type UseQueryReturnType } from '@tanstack/vue-query';
import {
  BRAND_STATUS,
  BRAND_STATUS_NAMES,
  UNIT_STATUS,
  UNIT_STATUS_NAMES,
  type ArchiveBatchDeleteResult,
} from '@butler/api-contracts';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProPagination, ProRow } from '@/components/ui/pro-table';
import { usePagination } from '@/composables/use-pagination';
import { useDebounced } from '@/composables/use-debounced';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import { newSubmitIntent, type SubmitIntent } from '@/api/idempotency';
import type { RequestError } from '@/api/client';
import { formatBatchSkipped } from '@/utils/batch-skip';
import { tagDisabled } from '@/styles/tokens';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import ListShell from '@/components/shells/ListShell.vue';
defineOptions({ name: 'MasterDataPage' });

interface EditShape {
  id: number;
  name: string;
  remark?: string;
  status?: ArchiveStatus;
  version?: number;
}

// 停用 Tag 专属灰（弱化表达"不可用"，文字深于占位灰）：口径单源在 styles/tokens.ts tagDisabled
const DISABLED_TAG_COLOR = tagDisabled;

// 启停值与文案按域取各自单源（与 server master-data-name.ts 的 MASTER_DATA_DISABLED 同构：外壳不冒认单一域）
const STATUS_OF: Record<'brand' | 'unit', { ENABLED: ArchiveStatus; DISABLED: ArchiveStatus }> = {
  brand: BRAND_STATUS,
  unit: UNIT_STATUS,
};
const NAMES_OF: Record<'brand' | 'unit', Record<ArchiveStatus, string>> = {
  brand: BRAND_STATUS_NAMES,
  unit: UNIT_STATUS_NAMES,
};

// slot 行取值（slot 负载是 ProRow/泛型 T 双形态，经中间形状一次收窄供模板消费）
interface SlotRow {
  id: number;
  name: string;
  remark?: string | null;
  status?: ArchiveStatus;
  version?: number;
}
function asRow(row: ProRow): SlotRow {
  return row as unknown as SlotRow;
}

const props = withDefaults(
  defineProps<{
    title: string;
    /** 失效域：增删改后只 invalidate ['master-data', domain] 前缀，不波及 master-data 下其他域（品牌/单位互不影响，也不牵动分类树） */
    domain: 'brand' | 'unit';
    useList: (
      keyword: Ref<string>,
      page: Ref<number>,
      pageSize: Ref<number>,
      hideDisabled: Ref<boolean>,
    ) => UseQueryReturnType<{ list: T[]; total?: number }, Error>;
    columns: ProColumn[];
    /** 名称输入上限（品牌 50 / 单位 20，与契约一致） */
    nameMaxLength: number;
    /** 是否带备注编辑（品牌有 / 单位无） */
    supportsRemark?: boolean;
    /** 是否带状态列（行内启停开关 + 编辑弹窗状态单选） */
    supportsStatus?: boolean;
    /** 服务端分页（true 时把 page/pageSize/hideDisabled 传给 useList 并走 remote 分页条） */
    serverPagination?: boolean;
    /** 列表「隐藏停用」复选框（默认勾选 → useList 收到 hideDisabled=true 时传 status=enabled） */
    statusFilter?: boolean;
    /** 批量启停（传了才出现多选列与批量下拉；与 batchDelete 一起提供） */
    batchStatus?: (
      ids: number[],
      status: ArchiveStatus,
      opts?: MasterDataWriteOpts,
    ) => Promise<{
      updated: number;
      /** 没改成的行及原因（already = 本来就是目标状态、missing = 已被他人删除） */
      skipped?: Array<{ id: number; reason: 'already' | 'missing' }>;
    }>;
    /** 批量删除（部分成功语义：被引用/不存在行进 skipped） */
    batchDelete?: (ids: number[], opts?: MasterDataWriteOpts) => Promise<ArchiveBatchDeleteResult>;
    save: (values: MasterDataSavePayload, opts?: MasterDataWriteOpts) => Promise<unknown>;
    remove: (id: number, version?: number, opts?: MasterDataWriteOpts) => Promise<unknown>;
    /** 按 id 实取单条（冲突恢复用）：给了才能在「重新加载」里拿到被筛选/分页挡在列表外的行 */
    loadOne?: (id: number) => Promise<{
      id: number;
      name: string;
      remark?: string | null;
      status?: ArchiveStatus;
      version: number;
    }>;
  }>(),
  {
    supportsRemark: false,
    supportsStatus: false,
    serverPagination: false,
    statusFilter: false,
    batchStatus: undefined,
    batchDelete: undefined,
    loadOne: undefined,
  },
);

/**
 * 小集合维护页（品牌/单位同构）。泛型行类型 + 统一最小行接口（id/name）；
 * 保存/删除行为由调用方注入（save/remove），组件不感知具体接口——
 * 避免 `title === '品牌'` 式字符串分支决定行为。
 */
const queryClient = useQueryClient();

/** 写操作后的统一刷新：本域前缀 + 联表读了名牌子的商品/库存列表。
 *  商品列表的 brandName/unitName、库存列表的品牌列都是服务端联表取值，而这两个列表
 *  在 keep-alive 页签里不会重挂载（refetchOnWindowFocus 也已关）——只失效本域会让它们
 *  一直显示旧名字，直到用户手点刷新 */
function refreshDomain() {
  void queryClient.invalidateQueries({ queryKey: ['master-data', props.domain] });
  void queryClient.invalidateQueries({ queryKey: ['product'] });
  void queryClient.invalidateQueries({ queryKey: ['inventory'] });
}

const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
// 分页状态统一走 usePagination：pageSize 变化回第 1 页由 ProTable 引擎负责（antd 惯例），
// 越界回收由下面的 clampTo 负责，两处都不再各写一份判断
const { page, pageSize, pageCount, clampTo } = usePagination();
// 「隐藏停用」默认勾选：管理视角先看在用档案（与品牌页同口径，2026-10-29）
const hideDisabled = ref(true);
function onHideDisabled(v: boolean) {
  hideDisabled.value = v;
  page.value = 1;
}
// 关键字/筛选变化回到第 1 页（避免停在不存在的页码）；服务端分页依赖它
watch([debouncedKeyword, hideDisabled], () => {
  page.value = 1;
});
const editing = ref<EditShape | null>(null);
const formRef = ref<FormInst | null>(null);
const statusValues = STATUS_OF[props.domain];
const statusNames = NAMES_OF[props.domain];
const formModel = reactive<{ name: string; remark: string; status: ArchiveStatus }>({
  name: '',
  remark: '',
  status: statusValues.ENABLED,
});

// 名称校验：必填（全空白算空）+ 长度上限（与契约一致）。前端即时拦截，服务端 zod 仍兜底。
const nameRules = computed<FormRules>(() => ({
  name: [
    { required: true, whitespace: true, message: `请输入${props.title}名称`, trigger: ['input', 'blur'] },
    { max: props.nameMaxLength, message: `名称最长 ${props.nameMaxLength} 个字符`, trigger: ['input', 'blur'] },
  ],
}));

const { data, isFetching } = props.useList(debouncedKeyword, page, pageSize, hideDisabled);
// 分页形态：服务端分页走 remote（total 来自后端）；否则本地切片（全量在手）
const paginationConfig = computed<ProPagination>(() =>
  props.serverPagination
    ? { mode: 'remote', total: data.value?.total ?? 0, pageSize: pageSize.value }
    : { mode: 'local', pageSize: 20 },
);

// 页码回收（服务端分页）：删行/批量删除后 total 变小，当前页可能已越界——不拉回就会
// 出现「表格空白 + 分页条写共 N 条」的假象。本地分页全量在手，用不到。
watch(
  () => (props.serverPagination ? data.value?.total : undefined),
  (t) => clampTo(t),
);

// ---------------- 批量操作（多选 → 启停/删除） ----------------
const selectedKeys = ref<number[]>([]);
const selectedCount = computed(() => selectedKeys.value.length);
// 筛选/分页变化后清空选择：受控 selectedKeys 不随数据剪枝，否则会把不可见行带进批量（坑 131）
watch([debouncedKeyword, hideDisabled, page, pageSize], () => {
  selectedKeys.value = [];
});

const BATCH_ACTIONS: DropdownOption[] = [
  { label: '批量启用', key: 'enable' },
  { label: '批量停用', key: 'disable' },
  { label: '批量删除', key: 'delete' },
];

const { mutate: batchStatusMutate, isPending: statusBatching } = useMutation({
  mutationFn: (input: { ids: number[]; status: ArchiveStatus; intent: SubmitIntent }) =>
    props.batchStatus!(input.ids, input.status, { idempotencyKey: input.intent.key }),
  onSuccess: (r, input) => {
    input.intent.done();
    const missing = (r.skipped ?? []).filter((s) => s.reason === 'missing').length;
    if (r.updated === 0) {
      // 只更新状态需变化的行：全部已是目标状态时如实提示，不报「已启用 0 个」
      if (missing > 0) {
        toastWarning(`所选 ${missing} 个${props.title}已不存在（可能刚被他人删除），请刷新列表`);
      } else {
        toastSuccess(
          input.status === statusValues.ENABLED
            ? `所选${props.title}均已是启用状态，无需变更`
            : `所选${props.title}均已是停用状态，无需变更`,
        );
      }
    } else {
      toastSuccess(
        input.status === statusValues.ENABLED
          ? `已启用 ${r.updated} 个${props.title}`
          : `已停用 ${r.updated} 个${props.title}（退出新建候选，历史数据不受影响）`,
      );
      if (missing > 0) toastWarning(`另有 ${missing} 个${props.title}已不存在，未改动`);
    }
    selectedKeys.value = [];
    refreshDomain();
  },
  onError: (_e, input) => input.intent.done(),
});

const { mutate: batchDeleteMutate, isPending: batchDeleting } = useMutation({
  mutationFn: (input: { ids: number[]; intent: SubmitIntent }) =>
    props.batchDelete!(input.ids, { idempotencyKey: input.intent.key }),
  onSuccess: (r, input) => {
    input.intent.done();
    if (r.deleted) toastSuccess(`已删除 ${r.deleted} 个${props.title}`);
    if (r.skipped.length) toastWarning(`${formatBatchSkipped(r.skipped)}，未删除`);
    // 两路都空：选中的行在别处刚被删干净了。原来一片安静，用户会当成按钮没生效
    if (!r.deleted && !r.skipped.length) {
      toastWarning(`没有可删除的${props.title}（可能已被他人删除，请刷新）`);
    }
    selectedKeys.value = [];
    refreshDomain();
  },
  onError: (_e, input) => input.intent.done(),
});

function confirmBatchDelete(ids: number[]) {
  const intent = newSubmitIntent(`master-data-batch-delete-${props.domain}-${[...ids].sort((a, b) => a - b).join(',')}`);
  dialog.warning({
    title: `批量删除${props.title}`,
    content: `确定删除已选的 ${ids.length} 个${props.title}？已被商品引用的会被跳过。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => batchDeleteMutate({ ids, intent }),
  });
}

function onBatchAction(key: string | number) {
  if (!selectedKeys.value.length) {
    toastWarning(`请先勾选${props.title}`);
    return;
  }
  const ids = [...selectedKeys.value];
  if (key === 'enable' || key === 'disable') {
    const status = key === 'enable' ? statusValues.ENABLED : statusValues.DISABLED;
    // 换单必换键：同批同向的重复点击复用同一个键（重试安全），换了方向或换了勾选就是新意图
    const intent = newSubmitIntent(
      `master-data-batch-status-${props.domain}-${status}-${[...ids].sort((a, b) => a - b).join(',')}`,
    );
    batchStatusMutate({ ids, status, intent });
  }
  if (key === 'delete') confirmBatchDelete(ids);
}

// 打开编辑时灌入当前行（naive 无 initialValues 概念，模型直接赋值），并记下这一刻的基线
watch(editing, (e) => {
  if (!e) {
    baseline.value = null;
    saveIntent.value = null;
    return;
  }
  formModel.name = e.name;
  formModel.remark = e.remark ?? '';
  formModel.status = e.status ?? statusValues.ENABLED;
  baseline.value = e.id
    ? { name: e.name, remark: e.remark ?? null, status: e.status ?? statusValues.ENABLED }
    : null;
  saveIntent.value = e.id
    ? newSubmitIntent(`master-data-save-${props.domain}-${e.id}`)
    : newSubmitIntent(`master-data-create-${props.domain}`);
  formRef.value?.restoreValidation();
});

// 行内启停标记：onSuccess 据此判断这次保存是"启停"还是"弹窗保存"，文案分开
const statusToggleId = ref<number | null>(null);
// 打开弹窗那一刻的基线：用来判「有没有真的改动」，避免空保存也发请求（服务端也会兜底 no-op）
const baseline = ref<{ name: string; remark: string | null; status?: ArchiveStatus } | null>(null);
// 当前这一单的幂等键：同一单重试沿用、换单/成功后作废（sessionStorage 由 newSubmitIntent 管生命周期）
const saveIntent = ref<SubmitIntent | null>(null);

interface SaveInput {
  payload: MasterDataSavePayload;
  intent: SubmitIntent;
  presentFailure?: (err: unknown) => boolean;
}

const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: (input: SaveInput) =>
    props.save(input.payload, {
      idempotencyKey: input.intent.key,
      presentFailure: input.presentFailure,
    }),
  onSuccess: (_saved, input) => {
    const values = input.payload;
    input.intent.done();
    saveIntent.value = null;
    // 点「停用」不该回弹一句「保存成功」——按意图给文案
    const toggling = statusToggleId.value === values.id;
    toastSuccess(
      toggling
        ? values.status === statusValues.DISABLED
          ? `已停用${props.title}`
          : `已启用${props.title}`
        : '保存成功',
    );
    editing.value = null;
    // 升序列表里新建的行落在最末页：不翻过去，用户停在第 1 页只会看到"保存成功但列表没变"
    // （单位 15 条、10 条/页即可复现）。编辑不跳页，保持在原页看改动结果。
    if (!values.id) page.value = pageCount((data.value?.total ?? 0) + 1);
    refreshDomain();
  },
  onError: (e, input) => {
    // 版本冲突已经由右侧弹窗接管（presentFailure 返回 true，拦截器不 toast），键交给弹窗换；
    // 其他错误（校验/重名/网络）释放键——否则用户改了内容重试会被判 content-changed
    if (!isVersionConflict(e)) input.intent.done();
  },
  onSettled: () => {
    statusToggleId.value = null;
  },
});
const { mutate: deleteMutate } = useMutation({
  // 乐观锁（P3）：把行上的 version 一并传给删除端点，实现「看到即删」；
  mutationFn: (input: { row: { id: number; version?: number }; intent: SubmitIntent }) =>
    props.remove(input.row.id, input.row.version, { idempotencyKey: input.intent.key }),
  onSuccess: (_r, input) => {
    input.intent.done();
    toastSuccess('删除成功');
    refreshDomain();
  },
  onError: (_e, input) => input.intent.done(),
});
function confirmDelete(row: { id: number; version?: number }) {
  const intent = newSubmitIntent(`master-data-delete-${props.domain}-${row.id}`);
  dialog.warning({
    title: `删除${props.title}`,
    content: '删除后不可恢复，确认删除？',
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => deleteMutate({ row, intent }),
  });
}

function setEditing(record: EditShape) {
  editing.value = record;
}

// 服务端分页：ProTable remote 分页条回抛页码/每页条数（unit 本地分页不绑这两个事件）
function onPageChange(p: number) {
  page.value = p;
}
function onPageSizeChange(s: number) {
  pageSize.value = s;
}

function isVersionConflict(e: unknown): e is RequestError {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.endsWith('VERSION_CONFLICT');
}

// 行内启停：只翻状态，不重发名称/备注（复用保存通道，version CAS 保证不覆盖别人的改动）
function toggleStatus(record: T) {
  if (saving.value) return; // 防双击重复提交
  const r = record as unknown as MasterDataSavePayload;
  statusToggleId.value = r.id;
  const intent = newSubmitIntent(`master-data-toggle-${props.domain}-${r.id}`);
  saveIntent.value = intent;
  void saveAsync({
    payload: {
      id: r.id,
      name: r.name,
      ...(props.supportsRemark ? { remark: r.remark ?? null } : {}),
      status: r.status === statusValues.DISABLED ? statusValues.ENABLED : statusValues.DISABLED,
      version: r.version,
    },
    intent,
    presentFailure: (e) => presentSaveFailure(e, r.id),
  }).catch(() => undefined);
}

function setEditingNew() {
  editing.value = { id: 0, name: '', remark: '' };
}

const modalOpen = computed({
  get: () => !!editing.value,
  set: (v: boolean) => {
    if (!v) editing.value = null;
  },
});

/** 版本冲突：给两条真会换状态的路（只重取版本重发 / 按 id 重取最新），都取不到就明说 */
function presentSaveFailure(err: unknown, id: number): boolean {
  if (!isVersionConflict(err) || !id) return false;
  const currentVersion = (err as RequestError & { details?: { currentVersion?: number } }).details
    ?.currentVersion;
  dialog.warning({
    title: '这条记录刚被别人改过',
    content:
      currentVersion === undefined
        ? '继续保存会把对方刚做的改动覆盖掉。'
        : `对方改完是第 ${currentVersion} 版，你手上是第 ${editing.value?.version ?? '?'} 版。`,
    positiveText: '保留我的修改',
    negativeText: '重新加载最新',
    onPositiveClick: () => {
      // 换新令牌重发同一份内容：不换键会被服务端判成 content-changed
      saveIntent.value?.done();
      const intent = newSubmitIntent(`master-data-save-${props.domain}-${id}`);
      saveIntent.value = intent;
      retryWithVersion(id, currentVersion ?? 0, intent);
    },
    onNegativeClick: () => {
      void reloadLatest(id);
    },
  });
  return true;
}

function currentPayload(id: number, version: number): MasterDataSavePayload {
  return {
    id,
    name: formModel.name,
    ...(props.supportsRemark ? { remark: formModel.remark.trim() || null } : {}),
    ...(props.supportsStatus ? { status: formModel.status } : {}),
    version,
  };
}

function retryWithVersion(id: number, version: number, intent: SubmitIntent) {
  void saveAsync({
    payload: currentPayload(id, version),
    intent,
    presentFailure: (e) => presentSaveFailure(e, id),
  }).catch(() => undefined);
}

async function reloadLatest(id: number) {
  if (!props.loadOne) {
    editing.value = null;
    refreshDomain();
    toastWarning('没能取到最新内容，已关闭编辑窗口，请刷新列表后重试');
    return;
  }
  try {
    const fresh = await props.loadOne(id);
    setEditing({
      id: fresh.id,
      name: fresh.name,
      remark: fresh.remark ?? undefined,
      status: fresh.status,
      version: fresh.version,
    });
    toastSuccess('已载入最新内容，请确认后再保存');
  } catch (e) {
    editing.value = null;
    refreshDomain();
    toastWarning(
      (e as RequestError | null)?.code?.endsWith('NOT_FOUND')
        ? `这个${props.title}已被删除，已关闭编辑窗口`
        : '没能取到最新内容，已关闭编辑窗口，请刷新列表后重试',
    );
  }
}

// 表单提交：先校验再保存；校验失败不关弹窗
async function handleOk(): Promise<boolean> {
  if (!editing.value) return false;
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  const isEdit = !!editing.value.id;
  // 编辑前先判「改了什么」：一个字没改就不发请求（服务端也会 no-op，这里省一次往返）
  if (isEdit && baseline.value) {
    const nameChanged = formModel.name.trim() !== baseline.value.name;
    const remarkChanged = props.supportsRemark && (formModel.remark.trim() || null) !== baseline.value.remark;
    const statusChanged = props.supportsStatus && formModel.status !== baseline.value.status;
    if (!nameChanged && !remarkChanged && !statusChanged) {
      saveIntent.value?.done();
      saveIntent.value = null;
      modalOpen.value = false;
      toastSuccess('没有需要保存的改动');
      return true;
    }
  }
  const intent = newSubmitIntent(
    isEdit ? `master-data-save-${props.domain}-${editing.value.id}` : `master-data-create-${props.domain}`,
  );
  saveIntent.value = intent;
  try {
    await saveAsync({
      payload: isEdit
        ? currentPayload(editing.value.id, editing.value.version ?? 0)
        : {
            id: 0,
            name: formModel.name,
            ...(props.supportsRemark ? { remark: formModel.remark.trim() || null } : {}),
          },
      intent,
      presentFailure: (e) => presentSaveFailure(e, editing.value?.id ?? 0),
    });
    return true;
  } catch {
    return false; // 业务错误已由拦截器统一 toast（冲突已由弹窗接管）
  }
}

// 操作列（固定右侧）：编辑 / 启停 / 删除（Popconfirm）
const actionColumns = computed<ProColumn[]>(() => [
  ...props.columns,
  {
    key: 'actions',
    title: '操作',
    width: props.supportsStatus ? 180 : 150,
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
          placeholder="名称关键字"
          :search-button="false"
          style="width: 360px"
        />
        <n-checkbox
          v-if="statusFilter"
          :checked="hideDisabled"
          @update:checked="onHideDisabled"
        >
          隐藏停用{{ title }}
        </n-checkbox>
      </div>
    </template>
    <template #toolbar>
      <n-button
        type="primary"
        @click="setEditingNew"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        新增{{ title }}
      </n-button>
      <n-dropdown
        v-if="batchStatus"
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
    <pro-table
      v-model:selected-keys="selectedKeys"
      row-key="id"
      :persistence-key="`master-data.${title}`"
      :caption="`${title}列表`"
      :columns="actionColumns"
      :data="data?.list ?? []"
      :loading="isFetching"
      :selectable="!!batchStatus"
      :pagination="paginationConfig"
      :page="serverPagination ? page : undefined"
      :page-size="serverPagination ? pageSize : undefined"
      @update:page="onPageChange"
      @update:page-size="onPageSizeChange"
    >
      <!-- 状态列：启用绿 / 停用灰（消费方列定义带 slot: 'status' 时启用本渲染） -->
      <template #status="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="asRow(row).status === statusValues.ENABLED ? 'success' : undefined"
          :color="asRow(row).status === statusValues.ENABLED ? undefined : DISABLED_TAG_COLOR"
        >
          {{ statusNames[asRow(row).status ?? statusValues.DISABLED] }}
        </n-tag>
      </template>
      <template #actions="{ row }">
        <span class="inline-flex gap-3">
          <n-button
            text
            type="primary"
            size="small"
            @click="
              setEditing({
                id: asRow(row).id,
                name: asRow(row).name,
                remark: asRow(row).remark ?? undefined,
                status: asRow(row).status,
                version: asRow(row).version,
              })
            "
          >
            编辑
          </n-button>
          <n-button
            v-if="supportsStatus"
            text
            size="small"
            :disabled="saving"
            :type="asRow(row).status === statusValues.DISABLED ? 'primary' : 'error'"
            @click="toggleStatus(asRow(row) as unknown as T)"
          >
            {{ asRow(row).status === statusValues.DISABLED ? statusNames.enabled : statusNames.disabled }}
          </n-button>
          <n-popconfirm @positive-click="confirmDelete(asRow(row))">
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
    <n-modal
      v-model:show="modalOpen"
      preset="card"
      :title="editing?.id ? `编辑${title}` : `新增${title}`"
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
            :maxlength="nameMaxLength"
          />
        </n-form-item>
        <n-form-item
          v-if="supportsStatus && editing?.id"
          label="状态"
          path="status"
        >
          <n-radio-group v-model:value="formModel.status">
            <n-radio :value="statusValues.ENABLED">
              {{ statusNames.enabled }}
            </n-radio>
            <n-radio :value="statusValues.DISABLED">
              {{ statusNames.disabled }}
            </n-radio>
          </n-radio-group>
        </n-form-item>
        <n-form-item
          v-if="supportsRemark"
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
