<template>
  <n-modal
    :show="show"
    preset="card"
    :title="title"
    :style="{ width: 'min(520px, calc(100vw - 32px))' }"
    :mask-closable="false"
    :close-on-esc="false"
    :closable="!submitting && !loadingDetail"
    @update:show="handleShowUpdate"
  >
    <n-alert
      v-if="loadError"
      type="error"
      :bordered="false"
    >
      <div class="flex items-center justify-between gap-3">
        <span>{{ loadError }}</span>
        <n-button
          size="small"
          :disabled="loadingDetail"
          @click="retryLoad"
        >
          重试
        </n-button>
      </div>
    </n-alert>
    <n-text
      v-else-if="loadingDetail"
      depth="3"
      class="text-13"
    >
      正在加载品牌信息…
    </n-text>
    <n-form
      v-else
      ref="formRef"
      :model="form"
      :rules="rules"
      label-placement="top"
      :disabled="submitting"
    >
      <n-form-item
        label="品牌名称"
        path="name"
        :validation-status="fieldErrors.name ? 'error' : undefined"
        :feedback="fieldErrors.name"
      >
        <n-input
          ref="nameInputRef"
          v-model:value="form.name"
          :maxlength="BRAND_NAME_MAX"
          show-count
          placeholder="请输入品牌名称"
          @keydown.enter.prevent="onSubmit"
        />
      </n-form-item>
      <n-form-item
        label="备注"
        path="remark"
        :validation-status="fieldErrors.remark ? 'error' : undefined"
        :feedback="fieldErrors.remark"
      >
        <n-input
          v-model:value="form.remark"
          type="textarea"
          :maxlength="TEXT_LIMITS.remark"
          show-count
          placeholder="选填"
        />
      </n-form-item>
      <n-alert
        v-if="conflictError"
        type="warning"
        :bordered="false"
      >
        <div class="flex items-center justify-between gap-3">
          <span>{{ conflictError }}</span>
          <n-button
            size="small"
            type="primary"
            :disabled="submitting"
            @click="reloadAfterConflict"
          >
            重新加载最新数据
          </n-button>
        </div>
      </n-alert>
      <n-alert
        v-else-if="formError"
        type="error"
        :bordered="false"
      >
        {{ formError }}
      </n-alert>
    </n-form>
    <div class="mt-6 flex justify-end gap-2">
      <n-button
        :disabled="submitting"
        @click="requestClose"
      >
        取消
      </n-button>
      <n-button
        type="primary"
        :loading="submitting"
        :disabled="submitting || loadingDetail || Boolean(loadError)"
        @click="onSubmit"
      >
        保存
      </n-button>
    </div>
  </n-modal>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue';
import {
  NAlert,
  NButton,
  NForm,
  NFormItem,
  NInput,
  NModal,
  NText,
  type FormInst,
  type FormRules,
  type InputInst,
} from 'naive-ui';
import {
  BRAND_NAME_MAX,
  ERR,
  TEXT_LIMITS,
  type BrandDto,
  type BrandSaveDto,
} from '@butler/api-contracts';
import { brandApi } from '@/api/brand';
import { isApiError, isCanceledError } from '@/api/error';
import { dialog, message } from '@/api/toast';
import { buildBrandPatch, type BrandBaseline } from '@/utils/brand-patch';

const props = defineProps<{
  show: boolean;
  mode: 'create' | 'edit';
  brandId?: string | null;
}>();

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void;
  (e: 'saved', payload: { mode: 'create' | 'edit'; brand: BrandDto }): void;
}>();

const formRef = ref<FormInst | null>(null);
const nameInputRef = ref<InputInst | null>(null);
const form = reactive({ name: '', remark: '' });
const baseline = ref<BrandBaseline | null>(null);
const baselineVersion = ref(0);
const loadingDetail = ref(false);
const submitting = ref(false);
const loadError = ref('');
const conflictError = ref('');
const formError = ref('');
const fieldErrors = reactive<{ name?: string; remark?: string }>({});
let detailController: AbortController | null = null;

const title = computed(() => (props.mode === 'create' ? '新建品牌' : '编辑品牌'));

const rules: FormRules = {
  name: [
    {
      required: true,
      trigger: ['blur', 'input'],
      validator: (_rule, value) => typeof value === 'string' && value.trim().length > 0,
      message: '请输入品牌名称',
    },
  ],
};

const dirty = computed(() => {
  if (props.mode === 'create') return form.name !== '' || form.remark !== '';
  if (!baseline.value) return false;
  return buildBrandPatch(baseline.value, {
    name: form.name,
    remark: form.remark,
    status: baseline.value.status,
  }).changed;
});

function clearErrors(): void {
  formError.value = '';
  fieldErrors.name = undefined;
  fieldErrors.remark = undefined;
}

function resetFormState(): void {
  form.name = '';
  form.remark = '';
  baseline.value = null;
  baselineVersion.value = 0;
  loadError.value = '';
  conflictError.value = '';
  clearErrors();
}

function abortDetail(): void {
  detailController?.abort();
  detailController = null;
  loadingDetail.value = false;
}

function applyApiError(error: unknown): void {
  if (!isApiError(error)) {
    formError.value = '保存失败，请重试';
    return;
  }
  if (error.code === ERR.DICTIONARY.BRAND_VERSION_CONFLICT) {
    conflictError.value = '数据已被他人修改，请重新加载最新数据后再保存';
    return;
  }
  const unmatched: string[] = [];
  for (const item of error.fieldErrors) {
    if (item.field === 'name') fieldErrors.name = item.message;
    else if (item.field === 'remark') fieldErrors.remark = item.message;
    else unmatched.push(item.message);
  }
  if (unmatched.length) formError.value = unmatched.join('；');
  else if (!fieldErrors.name && !fieldErrors.remark) formError.value = error.message;
}

async function loadDetail(): Promise<void> {
  if (props.mode !== 'edit' || !props.brandId) return;
  abortDetail();
  const controller = new AbortController();
  detailController = controller;
  loadingDetail.value = true;
  loadError.value = '';
  conflictError.value = '';
  clearErrors();
  try {
    const dto = await brandApi.detail(
      { id: props.brandId },
      { signal: controller.signal, presentFailure: () => true },
    );
    if (controller.signal.aborted) return;
    baseline.value = { name: dto.name, remark: dto.remark, status: dto.status };
    baselineVersion.value = dto.version;
    form.name = dto.name;
    form.remark = dto.remark ?? '';
    void nextTick(() => nameInputRef.value?.focus());
  } catch (error) {
    if (controller.signal.aborted) return;
    if (isApiError(error) && isCanceledError(error)) return;
    loadError.value = isApiError(error) ? error.message : '加载品牌信息失败，请重试';
  } finally {
    if (detailController === controller) {
      detailController = null;
      loadingDetail.value = false;
    }
  }
}

function retryLoad(): void {
  void loadDetail();
}

function reloadAfterConflict(): void {
  if (submitting.value) return;
  if (dirty.value) {
    dialog.warning({
      title: '重新加载最新数据',
      content: '重新加载会丢弃当前未保存的修改，确定继续吗？',
      positiveText: '重新加载',
      negativeText: '取消',
      onPositiveClick: () => {
        void loadDetail();
      },
    });
    return;
  }
  void loadDetail();
}

function requestClose(): void {
  if (submitting.value) return;
  if (dirty.value) {
    dialog.warning({
      title: '放弃修改',
      content: '当前有未保存的修改，确定关闭吗？',
      positiveText: '放弃修改',
      negativeText: '继续编辑',
      onPositiveClick: () => {
        emit('update:show', false);
      },
    });
    return;
  }
  emit('update:show', false);
}

function handleShowUpdate(value: boolean): void {
  if (value) return;
  requestClose();
}

async function onSubmit(): Promise<void> {
  if (submitting.value || loadingDetail.value || loadError.value || !formRef.value) return;
  submitting.value = true;
  clearErrors();
  try {
    try {
      await formRef.value.validate();
    } catch {
      return;
    }
    if (props.mode === 'create') {
      const name = form.name.trim();
      const remark = form.remark.trim();
      const dto: BrandSaveDto = { name };
      if (remark) dto.remark = remark;
      const brand = await brandApi.create(dto, { presentFailure: () => true });
      emit('saved', { mode: 'create', brand });
      emit('update:show', false);
      return;
    }
    if (!baseline.value || !props.brandId) return;
    const { patch, changed } = buildBrandPatch(baseline.value, {
      name: form.name,
      remark: form.remark,
      status: baseline.value.status,
    });
    if (!changed) {
      message.info('没有需要保存的修改');
      return;
    }
    const brand = await brandApi.update(
      { id: props.brandId, version: baselineVersion.value, ...patch },
      { presentFailure: () => true },
    );
    emit('saved', { mode: 'edit', brand });
    emit('update:show', false);
  } catch (error) {
    if (isApiError(error) && isCanceledError(error)) return;
    applyApiError(error);
  } finally {
    submitting.value = false;
  }
}

watch(
  () => form.name,
  () => {
    formError.value = '';
    fieldErrors.name = undefined;
  },
);

watch(
  () => form.remark,
  () => {
    formError.value = '';
    fieldErrors.remark = undefined;
  },
);

watch(
  [() => props.show, () => props.mode, () => props.brandId],
  ([show]) => {
    abortDetail();
    resetFormState();
    if (!show) return;
    if (props.mode === 'edit') {
      void loadDetail();
      return;
    }
    void nextTick(() => nameInputRef.value?.focus());
  },
  { immediate: true },
);
</script>
