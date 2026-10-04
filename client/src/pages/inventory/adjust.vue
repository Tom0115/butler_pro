<script setup lang="ts">
defineOptions({ name: 'InventoryAdjust' });
import ListShell from '@/components/shells/ListShell.vue';
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NModal,
  NSelect,
  type FormInst,
  type FormItemRule,
} from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type {
  InventoryAdjustReason,
  InventoryRecordDto,
  ProductDto,
} from '@butler/api-contracts';
import { INVENTORY_ADJUST_REASON_OPTIONS, INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { inventoryAdjustApi, inventoryApi } from '@/api/inventory';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import ProductSelect from '@/components/domain/ProductSelect.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess } from '@/api/toast';

/**
 * 库存调整（3.4）：管理员手工 ± 数量 + 原因 + 备注，adjust 流水留痕。
 * 正数 = 补货入库（采购域退役后的手动进货路径）、负数 = 报损。
 * 列表 = 出入库流水按 adjust 类型过滤（复用 records 端点）。
 */

// ---- 新建调整弹窗（页面私有组件） ----
const AdjustCreateModal = defineComponent({
  name: 'AdjustCreateModal',
  props: { open: { type: Boolean, required: true } },
  emits: { close: [] },
  setup(props, { emit }) {
    const queryClient = useQueryClient();
    const formRef = ref<FormInst | null>(null);
    const picked = ref<ProductDto | undefined>();
    const formModel = reactive<{
      productId: number | null;
      changeQty: string;
      reason: InventoryAdjustReason | null;
      remark: string;
    }>({ productId: null, changeQty: '', reason: null, remark: '' });

    const { mutateAsync: adjustAsync, isPending: submitting } = useMutation({
      mutationFn: (values: {
        productId: number;
        changeQty: string;
        reason: InventoryAdjustReason;
        remark?: string;
      }) =>
        inventoryAdjustApi.adjustCreate({
          productId: values.productId,
          changeQty: values.changeQty,
          reason: values.reason,
          remark: values.remark?.trim() || null,
        }),
      onSuccess: ({ afterQty }) => {
        toastSuccess(`调整成功，调整后库存 ${afterQty}`);
        emit('close');
        Object.assign(formModel, { productId: null, changeQty: '', reason: null, remark: '' });
        picked.value = undefined;
        formRef.value?.restoreValidation();
        void queryClient.invalidateQueries({ queryKey: ['inventory'] });
        void queryClient.invalidateQueries({ queryKey: ['product'] });
      },
    });

    const productRule: FormItemRule = { required: true, type: 'number', message: '请选择商品', trigger: 'change' };
    const reasonRule: FormItemRule = { required: true, message: '请选择原因', trigger: 'change' };
    const qtyRules: FormItemRule[] = [
      { required: true, message: '请输入调整数量', trigger: 'blur' },
      {
        validator: (_rule, v?: string | null) => {
          if (!v) return true;
          return !/^-?0+(\.0+)?$/.test(v);
        },
        message: '调整数量不能为 0',
        trigger: 'blur',
      },
    ];

    async function handleOk(): Promise<boolean> {
      try {
        await formRef.value?.validate();
      } catch {
        return false;
      }
      try {
        await adjustAsync({
          productId: formModel.productId!,
          changeQty: formModel.changeQty,
          reason: formModel.reason!,
          remark: formModel.remark,
        });
        return true;
      } catch {
        return false;
      }
    }

    return () =>
      h(
        NModal,
        {
          show: props.open,
          preset: 'card',
          title: '库存调整（正 = 入库 / 负 = 报损）',
          style: { width: '560px' },
          onClose: () => emit('close'),
          'onUpdate:show': (v: boolean) => !v && emit('close'),
        },
        {
          default: () =>
            h(
              NForm,
              {
                ref: formRef,
                model: formModel,
                labelPlacement: 'left',
                labelWidth: 'auto',
                showRequireMark: true,
              },
              {
                default: () => [
                  h(NFormItem, { label: '商品', path: 'productId', rule: productRule }, () =>
                    h(ProductSelect, {
                      value: formModel.productId,
                      'onUpdate:value': (v: number | undefined) => (formModel.productId = v ?? null),
                      enabled: props.open,
                      onPick: (p?: ProductDto) => (picked.value = p),
                      placeholder: '输入编码/名称/拼音搜索商品',
                      style: { width: '100%' },
                    }),
                  ),
                  picked.value?.qty != null
                    ? h(
                        'span',
                        {
                          style: {
                            color: 'rgba(0, 0, 0, 0.45)',
                            display: 'block',
                            marginTop: -16,
                            marginBottom: 12,
                          },
                        },
                        `当前库存：${picked.value.qty}`,
                      )
                    : null,
                  h(
                    'div',
                    { style: { display: 'flex', gap: '16px', alignItems: 'flex-start' } },
                    [
                      h(
                        NFormItem,
                        { label: '调整数量（正 = 入库 / 负 = 报损）', path: 'changeQty', rule: qtyRules },
                        () =>
                          h(MoneyInput, {
                            modelValue: formModel.changeQty,
                            'onUpdate:modelValue': (v: string) => (formModel.changeQty = v),
                            precision: 2,
                            placeholder: '如 -2 或 5',
                            style: { width: '160px' },
                          }),
                      ),
                      h(NFormItem, { label: '原因', path: 'reason', rule: reasonRule }, () =>
                        h(NSelect, {
                          value: formModel.reason,
                          'onUpdate:value': (v: InventoryAdjustReason) => (formModel.reason = v),
                          options: INVENTORY_ADJUST_REASON_OPTIONS,
                          placeholder: '选择原因',
                          style: { width: '120px' },
                        }),
                      ),
                    ],
                  ),
                  h(NFormItem, { label: '备注', path: 'remark' }, () =>
                    h(NInput, {
                      value: formModel.remark,
                      'onUpdate:value': (v: string) => (formModel.remark = v),
                      maxlength: 200,
                      placeholder: '补充说明（选填）',
                    }),
                  ),
                  h(
                    'span',
                    { style: { fontSize: '12px', color: 'rgba(0, 0, 0, 0.45)' } },
                    '报损数量超过现有库存会被拦截（禁止负库存）；调整立即生效并记入出入库流水；无采购模块时到货补入也走此入口（正数）。',
                  ),
                ],
              },
            ),
          footer: () =>
            h('div', { style: 'display:flex;justify-content:flex-end;gap:8px' }, [
              h(
                NButton,
                { disabled: submitting.value, onClick: () => emit('close') },
                () => '取消',
              ),
              h(
                NButton,
                { type: 'primary', loading: submitting.value, onClick: handleOk },
                () => '确认调整',
              ),
            ]),
        },
      );
  },
});

// ---- 列表页 ----
const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();
const modalOpen = ref(false);
const perm = usePermission();
const canAdjust = perm.has('inventory.adjust');

const { data: listData, isFetching } = useQuery({
  queryKey: ['inventory', 'adjust-list', { page, pageSize, keyword: debouncedKeyword }],
  queryFn: () =>
    inventoryApi.recordList({
      page: page.value,
      pageSize: pageSize.value,
      bizType: INVENTORY_BIZ_TYPES.ADJUST,
      keyword: debouncedKeyword.value || undefined,
    }),
  placeholderData: (prev) => prev,
});

const columns = computed<DataTableColumn<InventoryRecordDto>[]>(() => [
  { field: 'createdAt', headerName: '时间', width: 160 },
  { field: 'productCode', headerName: '商品编码', width: 90 },
  { field: 'productName', headerName: '商品名称', flex: 1, minWidth: 140, tooltipField: 'productName' },
  {
    field: 'changeQty',
    headerName: '调整数量',
    width: 100,
    cellRenderer: cellRendererFn<InventoryRecordDto, string>((p) => {
      const v = p.value;
      const text = v == null ? '—' : v.startsWith('-') ? v : `+${v}`;
      return h(
        'span',
        { style: { fontWeight: 600, color: v == null || v.startsWith('-') ? '#ff4d4f' : '#52c41a' } },
        text,
      );
    }),
  },
  { field: 'afterQty', headerName: '调整后结存', width: 100 },
  {
    field: 'remark',
    headerName: '原因 / 说明',
    width: 220,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'operatorName', headerName: '操作人', width: 90, valueFormatter: (p) => p.value ?? '—' },
]);
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      库存调整
    </h4>
    <div style="margin-bottom: 12px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center">
      <search-input
        v-model:value="keyword"
        :search-button="false"
        placeholder="商品名称 / 编码"
        style="width: 200px"
        @update:value="() => setPage(1)"
      />
      <n-button
        v-if="canAdjust"
        type="primary"
        @click="modalOpen = true"
      >
        新增调整
      </n-button>
    </div>
    <data-table
      row-key="id"
      persistence-key="inventory.adjust"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />
    <adjust-create-modal
      :open="modalOpen"
      @close="modalOpen = false"
    />
  </list-shell>
</template>
