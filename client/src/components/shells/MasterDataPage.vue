<script lang="ts">
import type { BrandStatus, UnitStatus } from '@butler/api-contracts';

/** 品牌页与单位页共用的启停状态域（两域同构、常量各自独立；任一域扩状态值时 NAMES_OF 的 Record 类型失配报错） */
export type ArchiveStatus = BrandStatus | UnitStatus;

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
  type ArchiveUsageResult,
} from '@butler/api-contracts';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProPagination, ProRow } from '@/components/ui/pro-table';
import ArchiveUsageDrawer from '@/components/shells/ArchiveUsageDrawer.vue';
import { usePermission } from '@/composables/use-permission';
import { usePagination } from '@/composables/use-pagination';
import { useDebounced } from '@/composables/use-debounced';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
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
    /** 引用可见性：列内「商品数」按钮 + 引用抽屉（需同时传 useUsage） */
    usage?: boolean;
    useUsage?: (
      id: Ref<number | null>,
      keyword: Ref<string>,
      page: Ref<number>,
      pageSize: Ref<number>,
    ) => UseQueryReturnType<ArchiveUsageResult, Error>;
    /** 批量启停（传了才出现多选列与批量下拉；与 batchDelete 一起提供） */
    batchStatus?: (ids: number[], status: ArchiveStatus) => Promise<{ updated: number }>;
    /** 批量删除（部分成功语义：被引用/不存在行进 skipped） */
    batchDelete?: (ids: number[]) => Promise<ArchiveBatchDeleteResult>;
    save: (values: MasterDataSavePayload) => Promise<unknown>;
    remove: (id: number, version?: number) => Promise<unknown>;
  }>(),
  {
    supportsRemark: false,
    supportsStatus: false,
    serverPagination: false,
    statusFilter: false,
    usage: false,
    useUsage: undefined,
    batchStatus: undefined,
    batchDelete: undefined,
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
const { has } = usePermission();
const canManage = computed(() => has('product.manage'));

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

// ---------------- 引用可见性（列内「商品数」→ 输出口抽屉） ----------------
const usageRow = ref<{ id: number; name: string } | null>(null);
const usageId = computed(() => usageRow.value?.id ?? null);
const usageName = computed(() => usageRow.value?.name ?? null);
const usageOpen = computed({
  get: () => usageRow.value !== null,
  set: (v: boolean) => {
    if (!v) usageRow.value = null;
  },
});
function openUsage(row: ProRow) {
  const r = asRow(row);
  usageRow.value = { id: r.id, name: r.name };
}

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
  mutationFn: (input: { ids: number[]; status: ArchiveStatus }) =>
    props.batchStatus!(input.ids, input.status),
  onSuccess: (r, input) => {
    if (r.updated === 0) {
      // 只更新状态需变化的行：全部已是目标状态时如实提示，不报「已启用 0 个」
      toastSuccess(
        input.status === statusValues.ENABLED
          ? `所选${props.title}均已是启用状态，无需变更`
          : `所选${props.title}均已是停用状态，无需变更`,
      );
    } else {
      toastSuccess(
        input.status === statusValues.ENABLED
          ? `已启用 ${r.updated} 个${props.title}`
          : `已停用 ${r.updated} 个${props.title}（退出新建候选，历史数据不受影响）`,
      );
    }
    selectedKeys.value = [];
    refreshDomain();
  },
});

const { mutate: batchDeleteMutate, isPending: batchDeleting } = useMutation({
  mutationFn: (ids: number[]) => props.batchDelete!(ids),
  onSuccess: (r) => {
    if (r.deleted) toastSuccess(`已删除 ${r.deleted} 个${props.title}`);
    if (r.skipped.length) toastWarning(`${formatBatchSkipped(r.skipped)}，未删除`);
    // 两路都空：选中的行在别处刚被删干净了。原来一片安静，用户会当成按钮没生效
    if (!r.deleted && !r.skipped.length) {
      toastWarning(`没有可删除的${props.title}（可能已被他人删除，请刷新）`);
    }
    selectedKeys.value = [];
    refreshDomain();
  },
});

function confirmBatchDelete(ids: number[]) {
  dialog.warning({
    title: `批量删除${props.title}`,
    content: `确定删除已选的 ${ids.length} 个${props.title}？已被商品引用的会被跳过。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => batchDeleteMutate(ids),
  });
}

function onBatchAction(key: string | number) {
  if (!selectedKeys.value.length) {
    toastWarning(`请先勾选${props.title}`);
    return;
  }
  const ids = [...selectedKeys.value];
  if (key === 'enable') batchStatusMutate({ ids, status: statusValues.ENABLED });
  if (key === 'disable') batchStatusMutate({ ids, status: statusValues.DISABLED });
  if (key === 'delete') confirmBatchDelete(ids);
}

// 打开编辑时灌入当前行（naive 无 initialValues 概念，模型直接赋值）
watch(editing, (e) => {
  if (!e) return;
  formModel.name = e.name;
  formModel.remark = e.remark ?? '';
  formModel.status = e.status ?? statusValues.ENABLED;
  formRef.value?.restoreValidation();
});

// 行内启停标记：onSuccess 据此判断这次保存是"启停"还是"弹窗保存"，文案分开
const statusToggleId = ref<number | null>(null);

const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: (values: MasterDataSavePayload) => props.save(values),
  onSuccess: (_saved, values) => {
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
  onSettled: () => {
    statusToggleId.value = null;
  },
});
const { mutate: deleteMutate } = useMutation({
  // 乐观锁（P3）：把行上的 version 一并传给删除端点，实现「看到即删」；
  // 不带 version 时后端退化为无条件删除（unit 等非乐观锁域忽略该参数）
  mutationFn: (row: { id: number; version?: number }) => props.remove(row.id, row.version),
  onSuccess: () => {
    toastSuccess('删除成功');
    refreshDomain();
  },
});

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

// 行内启停：复用保存通道带全量字段（名称/备注原样回传 + 翻转状态），
// 免去独立 toggle 端点；错误统一由拦截器 toast。remark 为 null 时原样传 null
// （契约 nullable = 清空；此前转 undefined 在差量语义下等于"不改动"，只是碰巧效果相同）
function toggleStatus(record: T) {
  if (saving.value) return; // 防双击重复提交
  const r = record as unknown as MasterDataSavePayload;
  statusToggleId.value = r.id;
  void saveAsync({
    id: r.id,
    name: r.name,
    remark: r.remark ?? null,
    status: r.status === statusValues.DISABLED ? statusValues.ENABLED : statusValues.DISABLED,
    version: r.version,
  });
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

// 表单提交：先校验再保存；校验失败不关弹窗
async function handleOk(): Promise<boolean> {
  if (!editing.value) return false;
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  try {
    const remark = formModel.remark.trim();
    await saveAsync({
      id: editing.value.id,
      name: formModel.name,
      // 空串 = 清空（差量契约 api.md:15）：此前 `|| undefined` 把"清空"发成"不改动"，
      // 备注填过就再也删不掉。新建时空备注也落 null（与库内可空列一致）
      remark: remark || null,
      ...(props.supportsStatus && editing.value.id ? { status: formModel.status } : {}),
      // 乐观锁：编辑回传当前版本（version CAS 域）；新建 id=0 不含 version
      ...(editing.value.id ? { version: editing.value.version } : {}),
    });
    return true;
  } catch {
    return false; // 业务错误已由拦截器统一 toast
  }
}

// 操作列（管理权限可见，固定右侧）：编辑 / 启停 / 删除（Popconfirm）
const actionColumns = computed<ProColumn[]>(() => {
  if (!canManage.value) return props.columns;
  return [
    ...props.columns,
    {
      key: 'actions',
      title: '操作',
      width: props.supportsStatus ? 180 : 150,
      align: 'center',
      fixed: 'right',
      slot: 'actions',
    },
  ];
});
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
        v-if="canManage"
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
        v-if="canManage && batchStatus"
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
      <!-- 引用商品数：点数字进抽屉看明细（usage 能力启用时；消费方列定义带 slot: 'productCount'） -->
      <template #productCount="{ row }">
        <n-button
          text
          size="small"
          :type="Number((row as { productCount?: number }).productCount ?? 0) > 0 ? 'primary' : 'default'"
          @click="openUsage(row)"
        >
          {{ (row as { productCount?: number }).productCount ?? 0 }}
        </n-button>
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
          <n-popconfirm @positive-click="deleteMutate(asRow(row))">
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
    <!-- 引用明细抽屉（点「商品数」打开，只读）：与品牌页共用同一实现 -->
    <archive-usage-drawer
      v-if="usage && useUsage"
      :id="usageId"
      v-model:show="usageOpen"
      :name="usageName"
      :cache-key="`master-data.${domain}`"
      :caption="`${title}引用商品`"
      :use-usage="useUsage"
    />
  </list-shell>
</template>
