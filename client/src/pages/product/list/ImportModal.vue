<script setup lang="ts">
import { NAlert, NButton, NModal, NProgress } from 'naive-ui';
import { useQueryClient } from '@tanstack/vue-query';
import { productApi } from '@/api/product';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { toastSuccess, toastWarning } from '@/api/toast';
import { newSubmitIntent } from '@/api/idempotency';
import { downloadTemplate, parseWorkbook, toImportRows, type ParsedRow } from './import-xlsx';
defineOptions({ name: 'ImportModal' });

type ImportRowResult = {
  row: number;
  name: string;
  code: string | null;
  success: boolean;
  message: string;
  aliases?: string;
  purchasePrice?: string;
  minStock?: string;
  maxStock?: string;
};

defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const rows = ref<ParsedRow[] | null>(null);
const fileName = ref('');
const result = ref<{
  results: ImportRowResult[];
  successCount: number;
  failCount: number;
  cancelled: boolean;
} | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const queryClient = useQueryClient();

const importing = ref(false);
const progress = ref(0);
const processed = ref(0);
const cancelRequested = ref(false);
const IMPORT_BATCH = 200;

function reset() {
  rows.value = null;
  fileName.value = '';
  result.value = null;
  importing.value = false;
  progress.value = 0;
  processed.value = 0;
  cancelRequested.value = false;
}

function close() {
  reset();
  emit('close');
}

const previewColumns: ProColumn[] = [
  { key: '__row', title: '行', width: 50, align: 'center' },
  { key: 'code', title: '编码', width: 80, format: (row) => String(row.code ?? '自动') },
  { key: 'name', title: '名称', width: 150 },
  { key: 'aliases', title: '别名', width: 110, format: (row) => String(row.aliases ?? '') },
  { key: 'categoryPath', title: '分类', width: 100, format: (row) => String(row.categoryPath ?? '') },
  { key: 'brandName', title: '品牌', width: 90, format: (row) => String(row.brandName ?? '') },
  { key: 'spec', title: '规格', width: 90, format: (row) => String(row.spec ?? '') },
  { key: 'unitName', title: '单位', width: 60, align: 'center' },
  { key: 'purchasePrice', title: '进货价', width: 80, align: 'right', format: (row) => String(row.purchasePrice ?? '') },
  { key: 'salePrice', title: '销售价', width: 80, align: 'right' },
  { key: 'initialQty', title: '期初库存', width: 80, align: 'right', format: (row) => String(row.initialQty ?? 0) },
  { key: 'minStock', title: '库存下限', width: 80, align: 'right', format: (row) => String(row.minStock ?? '') },
  { key: 'maxStock', title: '库存上限', width: 80, align: 'right', format: (row) => String(row.maxStock ?? '') },
];

const resultColumns: ProColumn[] = [
  { key: 'row', title: '行', width: 50, align: 'center' },
  { key: 'name', title: '名称', width: 140 },
  { key: 'code', title: '编码', width: 80, format: (row) => String(row.code ?? '') },
  { key: 'aliases', title: '别名', width: 100, format: (row) => String(row.aliases ?? '') },
  { key: 'purchasePrice', title: '进货价', width: 80, align: 'right', format: (row) => String(row.purchasePrice ?? '') },
  { key: 'minStock', title: '下限', width: 70, align: 'right', format: (row) => String(row.minStock ?? '') },
  { key: 'maxStock', title: '上限', width: 70, align: 'right', format: (row) => String(row.maxStock ?? '') },
  { key: 'success', title: '结果', width: 64, align: 'center', slot: 'success' },
  { key: 'message', title: '说明', minWidth: 120, format: (row) => String(row.message ?? '') },
];

function pickFile() {
  fileInput.value?.click();
}

async function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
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

function enrich(r: ImportRowResult, parsed: ParsedRow[]): ImportRowResult {
  const p = parsed.find((x) => x.__row === r.row);
  return {
    ...r,
    aliases: p?.aliases != null ? String(p.aliases) : '',
    purchasePrice: p?.purchasePrice != null ? String(p.purchasePrice) : '',
    minStock: p?.minStock != null ? String(p.minStock) : '',
    maxStock: p?.maxStock != null ? String(p.maxStock) : '',
  };
}

function cancelImport() {
  cancelRequested.value = true;
}

async function runImport() {
  if (!rows.value?.length || importing.value) return;
  const parsed = rows.value;
  importing.value = true;
  progress.value = 0;
  processed.value = 0;
  cancelRequested.value = false;
  result.value = null;

  const batches: ParsedRow[][] = [];
  for (let i = 0; i < parsed.length; i += IMPORT_BATCH) {
    batches.push(parsed.slice(i, i + IMPORT_BATCH));
  }

  const out: ImportRowResult[] = [];
  for (let i = 0; i < batches.length; i++) {
    if (cancelRequested.value) break;
    const batch = batches[i];
    const intent = newSubmitIntent('product-import');
    try {
      const data = await productApi.productImport(
        { rows: toImportRows(batch) },
        { idempotencyKey: intent.key },
      );
      for (const r of data.results) out.push(enrich(r as ImportRowResult, parsed));
    } catch (err) {
      const message =
        err instanceof Error && err.message ? err.message : '导入失败';
      for (const r of batch) {
        out.push({ row: r.__row, name: String(r.name ?? ''), code: null, success: false, message });
      }
    } finally {
      intent.done();
    }
    processed.value = Math.min(parsed.length, (i + 1) * IMPORT_BATCH);
    progress.value = Math.round(((i + 1) / batches.length) * 100);
  }

  const sorted = out.sort((a, b) => a.row - b.row);
  const successCount = sorted.filter((r) => r.success).length;
  const failCount = sorted.length - successCount;
  const cancelled = cancelRequested.value && processed.value < parsed.length;
  result.value = { results: sorted, successCount, failCount, cancelled };
  importing.value = false;

  if (cancelled) {
    toastWarning(`已取消导入：已处理 ${sorted.length} / ${parsed.length} 行`);
  } else {
    toastSuccess(`导入完成：成功 ${successCount} 行，失败 ${failCount} 行`);
  }

  void queryClient.invalidateQueries({ queryKey: ['product'] });
  void queryClient.invalidateQueries({ queryKey: ['inventory'] });
  void queryClient.invalidateQueries({ queryKey: ['master-data', 'brand'] });
  void queryClient.invalidateQueries({ queryKey: ['master-data', 'category'] });
}
</script>

<template>
  <n-modal
    :show="open"
    preset="card"
    title="商品批量导入"
    :style="{ width: '1040px' }"
    @update:show="(v: boolean) => !v && close()"
  >
    <input
      ref="fileInput"
      type="file"
      accept=".xlsx,.xls"
      class="hidden"
      @change="onFileChange"
    >

    <template v-if="!result">
      <div class="mb-4 flex flex-wrap items-center gap-2">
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
        class="mb-3"
      >
        已解析「{{ fileName }}」：共 {{ rows.length }} 行数据。确认无误后点"开始导入"；单行失败不影响其他行。
      </n-alert>
      <div class="h-[320px]">
        <pro-table
          row-key="__row"
          caption="导入预览"
          :columns="previewColumns"
          :data="rows ?? []"
          empty="请先下载模板并选择填好的 Excel 文件"
          :pagination="{ mode: 'local', pageSize: 10 }"
        />
      </div>
    </template>
    <template v-else>
      <n-alert
        :type="result.cancelled ? 'warning' : result.failCount === 0 ? 'success' : 'warning'"
        class="mb-3"
      >
        {{ result.cancelled ? '已取消导入（仅处理了部分行）' : '导入完成' }}：成功 {{ result.successCount }} 行，失败 {{ result.failCount }} 行{{
          !result.cancelled && result.failCount > 0 ? '。可修正失败原因后重新导入失败行' : ''
        }}
      </n-alert>
      <div class="h-[320px]">
        <pro-table
          row-key="row"
          caption="导入结果"
          :columns="resultColumns"
          :data="result.results"
          :pagination="{ mode: 'local', pageSize: 10 }"
        >
          <template #success="{ row }">
            <span :class="row.success ? 'text-success' : 'text-error'">
              {{ row.success ? '成功' : '失败' }}
            </span>
          </template>
        </pro-table>
      </div>
    </template>

    <template #footer>
      <div
        v-if="result"
        class="flex items-center justify-end gap-2"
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
        class="flex items-center justify-end gap-2"
      >
        <n-progress
          v-if="importing"
          type="line"
          :percentage="progress"
          style="width: 200px"
        />
        <n-button
          :disabled="importing"
          @click="close"
        >
          取消
        </n-button>
        <n-button
          v-if="importing"
          type="warning"
          @click="cancelImport"
        >
          取消导入
        </n-button>
        <n-button
          v-else
          type="primary"
          :disabled="!rows || rows.length === 0"
          @click="runImport"
        >
          开始导入（{{ rows?.length ?? 0 }} 行）
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
