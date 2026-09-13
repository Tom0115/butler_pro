<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput, NModal, NSelect, type FormInst } from 'naive-ui';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { stocktakeApi } from '@/api/inventory';
import CategoryCascader from '@/components/select/category-cascader.vue';
import { toastSuccess } from '@/api/toast';

/** 新建盘点单弹窗（3.4/A8）：范围 = 全部启用商品 / 按分类 */
defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const queryClient = useQueryClient();
const formRef = ref<FormInst | null>(null);

const formModel = reactive<{
  scope: 'all' | 'category';
  categoryId: number[] | null;
  remark: string;
}>({ scope: 'all', categoryId: null, remark: '' });

const { mutateAsync: createAsync, isPending: submitting } = useMutation({
  mutationFn: (values: { scope: 'all' | 'category'; categoryId?: number; remark?: string }) =>
    stocktakeApi.stocktakeCreate({
      scope: values.scope,
      categoryId: values.scope === 'category' ? values.categoryId : undefined,
      remark: values.remark?.trim() || null,
    }),
  onSuccess: ({ stocktakeNo }) => {
    toastSuccess(`盘点单已生成（${stocktakeNo}）`);
    emit('close');
    Object.assign(formModel, { scope: 'all', categoryId: null, remark: '' });
    formRef.value?.restoreValidation();
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

async function handleOk(): Promise<boolean> {
  if (formModel.scope === 'category' && !formModel.categoryId?.length) {
    return false; // 分类必选（NFormItem rule 拦截）
  }
  try {
    await createAsync({
      scope: formModel.scope,
      categoryId: formModel.categoryId?.[formModel.categoryId.length - 1],
      remark: formModel.remark,
    });
    return true;
  } catch {
    return false;
  }
}

function onScopeChange(v: string) {
  formModel.scope = v as 'all' | 'category';
  formModel.categoryId = null; // 切换范围清分类（对齐原版行为）
}

const scopeOptions = [
  { value: 'all', label: '全部启用商品' },
  { value: 'category', label: '按分类' },
];
</script>

<template>
  <NModal
    :show="open"
    preset="card"
    title="新建盘点单"
    style="width: 480px"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <NForm
      ref="formRef"
      :model="formModel"
      label-placement="left"
      :label-width="76"
      :show-require-mark="true"
    >
      <NFormItem
        label="盘点范围"
        path="scope"
      >
        <NSelect
          :value="formModel.scope"
          :options="scopeOptions"
          @update:value="onScopeChange"
        />
      </NFormItem>
      <NFormItem
        v-if="formModel.scope === 'category'"
        label="盘点分类"
        path="categoryId"
        :rule="{ required: true, type: 'array', message: '请选择分类', trigger: 'change' }"
      >
        <CategoryCascader
          v-model:value="formModel.categoryId"
          placeholder="选择分类"
          :enabled="open"
        />
      </NFormItem>
      <NFormItem
        label="备注"
        path="remark"
      >
        <NInput
          v-model:value="formModel.remark"
          :maxlength="500"
          placeholder="如：月末盘点"
        />
      </NFormItem>
    </NForm>
    <span style="color: rgba(0, 0, 0, 0.45)">
      生成时快照当前账面数；期间发生出入库的，确认时按最新账面重算差异。
    </span>
    <template #footer>
      <div class="flex justify-end gap-[8px]">
        <NButton
          :disabled="submitting"
          @click="emit('close')"
        >
          取消
        </NButton>
        <NButton
          type="primary"
          :loading="submitting"
          @click="handleOk"
        >
          确认
        </NButton>
      </div>
    </template>
  </NModal>
</template>
