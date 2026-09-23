<script lang="ts">
/** 保存入参：id = 0 表示新建 */
export interface CatalogSavePayload {
  id: number;
  name: string;
  remark?: string;
  /** 显示排序（supportsSort 域有效；缺省 = 服务端追加末位） */
  sortOrder?: number;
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
  NInputNumber,
  NModal,
  NPopconfirm,
  NRadio,
  NRadioGroup,
  type FormInst,
} from 'naive-ui';
import { useMutation, useQueryClient, type UseQueryReturnType } from '@tanstack/vue-query';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import { usePermission } from '@/composables/use-permission';
import { useDebounced } from '@/composables/use-debounced';
import { toastSuccess } from '@/api/toast';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import ListShell from '@/components/shells/ListShell.vue';
defineOptions({ name: 'CatalogPage' });

interface EditShape {
  id: number;
  name: string;
  remark?: string;
  status?: 'enabled' | 'disabled';
  sortOrder?: number | null;
}

const props = withDefaults(
  defineProps<{
    title: string;
    /** 失效域：增删改后只 invalidate ['catalog', domain] 前缀，不波及 catalog 下其他域（品牌/单位互不影响，也不牵动分类树） */
    domain: string;
    useList: (keyword: Ref<string>) => UseQueryReturnType<{ list: T[] }, Error>;
    columns: DataTableColumn<T>[];
    /** 名称输入上限（品牌 50 / 单位 20，与契约一致） */
    nameMaxLength: number;
    /** 是否带备注编辑（品牌有 / 单位无） */
    supportsRemark?: boolean;
    /** 是否带状态列（行内启停开关 + 编辑弹窗状态单选；品牌有 / 单位无） */
    supportsStatus?: boolean;
    /** 是否带显示排序编辑（品牌有 / 单位排序由迁移预置无入口） */
    supportsSort?: boolean;
    save: (values: CatalogSavePayload) => Promise<unknown>;
    remove: (id: number) => Promise<unknown>;
  }>(),
  { supportsRemark: false, supportsStatus: false, supportsSort: false },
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
const formModel = reactive<{ name: string; remark: string; sortOrder: number | null; status: 'enabled' | 'disabled' }>({
  name: '',
  remark: '',
  sortOrder: null,
  status: 'enabled',
});

const { data, isFetching } = props.useList(debouncedKeyword);

// 打开编辑时灌入当前行（naive 无 initialValues 概念，模型直接赋值）
watch(editing, (e) => {
  if (!e) return;
  formModel.name = e.name;
  formModel.remark = e.remark ?? '';
  formModel.sortOrder = e.sortOrder ?? null;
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

// 行内启停：复用保存通道带全量字段（名称/备注/排序原样回传 + 翻转状态），
// 免去独立 toggle 端点；错误统一由拦截器 toast。remark 为 null 时转 undefined
// （契约 optional 只收 undefined，弹窗保存路径同此口径）
function toggleStatus(record: T) {
  const r = record as unknown as CatalogSavePayload;
  void saveAsync({
    id: r.id,
    name: r.name,
    remark: r.remark ?? undefined,
    ...(props.supportsSort ? { sortOrder: r.sortOrder } : {}),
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
      ...(props.supportsSort ? { sortOrder: formModel.sortOrder ?? undefined } : {}),
      ...(props.supportsStatus && editing.value.id ? { status: formModel.status } : {}),
    });
    return true;
  } catch {
    return false; // 业务错误已由拦截器统一 toast
  }
}

const actionColumns = computed<DataTableColumn<T>[]>(() => {
  if (!canManage.value) return props.columns;
  return [
    ...props.columns,
    {
      colId: 'actions',
      headerName: '操作',
      width: props.supportsStatus ? 180 : 150,
      pinned: 'right',
      cellRenderer: cellRendererFn<T, unknown>((p) => {
        const record = p.data;
        if (!record) return h('span');
        const statusOf = (record as { status?: 'enabled' | 'disabled' }).status;
        return h('span', [
          h(
            NButton,
            {
              text: true,
              type: 'primary',
              size: 'small',
              onClick: () =>
                setEditing({
                  id: record.id,
                  name: record.name,
                  remark: (record as { remark?: string | null }).remark ?? undefined,
                  status: statusOf,
                  sortOrder: (record as { sortOrder?: number | null }).sortOrder ?? null,
                }),
            },
            () => '编辑',
          ),
          props.supportsStatus &&
            h(
              NButton,
              {
                text: true,
                size: 'small',
                type: statusOf === 'disabled' ? 'primary' : 'error',
                onClick: () => toggleStatus(record),
              },
              () => (statusOf === 'disabled' ? '启用' : '停用'),
            ),
          h(
            NPopconfirm,
            {
              onPositiveClick: () => deleteMutate(record.id),
            },
            {
              default: () => '删除后不可恢复，确认删除？',
              trigger: () =>
                h(NButton, { text: true, type: 'error', size: 'small' }, () => '删除'),
            },
          ),
        ]);
      }),
    },
  ];
});
</script>

<template>
  <list-shell>
    <template v-slot:filter>
      <search-input
        v-model:value="keyword"
        placeholder="名称关键字"
        style="width: 360px"
      />
    </template>
    <template v-slot:toolbar>
      <n-button v-if="canManage" type="primary" @click="setEditingNew">
        <template #icon>
          <ui-icon name="plus" :size="14" />
        </template>
        新增{{ title }}
      </n-button>
    </template>
    <data-table
      row-key="id"
      :persistence-key="`catalog.${title}`"
      :columns="actionColumns"
      :row-data="data?.list"
      :loading="isFetching"
      :pagination="{ mode: 'local', pageSize: 20, showSizeChanger: true, hideOnSinglePage: false }"
    />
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
        <n-form-item label="名称" path="name">
          <n-input v-model:value="formModel.name" :maxlength="nameMaxLength" />
        </n-form-item>
        <n-form-item v-if="supportsSort" label="排序" path="sortOrder">
          <n-input-number
            v-model:value="formModel.sortOrder"
            :min="0"
            :precision="0"
            placeholder="留空追加末位"
            style="width: 100%"
          />
        </n-form-item>
        <n-form-item v-if="supportsStatus && editing?.id" label="状态" path="status">
          <n-radio-group v-model:value="formModel.status">
            <n-radio value="enabled">启用</n-radio>
            <n-radio value="disabled">停用</n-radio>
          </n-radio-group>
        </n-form-item>
        <n-form-item v-if="supportsRemark" label="备注" path="remark">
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
          <n-button :disabled="saving" @click="modalOpen = false"> 取消 </n-button>
          <n-button type="primary" :loading="saving" @click="handleOk"> 确认 </n-button>
        </div>
      </template>
    </n-modal>
  </list-shell>
</template>
