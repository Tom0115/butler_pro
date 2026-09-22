<script setup lang="ts">
import { NAlert, NButton, NModal } from 'naive-ui';
import { useMutation } from '@tanstack/vue-query';
import { productApi } from '@/api/product';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { toastSuccess, toastWarning } from '@/api/toast';
import { downloadTemplate, parseWorkbook, toImportRows, type ParsedRow } from './import-xlsx';
defineOptions({ name: 'ImportModal' });

/**
 * 商品 Excel 批量导入视图（REQUIREMENTS 3.1，M2 附带）：
 * 前端 xlsx 解析 → JSON rows 提交（契约 /product/import）→ 逐行反馈成功/失败原因。
 * 模板下载同样前端生成（列表导出同栈，api.md 导出约定）；解析/模板逻辑见 import-xlsx.ts。
 */

interface ImportRowResult {
  row: number;
  name: string;
  code: string | null;
  success: boolean;
  message: string;
}

defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const rows = ref<ParsedRow[] | null>(null);
const fileName = ref('');
const result = ref<{ results: ImportRowResult[]; successCount: number; failCount: number } | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);

function reset() {
  rows.value = null;
  fileName.value = '';
  result.value = null;
}

function close() {
  reset();
  emit('close');
}

const { mutate: importMutate, isPending: importing } = useMutation({
  mutationFn: (parsed: ParsedRow[]) => productApi.productImport({ rows: toImportRows(parsed) }),
  onSuccess: (data) => {
    result.value = data;
    toastSuccess(`导入完成：成功 ${data.successCount} 行，失败 ${data.failCount} 行`);
  },
});

const previewColumns: DataTableColumn<ParsedRow>[] = [
  { field: '__row', headerName: '行', width: 50 },
  { field: 'code', headerName: '编码', width: 80, valueFormatter: (p) => p.value ?? '自动' },
  { field: 'name', headerName: '名称', width: 160, tooltipField: 'name' },
  { field: 'categoryPath', headerName: '分类', width: 110 },
  { field: 'brandName', headerName: '品牌', width: 90, valueFormatter: (p) => p.value ?? '—' },
  { field: 'spec', headerName: '规格', width: 100, valueFormatter: (p) => p.value ?? '—' },
  { field: 'unitName', headerName: '单位', width: 60 },
  { field: 'salePrice', headerName: '销售价', width: 80 },
  { field: 'initialQty', headerName: '期初库存', width: 80, valueFormatter: (p) => String(p.value ?? 0) },
];

const resultColumns: DataTableColumn<ImportRowResult>[] = [
  { field: 'row', headerName: '行', width: 50 },
  { field: 'name', headerName: '名称', width: 150, tooltipField: 'name' },
  { field: 'code', headerName: '编码', width: 80, valueFormatter: (p) => p.value ?? '—' },
  {
    colId: 'success',
    headerName: '结果',
    width: 70,
    cellRenderer: cellRendererFn<ImportRowResult, boolean>((p) =>
      h(
        'span',
        { style: { color: p.value ? '#52c41a' : '#ff4d4f' } },
        p.value ? '成功' : '失败',
      ),
    ),
  },
  {
    field: 'message',
    headerName: '说明',
    flex: 1,
    minWidth: 120,
    tooltipField: 'message',
    valueFormatter: (p) => p.value || '—',
  },
];

function pickFile() {
  fileInput.value?.click();
}

async function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ''; // 允许重复选择同一文件
  if (!file) return;
  result.value = null;
  try {
    const parsed = await parseWorkbook(file);
    rows.value = parsed;
    fileName.value = file.name;
    if (!parsed.length) toastWarning('未解析到数据行（第一行须为表头）');
  } catch {
    rows.value = null;
    toastWarning('文件解析失败，请使用导入模板填写');
  }
}
</script>

<template>
  <n-modal
    :show="open"
    preset="card"
    title="商品批量导入"
    :style="{ width: '860px' }"
    @update:show="(v: boolean) => !v && close()"
  >
    <input
      ref="fileInput"
      type="file"
      accept=".xlsx,.xls"
      style="display: none"
      @change="onFileChange"
    >

    <template v-if="!result">
      <div style="margin-bottom: 16px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center">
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
      </div>
      <n-alert
        v-if="rows"
        type="info"
        style="margin-bottom: 12px"
      >
        已解析「{{ fileName }}」：共 {{ rows.length }} 行数据。确认无误后点"开始导入"；单行失败不影响其他行。
      </n-alert>
      <data-table
        row-key="__row"
        size="small"
        :grid-options="{ domLayout: 'autoHeight' }"
        :columns="previewColumns"
        :row-data="rows ?? []"
        empty-text="请先下载模板并选择填好的 Excel 文件"
        :pagination="{ mode: 'local', pageSize: 10 }"
      />
    </template>
    <template v-else>
      <n-alert
        :type="result.failCount === 0 ? 'success' : 'warning'"
        style="margin-bottom: 12px"
      >
        导入完成：成功 {{ result.successCount }} 行，失败 {{ result.failCount }} 行{{
          result.failCount > 0 ? '。可修正失败原因后重新导入失败行' : ''
        }}
      </n-alert>
      <data-table
        row-key="row"
        size="small"
        :grid-options="{ domLayout: 'autoHeight' }"
        :columns="resultColumns"
        :row-data="result.results"
        :pagination="{ mode: 'local', pageSize: 10 }"
      />
    </template>

    <template #footer>
      <div
        v-if="result"
        style="text-align: right"
      >
        <n-button
          type="primary"
          @click="close"
        >
          完成
        </n-button>
      </div>
      <div
        v-else
        style="display: flex; justify-content: flex-end; gap: 8px"
      >
        <n-button @click="close">
          取消
        </n-button>
        <n-button
          type="primary"
          :disabled="!rows || rows.length === 0"
          :loading="importing"
          @click="() => rows && importMutate(rows)"
        >
          开始导入（{{ rows?.length ?? 0 }} 行）
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
