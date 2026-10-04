<script lang="ts">
/** 保存入参：id = 0 表示新建 */
export interface CatalogSavePayload {
  id: number;
  name: string;
  remark?: string;
  /** 状态（supportsStatus 域有效；仅编辑传，undefined = 不改动） */
  status?: 'enabled' | 'disabled';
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
} from 'naive-ui';
import { useMutation, useQueryClient, type UseQueryReturnType } from '@tanstack/vue-query';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import { usePermission } from '@/composables/use-permission';
import { useDebounced } from '@/composables/use-debounced';
import { toastSuccess } from '@/api/toast';
import { tagDisabled } from '@/styles/tokens';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import ListShell from '@/components/shells/ListShell.vue';
defineOptions({ name: 'CatalogPage' });

interface EditShape {
  id: number;
  name: string;
  remark?: string;
  status?: 'enabled' | 'disabled';
}

// 停用 Tag 专属灰（弱化表达"不可用"，文字深于占位灰）：口径单源在 styles/tokens.ts tagDisabled
const DISABLED_TAG_COLOR = tagDisabled;

// slot 行取值（slot 负载是 ProRow/泛型 T 双形态，经中间形状一次收窄供模板消费）
interface SlotRow {
  id: number;
  name: string;
  remark?: string | null;
  status?: 'enabled' | 'disabled';
}
function asRow(row: ProRow): SlotRow {
  return row as unknown as SlotRow;
}

const props = withDefaults(
  defineProps<{
    title: string;
    /** 失效域：增删改后只 invalidate ['catalog', domain] 前缀，不波及 catalog 下其他域（品牌/单位互不影响，也不牵动分类树） */
    domain: string;
    useList: (keyword: Ref<string>) => UseQueryReturnType<{ list: T[] }, Error>;
    columns: ProColumn[];
    /** 名称输入上限（品牌 50 / 单位 20，与契约一致） */
    nameMaxLength: number;
    /** 是否带备注编辑（品牌有 / 单位无） */
    supportsRemark?: boolean;
    /** 是否带状态列（行内启停开关 + 编辑弹窗状态单选；品牌有 / 单位无） */
    supportsStatus?: boolean;
    save: (values: CatalogSavePayload) => Promise<unknown>;
    remove: (id: number) => Promise<unknown>;
  }>(),
  { supportsRemark: false, supportsStatus: false },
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
const editing = ref<EditShape | null>(null);
const formRef = ref<FormInst | null>(null);
const formModel = reactive<{ name: string; remark: string; status: 'enabled' | 'disabled' }>({
  name: '',
  remark: '',
  status: 'enabled',
});

const { data, isFetching } = props.useList(debouncedKeyword);

// 打开编辑时灌入当前行（naive 无 initialValues 概念，模型直接赋值）
watch(editing, (e) => {
  if (!e) return;
  formModel.name = e.name;
  formModel.remark = e.remark ?? '';
  formModel.status = e.status ?? 'enabled';
  formRef.value?.restoreValidation();
});

const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: (values: CatalogSavePayload) => props.save(values),
  onSuccess: () => {
    toastSuccess('保存成功');
    editing.value = null;
    void queryClient.invalidateQueries({ queryKey: ['catalog', props.domain] });
  },
});
const { mutate: deleteMutate } = useMutation({
  mutationFn: (id: number) => props.remove(id),
  onSuccess: () => {
    toastSuccess('删除成功');
    void queryClient.invalidateQueries({ queryKey: ['catalog', props.domain] });
  },
});

function setEditing(record: EditShape) {
  editing.value = record;
}

// 行内启停：复用保存通道带全量字段（名称/备注原样回传 + 翻转状态），
// 免去独立 toggle 端点；错误统一由拦截器 toast。remark 为 null 时转 undefined
// （契约 optional 只收 undefined，弹窗保存路径同此口径）
function toggleStatus(record: T) {
  const r = record as unknown as CatalogSavePayload;
  void saveAsync({
    id: r.id,
    name: r.name,
    remark: r.remark ?? undefined,
    status: r.status === 'disabled' ? 'enabled' : 'disabled',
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
    await saveAsync({
      id: editing.value.id,
      name: formModel.name,
      remark: formModel.remark || undefined,
      ...(props.supportsStatus && editing.value.id ? { status: formModel.status } : {}),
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
  <list-shell
    :title="`${title}管理`"
    description="名称唯一；停用后退出新单选择，历史单据不受影响"
  >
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
      :persistence-key="`catalog.${title}`"
      :caption="`${title}列表`"
      :columns="actionColumns"
      :data="data?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'local', pageSize: 20 }"
    >
      <!-- 状态列：启用绿 / 停用灰（消费方列定义带 slot: 'status' 时启用本渲染） -->
      <template #status="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="asRow(row).status === 'enabled' ? 'success' : undefined"
          :color="asRow(row).status === 'enabled' ? undefined : DISABLED_TAG_COLOR"
        >
          {{ asRow(row).status === 'enabled' ? '启用' : '停用' }}
        </n-tag>
      </template>
      <template #actions="{ row }">
        <span class="inline-flex gap-[12px]">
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
              })
            "
          >
            编辑
          </n-button>
          <n-button
            v-if="supportsStatus"
            text
            size="small"
            :type="asRow(row).status === 'disabled' ? 'primary' : 'error'"
            @click="toggleStatus(asRow(row) as unknown as T)"
          >
            {{ asRow(row).status === 'disabled' ? '启用' : '停用' }}
          </n-button>
          <n-popconfirm @positive-click="deleteMutate(asRow(row).id)">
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
            <n-radio value="enabled">
              启用
            </n-radio>
            <n-radio value="disabled">
              停用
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
        <div class="flex justify-end gap-[8px]">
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
