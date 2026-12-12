<script setup lang="ts">
import { NFormItem, NInput, NTreeSelect } from 'naive-ui';
import ModalForm from '@/components/ui/ModalForm.vue';
import { CATEGORY_NAME_MAX } from '@butler/api-contracts';
import type { CategorySavePayload } from './use-category-actions';
import { PARENT_NONE, type CategoryParentTreeNode } from './category-tree-options';
defineOptions({ name: 'CategoryEditModal' });

/** 编辑态载荷（null = 弹窗关闭）；id = 0 表示新建。排序由服务端 append-only 维护，表单不设排序字段 */
export type CategoryEditing = CategorySavePayload | null;

const props = withDefaults(
  defineProps<{
    /** 非空 = 打开弹窗并灌入该行（parentId = 当前上级） */
    editing: CategoryEditing;
    /** 上级候选树（容器已排除自己与自己的子孙，已按序号排好；缩进即层级） */
    parentOptions: CategoryParentTreeNode[];
    saving: boolean;
    /** 确认按钮文案（商品表单的"随手新建"场景传"新增并选中"） */
    confirmText?: string;
  }>(),
  { confirmText: '确认' },
);

const emit = defineEmits<{
  /** 表单校验通过：交给容器调保存（服务端动作不在弹窗内发生） */
  confirm: [values: CategorySavePayload];
  cancel: [];
}>();

const formModel = reactive<{ name: string; parentSelect: string }>({
  name: '',
  parentSelect: PARENT_NONE,
});

// 打开时灌入当前行（校验态由 ModalForm 打开时复位）
watch(
  () => props.editing,
  (e) => {
    if (!e) return;
    formModel.name = e.name ?? '';
    formModel.parentSelect = e.parentId ?? PARENT_NONE;
  },
);

// 关闭离场动画期间 title 由 ModalForm 缓存，宿主不再维护 lastEditing
const title = computed(() => (props.editing?.id ? '编辑分类' : '新建分类'));

function handleOk() {
  if (!props.editing) return;
  emit('confirm', {
    id: props.editing.id,
    parentId: formModel.parentSelect === PARENT_NONE ? null : formModel.parentSelect,
    name: formModel.name,
    // 乐观锁令牌原样回传（新建时 undefined）：服务端据此判断手上的快照是否已过期
    version: props.editing.version,
  });
}
</script>

<template>
  <modal-form
    :show="!!editing"
    :title="title"
    :width="420"
    :label-width="88"
    :model="formModel"
    :loading="saving"
    :confirm-text="confirmText"
    @update:show="(v: boolean) => !v && emit('cancel')"
    @confirm="handleOk"
  >
    <n-form-item
      label="分类名称"
      path="name"
      :rule="{ required: true, message: '请输入分类名称', trigger: 'blur' }"
    >
      <n-input
        v-model:value="formModel.name"
        :maxlength="CATEGORY_NAME_MAX"
      />
    </n-form-item>
    <n-form-item
      label="上级分类"
      path="parentSelect"
    >
      <n-tree-select
        v-model:value="formModel.parentSelect"
        :options="parentOptions"
        filterable
        default-expand-all
        :menu-props="{ class: 'max-h-72' }"
        placeholder="输入名称筛选"
      />
    </n-form-item>
  </modal-form>
</template>
