<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NModal } from 'naive-ui';
import { useImportFlow } from './composables/use-import-flow';
import StepUpload from './steps/StepUpload.vue';
import StepPreview from './steps/StepPreview.vue';
import StepCommit from './steps/StepCommit.vue';
import StepResult from './steps/StepResult.vue';

defineOptions({ name: 'ImportWizard' });

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const flow = useImportFlow();

const importableCount = computed(() => {
  const s = flow.validateResult.value?.summary;
  return s ? s.valid + s.warning : 0;
});

function close() {
  flow.reset();
  emit('close');
}

function onShowChange(v: boolean) {
  if (!v) close();
}

function backToUpload() {
  flow.reset();
}
</script>

<template>
  <n-modal
    :show="props.open"
    preset="card"
    title="商品批量导入"
    :style="{ width: '1120px' }"
    :mask-closable="false"
    @update:show="onShowChange"
  >
    <step-upload
      v-if="flow.step.value === 'upload'"
      :file-name="flow.fileName.value"
      :row-count="flow.parsedRows.value.length"
      :error="flow.parseError.value"
      :busy="flow.validating.value"
      @pick="flow.selectFile"
    />

    <step-preview
      v-else-if="flow.step.value === 'preview' && flow.validateResult.value"
      :result="flow.validateResult.value"
      :policy="flow.duplicatePolicy.value"
      :busy="flow.validating.value"
      @update:policy="flow.setPolicy"
      @back="backToUpload"
    />

    <step-commit
      v-else-if="flow.step.value === 'committing'"
      :processed="flow.processed.value"
      :total="flow.total.value"
      :progress="flow.progress.value"
      :cancelling="flow.cancelRequested.value"
      @cancel="flow.cancelCommit"
    />

    <step-result
      v-else-if="flow.step.value === 'done' && flow.commitResult.value"
      :result="flow.commitResult.value"
      :file-name="flow.fileName.value"
      @restart="flow.reset"
      @close="close"
    />

    <template #footer>
      <div
        v-if="flow.step.value === 'upload'"
        class="flex justify-end gap-2"
      >
        <n-button @click="close">
          取消
        </n-button>
      </div>
      <div
        v-else-if="flow.step.value === 'preview'"
        class="flex items-center justify-end gap-2"
      >
        <n-button
          :disabled="flow.validating.value"
          @click="backToUpload"
        >
          重新选择
        </n-button>
        <n-button
          type="primary"
          :disabled="importableCount === 0 || flow.validating.value"
          @click="flow.commit"
        >
          提交导入（{{ importableCount }} 行）
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
