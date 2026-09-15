<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput, NModal, NSelect, type FormInst } from 'naive-ui';
import type { CategorySavePayload } from './use-category-actions';
defineOptions({ name: 'CategoryEditModal' });

/** 编辑态载荷（null = 弹窗关闭）；id = 0 表示新建。排序由树内拖拽维护，表单不设排序字段 */
export type CategoryEditing = Omit<CategorySavePayload, never> | null;

const props = withDefaults(
  defineProps<{
    /** 非空 = 打开弹窗并灌入该行（parentId = 当前上级） */
    editing: CategoryEditing;
    /** 可选的上级分类（容器已排除自己与自己的子孙） */
    parentOptions: Array<{ id: number; name: string }>;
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

/** 上级下拉的哨兵值：0 = 无（作为一级大类） */
const NO_PARENT = 0;

const formRef = ref<FormInst | null>(null);
const formModel = reactive<{ name: string; parentSelect: number }>({
  name: '',
  parentSelect: NO_PARENT,
});

// 打开时灌入当前行
watch(
  () => props.editing,
  (e) => {
    if (!e) return;
    formModel.name = e.name;
    formModel.parentSelect = e.parentId ?? NO_PARENT;
    formRef.value?.restoreValidation();
  },
);

const parentSelectOptions = computed(() => [
  { label: '无（作为一级大类）', value: NO_PARENT },
  ...props.parentOptions.map((p) => ({ label: p.name, value: p.id })),
]);

// 关闭离场动画期间 editing 已变 null，title 若随之清空会让 card header 高度塌陷；
// 缓存最近一次非空载荷供 title 使用
const lastEditing = ref<CategoryEditing>(null);
watch(
  () => props.editing,
  (e) => {
    if (e) lastEditing.value = e;
  },
  { immediate: true },
);
const title = computed(() => (lastEditing.value?.id ? '编辑分类' : '新建分类'));

async function handleOk(): Promise<boolean> {
  if (!props.editing) return false;
  try {
    await formRef.value?.validate();
  } catch {
    return false; // 校验失败保持弹窗
  }
  emit('confirm', {
    id: props.editing.id,
    parentId: formModel.parentSelect === NO_PARENT ? null : formModel.parentSelect,
    name: formModel.name,
  });
  return true;
}
</script>

<template>
  <n-modal
    :show="!!editing"
    preset="card"
    :title="title"
    style="width: 420px"
    @update:show="(v: boolean) => !v && emit('cancel')"
  >
    <n-form
      ref="formRef"
      :model="formModel"
      label-placement="left"
      :label-width="88"
      :show-require-mark="true"
    >
      <n-form-item
        label="分类名称"
        path="name"
        :rule="{ required: true, message: '请输入分类名称', trigger: 'blur' }"
      >
        <n-input
          v-model:value="formModel.name"
          :maxlength="50"
        />
      </n-form-item>
      <n-form-item
        label="上级分类"
        path="parentSelect"
      >
        <n-select
          v-model:value="formModel.parentSelect"
          :options="parentSelectOptions"
        />
      </n-form-item>
    </n-form>
    <template #footer>
      <div class="flex justify-end gap-[8px]">
        <n-button
          :disabled="saving"
          @click="emit('cancel')"
        >
          取消
        </n-button>
        <n-button
          type="primary"
          :loading="saving"
          @click="handleOk"
        >
          {{ confirmText }}
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
