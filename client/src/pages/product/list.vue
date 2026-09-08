<script setup lang="ts">
import { NButton, NCard, NFlex, NInput, NSelect } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { ProductDto } from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { AgTable } from '@/components/ag-table';
import CategoryCascader from '@/components/select/category-cascader.vue';
import AppIcon from '@/components/app-icon/app-icon.vue';
import { usePermission } from '@/composables/use-permission';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { useQuickCreateParam } from '@/composables/use-quick-create';
import { toastSuccess } from '@/api/toast';
import { buildProductColumns } from './product-columns';
import ProductEditorDrawer from './product-editor-drawer.vue';
import type { ProductEditorState } from './product-editor-drawer.vue';
import ProductImportModal from './import-modal.vue';

/** 搜索输入无命中时的引导提示（5.4 空结果提示） */
const EMPTY_SEARCH_HINT = '未找到匹配商品，试试用空格分开关键词';

/** 商品管理（3.1）：列表 + 筛选 + 新建/编辑/复制抽屉 + Excel 批量导入 */
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('product.manage');
const canSeeCost = has('product.cost');

// ---------------- 列表状态 ----------------
const keywords = ref('');
const categoryId = ref<number | undefined>();
const status = ref<'enabled' | 'disabled' | null>(null);
const importOpen = ref(false);
const debouncedKeywords = useDebounced(keywords);
const { page, pageSize, setPage, pagination } = usePagination();

const listQuery = useQuery({
  queryKey: ['product', 'list', { page, pageSize, keywords: debouncedKeywords, categoryId, status }],
  queryFn: () =>
    productApi.productList({
      page: page.value,
      pageSize: pageSize.value,
      keywords: debouncedKeywords.value || undefined,
      categoryId: categoryId.value,
      status: status.value ?? undefined,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

// ---------------- 编辑抽屉 ----------------
const editor = ref<ProductEditorState | null>(null);

function openCreate() {
  productApi
    .productNextCode({})
    .then(({ code }) => (editor.value = { id: 0, code }))
    .catch(() => (editor.value = { id: 0, code: '' }));
}

// 菜单"新增商品"快捷入口（/product/create 重定向至此带 ?create=1）：进入即开新建抽屉
useQuickCreateParam(openCreate);

function openCopy(row: ProductDto) {
  productApi
    .productNextCode({})
    .then(({ code }) => (editor.value = { id: 0, code, copyFrom: row }))
    .catch(() => (editor.value = { id: 0, code: '', copyFrom: row }));
}

const { mutate: deleteMutate } = useMutation({
  mutationFn: (id: number) => productApi.productDelete({ id }),
  onSuccess: () => {
    toastSuccess('删除成功');
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

const columns = computed(() =>
  buildProductColumns(canManage, canSeeCost, {
    onEdit: (row) => (editor.value = { id: row.id, code: '' }),
    onCopy: openCopy,
    onDelete: (id) => deleteMutate(id),
  }),
);

function onStatusChange(v: string | null) {
  status.value = v as 'enabled' | 'disabled' | null;
  setPage(1);
}

function onCategoryChange(v: number[] | null) {
  categoryId.value = v?.length ? (v[v.length - 1] as number) : undefined;
  setPage(1);
}

function closeImport() {
  importOpen.value = false;
  void queryClient.invalidateQueries({ queryKey: ['product'] });
}
</script>

<template>
  <NFlex class="flex-1 min-h-0 overflow-hidden p-[12px]">
    <NCard
      class="h-full"
      content-class="h-full flex flex-col gap-[8px]"
    >
      <NFlex>
        <NInput
          v-model:value="keywords"
          placeholder="多关键词空格分隔，如：zt nxb 63"
          style="width: 280px"
          clearable
          @update:value="() => setPage(1)"
        />
        <CategoryCascader
          placeholder="分类"
          :value="categoryId != null ? [categoryId] : null"
          style="width: 180px"
          @update:value="onCategoryChange"
        />
        <NSelect
          :value="status"
          placeholder="状态"
          style="width: 110px"
          clearable
          :options="[
            { value: 'enabled', label: '启用' },
            { value: 'disabled', label: '停用' },
          ]"
          @update:value="onStatusChange"
        />
        <NButton @click="() => refetch()">
          <template #icon>
            <AppIcon
              name="refresh"
              :size="14"
            />
          </template>
        </NButton>
        <template v-if="canManage">
          <NButton @click="importOpen = true">
            批量导入
          </NButton>
          <NButton
            type="primary"
            @click="openCreate"
          >
            <template #icon>
              <AppIcon
                name="plus"
                :size="14"
              />
            </template>
            新增商品
          </NButton>
        </template>
      </NFlex>

      <AgTable
        row-key="id"
        persistence-key="product.list"
        :columns="columns"
        :row-data="listData?.list"
        :loading="isFetching"
        :empty-text="debouncedKeywords && !isFetching ? EMPTY_SEARCH_HINT : undefined"
        :pagination="pagination(listData?.total ?? 0)"
      />

      <ProductImportModal
        :open="importOpen"
        @close="closeImport"
      />

      <ProductEditorDrawer
        :editor="editor"
        @close="editor = null"
      />
    </NCard>
  </NFlex>
</template>
