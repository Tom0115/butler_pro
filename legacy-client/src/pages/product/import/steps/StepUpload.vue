<script setup lang="ts">
import { ref } from 'vue';
import { NAlert, NButton, NSpin } from 'naive-ui';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { downloadTemplate } from '../import-parse';

defineOptions({ name: 'StepUpload' });

defineProps<{
  fileName: string;
  rowCount: number;
  error: string;
  busy: boolean;
}>();

const emit = defineEmits<{ pick: [file: File] }>();

const fileInput = ref<HTMLInputElement | null>(null);

function pickFile() {
  fileInput.value?.click();
}

function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) emit('pick', file);
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <n-alert type="info">
      <div class="leading-6">
        1）下载模板并填写；带 <b>*</b> 的列为必填。2）品牌 / 单位 / 分类须先在对应管理中建好，导入不会自动新建。
        3）单文件最多 2000 行，保存为 .xlsx 后上传，系统会先「预检」再提交。
      </div>
    </n-alert>

    <div class="flex flex-wrap items-center gap-2">
      <n-button @click="downloadTemplate">
        <template #icon>
          <ui-icon
            name="download"
            :size="14"
          />
        </template>
        下载模板
      </n-button>
      <n-button
        type="primary"
        :loading="busy"
        @click="pickFile"
      >
        <template #icon>
          <ui-icon
            name="upload"
            :size="14"
          />
        </template>
        选择 Excel 文件
      </n-button>
      <input
        ref="fileInput"
        type="file"
        accept=".xlsx,.xls"
        class="hidden"
        @change="onFileChange"
      >
    </div>

    <n-alert
      v-if="error"
      type="error"
    >
      {{ error }}
    </n-alert>

    <div
      v-if="busy"
      class="flex items-center gap-2 text-sm text-[var(--text-color-3)]"
    >
      <n-spin :size="16" />
      正在解析并预检…
    </div>
    <n-alert
      v-else-if="fileName && rowCount > 0"
      type="success"
    >
      已解析「{{ fileName }}」共 {{ rowCount }} 行，正在等待预检结果。
    </n-alert>
  </div>
</template>
