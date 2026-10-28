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
  NForm,
  NFormItem,
  NInput,
  NModal,
  NPopconfirm,
  NRadio,
  NRadioGroup,
  NTag,
  type FormInst,
  type FormRules,
} from 'naive-ui';
import { useMutation, useQueryClient, type UseQueryReturnType } from '@tanstack/vue-query';
import {
  BRAND_STATUS,
  BRAND_STATUS_NAMES,
  UNIT_STATUS,
  UNIT_STATUS_NAMES,
} from '@butler/api-contracts';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProPagination, ProRow } from '@/components/ui/pro-table';
import { usePermission } from '@/composables/use-permission';
import { useDebounced } from '@/composables/use-debounced';
import { toastSuccess } from '@/api/toast';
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
    ) => UseQueryReturnType<{ list: T[]; total?: number }, Error>;
    columns: ProColumn[];
    /** 名称输入上限（品牌 50 / 单位 20，与契约一致） */
    nameMaxLength: number;
    /** 是否带备注编辑（品牌有 / 单位无） */
    supportsRemark?: boolean;
    /** 是否带状态列（行内启停开关 + 编辑弹窗状态单选；品牌有 / 单位无） */
    supportsStatus?: boolean;
    /** 服务端分页（品牌有；单位无=本地分页）。true 时把 page/pageSize 传给 useList 并走 remote 分页条 */
    serverPagination?: boolean;
    save: (values: MasterDataSavePayload) => Promise<unknown>;
    remove: (id: number, version?: number) => Promise<unknown>;
  }>(),
  { supportsRemark: false, supportsStatus: false, serverPagination: false },
);

/**
 * 小集合维护页（品牌/单位同构）。泛型行类型 + 统一最小行接口（id/name）；
 * 保存/删除行为由调用方注入（save/remove），组件不感知具体接口——
 * 避免 `title === '品牌'` 式字符串分支决定行为。
 */
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = computed(() => has('product.manage'));

const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const page = ref(1);
const pageSize = ref(20);
// 关键字变化回到第 1 页（避免停在不存在的页码）；服务端分页依赖它
watch(debouncedKeyword, () => {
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

const { data, isFetching } = props.useList(debouncedKeyword, page, pageSize);
// 分页形态：服务端分页（品牌）走 remote（total 来自后端）；否则本地切片（单位，全量在手）
const paginationConfig = computed<ProPagination>(() =>
  props.serverPagination
    ? { mode: 'remote', total: data.value?.total ?? 0, pageSize: pageSize.value }
    : { mode: 'local', pageSize: 20 },
);

// 打开编辑时灌入当前行（naive 无 initialValues 概念，模型直接赋值）
watch(editing, (e) => {
  if (!e) return;
  formModel.name = e.name;
  formModel.remark = e.remark ?? '';
  formModel.status = e.status ?? statusValues.ENABLED;
  formRef.value?.restoreValidation();
});

const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: (values: MasterDataSavePayload) => props.save(values),
  onSuccess: () => {
    toastSuccess('保存成功');
    editing.value = null;
    void queryClient.invalidateQueries({ queryKey: ['master-data', props.domain] });
  },
});
const { mutate: deleteMutate } = useMutation({
  // 乐观锁（P3）：把行上的 version 一并传给删除端点，实现「看到即删」；
  // 不带 version 时后端退化为无条件删除（unit 等非乐观锁域忽略该参数）
  mutationFn: (row: { id: number; version?: number }) => props.remove(row.id, row.version),
  onSuccess: () => {
    toastSuccess('删除成功');
    void queryClient.invalidateQueries({ queryKey: ['master-data', props.domain] });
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
      <search-input
        v-model:value="keyword"
        placeholder="名称关键字"
        style="width: 360px"
      />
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
    </template>
    <pro-table
      row-key="id"
      :persistence-key="`master-data.${title}`"
      :caption="`${title}列表`"
      :columns="actionColumns"
      :data="data?.list ?? []"
      :loading="isFetching"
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
  </list-shell>
</template>
