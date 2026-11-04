<script setup lang="ts">
import { NAlert, NButton, NModal } from 'naive-ui';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { productApi } from '@/api/product';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { toastSuccess, toastWarning } from '@/api/toast';
import { newSubmitIntent, type SubmitIntent } from '@/api/idempotency';
import { downloadTemplate, parseWorkbook, toImportRows, type ParsedRow } from './import-xlsx';
defineOptions({ name: 'ImportModal' });

/**
 * 商品 Excel 批量导入视图（REQUIREMENTS 3.1，M2 附带）：
 * 前端 xlsx 解析 → JSON rows 提交（契约 /product/import）→ 逐行反馈成功/失败原因。
 * 模板下载同样前端生成（列表导出同栈，api.md 导出约定）；解析/模板逻辑见 import-xlsx.ts。
 */

// type 别名而非 interface（ProRow 索引签名兼容：接口无隐式索引签名传 ProTable data 会类型报错）
type ImportRowResult = {
  row: number;
  name: string;
  code: string | null;
  success: boolean;
  message: string;
};

defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const rows = ref<ParsedRow[] | null>(null);
const fileName = ref('');
const result = ref<{ results: ImportRowResult[]; successCount: number; failCount: number } | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const queryClient = useQueryClient();

// 本次导入的提交意图（2026-11-03）：一次「开始导入」一个键，重试沿用——响应丢失后重试回放首次的结果表，
// 不再把整批重跑一遍（重跑造不出重复档案，但每行都会变成「编码已存在」，用户会以为导入失败而反复重试）。
// 换文件/关闭/成功后作废：下一批是另一次提交，沿用旧键只会被判「键用过、内容变了」
let importIntent: SubmitIntent | null = null;

function resetImportIntent() {
  importIntent?.done();
  importIntent = null;
}

function reset() {
  rows.value = null;
  fileName.value = '';
  result.value = null;
  resetImportIntent();
}

function close() {
  reset();
  emit('close');
}

type ImportPayload = { parsed: ParsedRow[] };

const { mutate: importMutate, isPending: importing } = useMutation({
  mutationFn: (payload: ImportPayload) => {
    importIntent ??= newSubmitIntent('product-import');
    return productApi.productImport(
      { rows: toImportRows(payload.parsed) },
      { idempotencyKey: importIntent.key },
    );
  },
  // 一次提交对应一次结果：没有「确认后重导」的第二轮（2026-11-02 唯一性改成数据库硬约束，重名的行直接判失败并在结果表说明）
  onSuccess: (data) => {
    const mapped = data.results.map((r) => ({ ...r }));
    result.value = {
      results: mapped,
      successCount: mapped.filter((r) => r.success).length,
      failCount: mapped.filter((r) => !r.success).length,
    };
    const failed = mapped.filter((r) => !r.success).length;
    toastSuccess(`导入完成：成功 ${mapped.length - failed} 行，失败 ${failed} 行`);
    resetImportIntent();
    // 导入会新建品牌、并写期初库存 + INIT 流水：列表页的品牌下拉、库存/汇总页都读这些数据，
    // keep-alive 页签 + refetchOnWindowFocus:false 下不失效就会一直显示旧数据（坑 135）。
    void queryClient.invalidateQueries({ queryKey: ['product'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    void queryClient.invalidateQueries({ queryKey: ['master-data', 'brand'] });
    void queryClient.invalidateQueries({ queryKey: ['master-data', 'category'] });
  },
});

const previewColumns: ProColumn[] = [
  { key: '__row', title: '行', width: 50, align: 'center' },
  { key: 'code', title: '编码', width: 80, format: (row) => String(row.code ?? '自动') },
  { key: 'name', title: '名称', width: 160 },
  { key: 'categoryPath', title: '分类', width: 110 },
  { key: 'brandName', title: '品牌', width: 90, format: (row) => String(row.brandName ?? '') },
  { key: 'spec', title: '规格', width: 100, format: (row) => String(row.spec ?? '') },
  { key: 'unitName', title: '单位', width: 60, align: 'center' },
  { key: 'salePrice', title: '销售价', width: 80, align: 'right' },
  { key: 'initialQty', title: '期初库存', width: 80, align: 'right', format: (row) => String(row.initialQty ?? 0) },
];

const resultColumns: ProColumn[] = [
  { key: 'row', title: '行', width: 50, align: 'center' },
  { key: 'name', title: '名称', width: 150 },
  { key: 'code', title: '编码', width: 80, format: (row) => String(row.code ?? '') },
  { key: 'success', title: '结果', width: 70, align: 'center', slot: 'success' },
  { key: 'message', title: '说明', minWidth: 120, format: (row) => String(row.message ?? '') },
];

function pickFile() {
  fileInput.value?.click();
}

async function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ''; // 允许重复选择同一文件
  if (!file) return;
  // 换了文件就是另一次提交：沿用旧键会被判成「键用过、内容变了」（本弹窗没有换键重试的入口，用户会卡住）
  resetImportIntent();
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
        :type="result.failCount === 0 ? 'success' : 'warning'"
        class="mb-3"
      >
        导入完成：成功 {{ result.successCount }} 行，失败 {{ result.failCount }} 行{{
          result.failCount > 0 ? '。可修正失败原因后重新导入失败行' : ''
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
        class="flex justify-end gap-2"
      >
        <n-button @click="close">
          取消
        </n-button>
        <n-button
          type="primary"
          :disabled="!rows || rows.length === 0"
          :loading="importing"
          @click="() => rows && importMutate({ parsed: rows })"
        >
          开始导入（{{ rows?.length ?? 0 }} 行）
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
