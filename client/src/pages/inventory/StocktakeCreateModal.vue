<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput, NModal, NSelect, type FormInst } from 'naive-ui';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { stocktakeApi } from '@/api/inventory';
import CategoryCascader from '@/components/domain/CategoryCascader.vue';
import { toastSuccess } from '@/api/toast';
defineOptions({ name: 'StocktakeCreateModal' });

/** 新建盘点单弹窗（3.3/A2）：范围 = 全部启用商品 / 按分类。确认生成后 emit created(id)
 *  供宿主直达详情整页（2026-10-12 建单直达动线） */
defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: []; created: [id: number] }>();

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
  onSuccess: ({ id, stocktakeNo }) => {
    toastSuccess(`盘点单已生成（${stocktakeNo}）`);
    Object.assign(formModel, { scope: 'all', categoryId: null, remark: '' });
    formRef.value?.restoreValidation();
    emit('created', id);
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
  <n-modal
    :show="open"
    preset="card"
    title="新建盘点单"
    style="width: 480px"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-form
      ref="formRef"
      :model="formModel"
      label-placement="left"
      :label-width="76"
      :show-require-mark="true"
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
    </n-form>
    <span style="color: var(--bp-text-weak)">
      生成时快照当前账面数；期间发生出入库的，确认时按最新账面重算差异。
    </span>
    <template #footer>
      <div class="flex justify-end gap-2">
        <n-button
          :disabled="submitting"
          @click="emit('close')"
        >
          取消
        </n-button>
        <n-button
          type="primary"
          :loading="submitting"
          @click="handleOk"
        >
          确认
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
