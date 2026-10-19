<script setup lang="ts">
import { NFormItem, NInput, NSelect } from 'naive-ui';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { stocktakeApi } from '@/api/inventory';
import CategoryCascader from '@/components/domain/CategoryCascader.vue';
import ModalForm from '@/components/ui/ModalForm.vue';
import { toastSuccess } from '@/api/toast';
defineOptions({ name: 'StocktakeCreateModal' });

/** 新建盘点单弹窗（3.3/A2）：范围 = 全部启用商品 / 按分类。确认生成后 emit created(id)
 *  供宿主直达详情整页（2026-10-12 建单直达动线） */
defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: []; created: [id: number] }>();

const queryClient = useQueryClient();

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
  onSuccess: ({ id, stocktakeNo }) => {
    toastSuccess(`盘点单已生成（${stocktakeNo}）`);
    Object.assign(formModel, { scope: 'all', categoryId: null, remark: '' });
    emit('created', id);
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

async function handleOk(): Promise<void> {
  if (formModel.scope === 'category' && !formModel.categoryId?.length) {
    return; // 分类必选（NFormItem rule 拦截）
  }
  try {
    await createAsync({
      scope: formModel.scope,
      categoryId: formModel.categoryId?.[formModel.categoryId.length - 1],
      remark: formModel.remark,
    });
  } catch {
    // 业务错误已由拦截器统一提示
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
  <modal-form
    :show="open"
    title="新建盘点单"
    :width="480"
    :label-width="76"
    :model="formModel"
    :loading="submitting"
    @update:show="(v: boolean) => !v && emit('close')"
    @confirm="handleOk"
  >
    <n-form-item
      label="盘点范围"
      path="scope"
    >
      <n-select
        :value="formModel.scope"
        :options="scopeOptions"
        @update:value="onScopeChange"
      />
    </n-form-item>
    <n-form-item
      v-if="formModel.scope === 'category'"
      label="盘点分类"
      path="categoryId"
      :rule="{ required: true, type: 'array', message: '请选择分类', trigger: 'change' }"
    >
      <category-cascader
        v-model:value="formModel.categoryId"
        placeholder="选择分类"
        :enabled="open"
      />
    </n-form-item>
    <n-form-item
      label="备注"
      path="remark"
    >
      <n-input
        v-model:value="formModel.remark"
        :maxlength="500"
        placeholder="如：月末盘点"
      />
    </n-form-item>
    <template #hint>
      <span style="color: var(--bp-text-weak)">
        生成时快照当前账面数；期间发生出入库的，确认时按最新账面重算差异。
      </span>
    </template>
  </modal-form>
</template>
