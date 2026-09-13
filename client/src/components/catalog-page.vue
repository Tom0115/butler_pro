<script lang="ts">
/** 保存入参：id = 0 表示新建 */
export interface CatalogSavePayload {
  id: number;
  name: string;
  remark?: string;
}
</script>

<script setup lang="ts" generic="T extends { id: number; name: string }">
import { NButton, NForm, NFormItem, NInput, NModal, NPopconfirm, type FormInst } from 'naive-ui';
import { useMutation, useQueryClient, type UseQueryReturnType } from '@tanstack/vue-query';
import { AgTable, cellRendererFn, type AgTableColumn } from './ag-table';
import { usePermission } from '@/composables/use-permission';
import { useDebounced } from '@/composables/use-debounced';
import { toastSuccess } from '@/api/toast';
import AppIcon from './app-icon/app-icon.vue';
import SearchInput from './search-input/search-input.vue';

interface EditShape {
  id: number;
  name: string;
  remark?: string;
}

const props = withDefaults(
  defineProps<{
    title: string;
    /** 失效域：增删改后只 invalidate ['catalog', domain] 前缀，不波及 catalog 下其他域（品牌/单位互不影响，也不牵动分类树） */
    domain: string;
    useList: (keyword: Ref<string>) => UseQueryReturnType<{ list: T[] }, Error>;
    columns: AgTableColumn<T>[];
    /** 名称输入上限（品牌 50 / 单位 20，与契约一致） */
    nameMaxLength: number;
    /** 是否带备注编辑（品牌有 / 单位无） */
    supportsRemark?: boolean;
    save: (values: CatalogSavePayload) => Promise<unknown>;
    remove: (id: number) => Promise<unknown>;
  }>(),
  { supportsRemark: false },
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
const formModel = reactive<{ name: string; remark: string }>({ name: '', remark: '' });

const { data, isFetching } = props.useList(debouncedKeyword);

// 打开编辑时灌入当前行（naive 无 initialValues 概念，模型直接赋值）
watch(editing, (e) => {
  if (!e) return;
  formModel.name = e.name;
  formModel.remark = e.remark ?? '';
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
    });
    return true;
  } catch {
    return false; // 业务错误已由拦截器统一 toast
  }
}

const actionColumns = computed<AgTableColumn<T>[]>(() => {
  if (!canManage.value) return props.columns;
  return [
    ...props.columns,
    {
      colId: 'actions',
      headerName: '操作',
      width: 150,
      pinned: 'right',
      cellRenderer: cellRendererFn<T, unknown>((p) => {
        const record = p.data;
        if (!record) return h('span');
        return h('span', [
          h(
            NButton,
            { text: true, type: 'primary', size: 'small', onClick: () =>
              setEditing({
                id: record.id,
                name: record.name,
                remark: (record as { remark?: string | null }).remark ?? undefined,
              }),
            },
            () => '编辑',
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
  <div class="flex h-full flex-col">
    <h4 class="mb-[16px] text-xl font-semibold leading-[1.35] text-black/88">
      {{ title }}管理
    </h4>
    <div style="margin-bottom: 16px; display: flex; gap: 8px">
      <SearchInput
        v-model:value="keyword"
        placeholder="名称关键字"
        style="width: 200px"
      />
      <NButton
        v-if="canManage"
        type="primary"
        @click="setEditingNew"
      >
        <template #icon>
          <AppIcon
            name="plus"
            :size="14"
          />
        </template>
        新增{{ title }}
      </NButton>
    </div>
    <AgTable
      row-key="id"
      :persistence-key="`catalog.${title}`"
      :columns="actionColumns"
      :row-data="data?.list"
      :loading="isFetching"
    />
    <NModal
      v-model:show="modalOpen"
      preset="card"
      :title="editing?.id ? `编辑${title}` : `新增${title}`"
      style="width: 420px"
    >
      <NForm
        ref="formRef"
        :model="formModel"
        label-placement="left"
        :label-width="60"
        :show-require-mark="false"
      >
        <NFormItem
          label="名称"
          path="name"
        >
          <NInput
            v-model:value="formModel.name"
            :maxlength="nameMaxLength"
          />
        </NFormItem>
        <NFormItem
          v-if="supportsRemark"
          label="备注"
          path="remark"
        >
          <NInput
            v-model:value="formModel.remark"
            type="textarea"
            :rows="2"
            :maxlength="200"
          />
        </NFormItem>
      </NForm>
      <template #footer>
        <div class="flex justify-end gap-[8px]">
          <NButton
            :disabled="saving"
            @click="modalOpen = false"
          >
            取消
          </NButton>
          <NButton
            type="primary"
            :loading="saving"
            @click="handleOk"
          >
            确认
          </NButton>
        </div>
      </template>
    </NModal>
  </div>
</template>
