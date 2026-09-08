<script setup lang="ts">
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NModal,
  NPopconfirm,
  NTree,
  type FormInst,
  type TreeOption,
} from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { catalogApi } from '@/api/catalog';
import AppIcon from '@/components/app-icon/app-icon.vue';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess } from '@/api/toast';

interface EditShape {
  /** 0 = 新建；>0 = 编辑该分类 */
  id: number;
  /** 新建时的父分类（null = 建大类）；编辑时不可改层级 */
  parentId: number | null;
  name: string;
  sortOrder?: number;
}

/** 商品分类维护（两级树，REQUIREMENTS 5.6） */
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('product.manage');

const keyword = ref('');
const editing = ref<EditShape | null>(null);
const formRef = ref<FormInst | null>(null);
const formModel = reactive<{ name: string; sortOrder: number | null }>({ name: '', sortOrder: null });

const { data: treeData } = useQuery({
  queryKey: ['catalog', 'category', keyword],
  queryFn: () => catalogApi.categoryTree({ keyword: keyword.value || undefined }),
});
const tree = computed(() => treeData.value?.list ?? []);

function invalidate() {
  void queryClient.invalidateQueries({ queryKey: ['catalog', 'category'] });
}

const { mutate: saveMutate, isPending: saving } = useMutation({
  mutationFn: (values: { id: number; parentId: number | null; name: string; sortOrder?: number }) =>
    values.id
      ? catalogApi.categoryUpdate({
          id: values.id,
          name: values.name,
          parentId: values.parentId ?? null,
          sortOrder: values.sortOrder,
        })
      : catalogApi.categoryCreate({
          name: values.name,
          parentId: values.parentId ?? null,
          sortOrder: values.sortOrder,
        }),
  onSuccess: () => {
    toastSuccess('保存成功');
    editing.value = null;
    invalidate();
  },
});
const { mutate: deleteMutate } = useMutation({
  mutationFn: (id: number) => catalogApi.categoryDelete({ id }),
  onSuccess: () => {
    toastSuccess('删除成功');
    invalidate();
  },
});

// naive TreeOption 携带业务字段（isParent/sortOrder）供 renderLabel 读取
interface CategoryTreeOption extends TreeOption {
  id: number;
  name: string;
  sortOrder?: number;
  isParent: boolean;
}

const treeOptions = computed<CategoryTreeOption[]>(() =>
  tree.value.map((n) => ({
    key: n.id,
    label: n.name,
    id: n.id,
    name: n.name,
    sortOrder: n.sortOrder,
    isParent: n.children.length > 0,
    children: n.children.length
      ? n.children.map<CategoryTreeOption>((c) => ({
          key: c.id,
          label: c.name,
          id: c.id,
          name: c.name,
          sortOrder: c.sortOrder,
          isParent: false,
        }))
      : undefined,
  })),
);

function renderLabel({ option }: { option: TreeOption }) {
  const n = option as CategoryTreeOption;
  const actions = canManage
    ? h('span', { class: 'hidden group-hover:inline-flex' }, [
        n.isParent &&
          h(
            NButton,
            {
              text: true,
              type: 'primary',
              size: 'small',
              onClick: (e: MouseEvent) => {
                e.stopPropagation();
                editing.value = { id: 0, parentId: n.id, name: '' };
              },
            },
            () => '加子类',
          ),
        h(
          NButton,
          {
            text: true,
            type: 'primary',
            size: 'small',
            onClick: (e: MouseEvent) => {
              e.stopPropagation();
              editing.value = { id: n.id, parentId: null, name: n.name, sortOrder: n.sortOrder };
            },
          },
          () => '编辑',
        ),
        h(
          NPopconfirm,
          { onPositiveClick: () => deleteMutate(n.id) },
          {
            default: () => '确认删除该分类？',
            trigger: () =>
              h(
                NButton,
                {
                  text: true,
                  type: 'error',
                  size: 'small',
                  onClick: (e: MouseEvent) => e.stopPropagation(),
                },
                () => '删除',
              ),
          },
        ),
      ])
    : null;
  return h(
    'span',
    { style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } },
    [h('span', n.name), actions],
  );
}

function openCreateRoot() {
  editing.value = { id: 0, parentId: null, name: '' };
}

// 打开弹窗时灌入当前行
watch(editing, (e) => {
  if (!e) return;
  formModel.name = e.name;
  formModel.sortOrder = e.sortOrder ?? null;
  formRef.value?.restoreValidation();
});

async function handleOk(): Promise<boolean> {
  if (!editing.value) return false;
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  saveMutate({
    id: editing.value.id,
    parentId: editing.value.parentId,
    name: formModel.name,
    sortOrder: formModel.sortOrder ?? undefined,
  });
  return true;
}

const modalTitle = computed(() => {
  if (!editing.value) return '';
  if (editing.value.id) return '编辑分类';
  if (editing.value.parentId) {
    return `新建子分类（父级：${tree.value.find((n) => n.id === editing.value!.parentId)?.name ?? ''}）`;
  }
  return '新建大类';
});
</script>

<template>
  <div>
    <h4 class="mb-4 text-xl font-semibold leading-[1.35] text-black/88">
      商品分类
    </h4>
    <div style="margin-bottom: 16px; display: flex; gap: 8px">
      <NInput
        v-model:value="keyword"
        placeholder="名称关键字"
        style="width: 200px"
        clearable
      />
      <NButton
        v-if="canManage"
        type="primary"
        @click="openCreateRoot"
      >
        <template #icon>
          <AppIcon
            name="plus"
            :size="14"
          />
        </template>
        新增大类
      </NButton>
    </div>
    <NTree
      :data="treeOptions"
      block-node
      default-expand-all
      :selectable="false"
      :render-label="renderLabel"
      :node-props="() => ({ class: 'group' })"
      :height="420"
      style="max-width: 720px; overflow: auto"
    />

    <NModal
      :show="!!editing"
      preset="dialog"
      :title="modalTitle"
      positive-text="确认"
      negative-text="取消"
      :loading="saving"
      @positive-click="handleOk"
      @negative-click="editing = null"
      @update:show="(v: boolean) => !v && (editing = null)"
    >
      <NForm
        ref="formRef"
        :model="formModel"
        label-placement="top"
        :show-require-mark="true"
      >
        <NFormItem
          label="分类名称"
          path="name"
          :rule="{ required: true, message: '请输入分类名称', trigger: 'blur' }"
        >
          <NInput
            v-model:value="formModel.name"
            :maxlength="50"
          />
        </NFormItem>
        <NFormItem
          label="同级排序（小的在前）"
          path="sortOrder"
        >
          <NInputNumber
            v-model:value="formModel.sortOrder"
            :min="0"
            :precision="0"
            style="width: 100%"
          />
        </NFormItem>
        <span
          v-if="editing?.id"
          style="color: rgba(0, 0, 0, 0.45)"
        >
          编辑不可变更层级；移动层级请删除后重建。
        </span>
      </NForm>
    </NModal>
  </div>
</template>
