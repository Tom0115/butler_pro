<script setup lang="ts">
import { NButton, NForm, NModal, type FormInst } from 'naive-ui';

defineOptions({ name: 'ModalForm' });

/**
 * 表单弹窗外壳：NModal card + 可选 NForm + 取消/确认 footer 的唯一实现。
 * 开关状态归宿主（show 受控），确认前统一校验；校验失败保持弹窗，成功只 emit
 * confirm，不自动关闭——落库成功与否由宿主决定何时收窗。
 * 无 model 时不渲染 NForm（纯内容弹窗也可复用同一套 chrome）。
 */
const props = withDefaults(
  defineProps<{
    show: boolean;
    title?: string;
    /** 数字按 px，字符串原样（如 '60vw'） */
    width?: number | string;
    labelWidth?: number;
    /** 传入才渲染 NForm 并在确认前校验 */
    model?: object;
    loading?: boolean;
    confirmText?: string;
    cancelText?: string;
    confirmDisabled?: boolean;
    contentClass?: string;
  }>(),
  {
    title: '',
    width: 460,
    labelWidth: 76,
    model: undefined,
    loading: false,
    confirmText: '确认',
    cancelText: '取消',
    confirmDisabled: false,
    contentClass: '',
  },
);

const emit = defineEmits<{
  'update:show': [value: boolean];
  confirm: [];
  cancel: [];
}>();

const formRef = ref<FormInst | null>(null);

// 关闭离场动画期间 title 可能随 editing 清空（宿主把可空行置 null）；缓存最后一次
// 非空标题，避免 card header 高度塌陷。打开态下标题变化照常刷新缓存。
const cachedTitle = ref(props.title);
watch(
  () => props.title,
  (t) => {
    if (props.show && t) cachedTitle.value = t;
  },
  { immediate: true },
);
// show 为 false 时始终用缓存标题：宿主常在关闭瞬间把 editing 置 null，title 会回落成
// 别的文案（如"新增用户"）或空串；离场动画期间必须保持打开时的标题。
const displayTitle = computed(() => (props.show ? props.title : cachedTitle.value));

// 每次打开复位校验态：宿主不必再持 formRef 手写 restoreValidation
watch(
  () => props.show,
  (v) => {
    if (!v) return;
    if (props.title) cachedTitle.value = props.title;
    void nextTick(() => formRef.value?.restoreValidation());
  },
);

const widthStyle = computed(() => ({
  width: typeof props.width === 'number' ? `${props.width}px` : props.width,
}));

async function handleConfirm() {
  if (props.model) {
    try {
      await formRef.value?.validate();
    } catch {
      return; // 校验失败保持弹窗
    }
  }
  emit('confirm');
}

function handleShow(value: boolean) {
  emit('update:show', value);
  if (!value) emit('cancel');
}

function restoreValidation() {
  formRef.value?.restoreValidation();
}

async function validate() {
  await formRef.value?.validate();
}

defineExpose({ validate, restoreValidation });
</script>

<template>
  <n-modal
    :show="show"
    preset="card"
    :title="displayTitle"
    :style="widthStyle"
    @update:show="handleShow"
  >
    <n-form
      v-if="model"
      ref="formRef"
      :model="model"
      label-placement="left"
      :label-width="labelWidth"
      :show-require-mark="true"
      :class="contentClass"
    >
      <slot />
    </n-form>
    <div
      v-else
      :class="contentClass"
    >
      <slot />
    </div>
    <slot name="hint" />
    <template #footer>
      <slot name="footer">
        <div class="flex justify-end gap-2">
          <n-button
            :disabled="loading"
            @click="handleShow(false)"
          >
            {{ cancelText }}
          </n-button>
          <n-button
            type="primary"
            :loading="loading"
            :disabled="confirmDisabled"
            @click="handleConfirm"
          >
            {{ confirmText }}
          </n-button>
        </div>
      </slot>
    </template>
  </n-modal>
</template>
