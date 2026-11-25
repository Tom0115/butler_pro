<script setup lang="ts">
import { NFormItem, NInput } from 'naive-ui';
import { TEXT_LIMITS } from '@butler/api-contracts';
import ModalForm from '@/components/ui/ModalForm.vue';

defineOptions({ name: 'DictionaryCreateModal' });

const props = withDefaults(
  defineProps<{
    show: boolean;
    title: string;
    label: string;
    nameMax: number;
    withRemark?: boolean;
    saving: boolean;
    confirmText?: string;
  }>(),
  { withRemark: false, confirmText: '新增并选中' },
);

const emit = defineEmits<{
  submit: [values: { name: string; remark?: string }];
  cancel: [];
}>();

const formModel = reactive({ name: '', remark: '' });

watch(
  () => props.show,
  (v) => {
    if (!v) return;
    formModel.name = '';
    formModel.remark = '';
  },
);

function handleOk() {
  const name = formModel.name.trim();
  if (!name) return;
  const remark = formModel.remark.trim();
  emit('submit', props.withRemark && remark ? { name, remark } : { name });
}
</script>

<template>
  <modal-form
    :show="show"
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
      :label="label"
      path="name"
      :rule="{ required: true, whitespace: true, message: `请输入${label}`, trigger: ['input', 'blur'] }"
    >
      <n-input
        v-model:value="formModel.name"
        :maxlength="nameMax"
        clearable
      />
    </n-form-item>
    <n-form-item
      v-if="withRemark"
      label="备注"
      path="remark"
    >
      <n-input
        v-model:value="formModel.remark"
        type="textarea"
        :rows="2"
        :maxlength="TEXT_LIMITS.remark"
        placeholder="选填"
      />
    </n-form-item>
  </modal-form>
</template>
