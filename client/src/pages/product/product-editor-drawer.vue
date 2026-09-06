<script lang="ts">
/** 编辑态上下文：id = 0 表示新建（含复制带出的初值） */
export interface ProductEditorState {
  id: number;
  code: string;
  copyFrom?: ProductDto | null;
}
</script>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
  NAutoComplete,
  NButton,
  NDrawer,
  NDrawerContent,
  NForm,
  NFormItem,
  NInput,
  NSelect,
  type FormInst,
  type FormItemRule,
} from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { ProductDto, ProductSaveDto } from '@butler/api-contracts';
import { productApi } from '../../api/product';
import CategoryCascader from '../../components/select/category-cascader.vue';
import MoneyInput from '../../components/money-input/money-input.vue';
import AppIcon from '../../components/app-icon/app-icon.vue';
import { dialog, toastError, toastSuccess } from '../../api/toast';

/** 商品编辑抽屉表单值 */
interface ProductFormValues {
  code: string;
  name: string;
  aliases: string[];
  categoryPath: number[];
  brandName: string;
  spec: string;
  unitId: number | null;
  salePrice: string;
  minSalePrice: string;
  minStock: string;
  maxStock: string;
  initialQty: string;
  initialAvgCost: string;
  status: 'enabled' | 'disabled';
  remark: string;
}

const props = defineProps<{ editor: ProductEditorState | null }>();
const emit = defineEmits<{ close: [] }>();

const queryClient = useQueryClient();
const formRef = ref<FormInst | null>(null);

const emptyForm = (): ProductFormValues => ({
  code: '',
  name: '',
  aliases: [],
  categoryPath: [],
  brandName: '',
  spec: '',
  unitId: null,
  salePrice: '',
  minSalePrice: '',
  minStock: '',
  maxStock: '',
  initialQty: '',
  initialAvgCost: '',
  status: 'enabled',
  remark: '',
});
const formModel = reactive<ProductFormValues>(emptyForm());

const unitOptionsQuery = useQuery({
  queryKey: ['product', 'unit-options'],
  queryFn: () => productApi.unitOptions(),
  enabled: computed(() => !!props.editor),
});
const brandOptionsQuery = useQuery({
  queryKey: ['product', 'brand-options'],
  queryFn: () => productApi.brandOptions({}),
  enabled: computed(() => !!props.editor),
});

// 打开时清残留再灌值（防回显串值——见 3b308db 提交教训）；新建/复制带初值
watch(
  () => props.editor,
  (editor) => {
    if (!editor) return;
    Object.assign(formModel, emptyForm());
    formRef.value?.restoreValidation();
    if (editor.id === 0) {
      const copy = editor.copyFrom;
      formModel.code = editor.code;
      formModel.name = copy?.name ?? '';
      formModel.aliases = copy?.aliases ? [...copy.aliases] : [];
      formModel.categoryPath = copy ? [copy.categoryId] : [];
      formModel.brandName = copy?.brandName ?? '';
      formModel.spec = copy?.spec ?? '';
      formModel.unitId = copy?.unitId ?? null;
      formModel.salePrice = copy?.salePrice ?? '';
      formModel.minSalePrice = copy?.minSalePrice ?? '';
      formModel.minStock = copy?.minStock ?? '';
      formModel.maxStock = copy?.maxStock ?? '';
      formModel.status = 'enabled';
      formModel.remark = copy?.remark ?? '';
    }
  },
  { immediate: true },
);

// 编辑态：详情到达后灌入完整表单
const detailQuery = useQuery({
  queryKey: ['product', 'detail', computed(() => props.editor?.id)],
  queryFn: () => productApi.productDetail({ id: props.editor!.id }),
  enabled: computed(() => !!props.editor && props.editor.id !== 0),
});
watch(
  () => detailQuery.data.value,
  (d) => {
    if (!props.editor || props.editor.id === 0 || !d) return;
    formModel.code = d.code;
    formModel.name = d.name;
    formModel.aliases = d.aliases ? [...d.aliases] : [];
    formModel.categoryPath = [d.categoryId];
    formModel.brandName = d.brandName ?? '';
    formModel.spec = d.spec ?? '';
    formModel.unitId = d.unitId;
    formModel.salePrice = d.salePrice;
    formModel.minSalePrice = d.minSalePrice ?? '';
    formModel.minStock = d.minStock ?? '';
    formModel.maxStock = d.maxStock ?? '';
    formModel.status = d.status;
    formModel.remark = d.remark ?? '';
  },
  { immediate: true },
);

/** 表单值 → 契约保存体（新建/编辑/防重重发共用，防字段漂移） */
function buildBase(values: ProductFormValues, brandId: number | null): ProductSaveDto {
  return {
    code: values.code.trim(),
    name: values.name.trim(),
    aliases: values.aliases ?? [],
    categoryId: values.categoryPath[values.categoryPath.length - 1]!,
    brandId,
    spec: values.spec.trim() || null,
    unitId: values.unitId!,
    salePrice: values.salePrice,
    minSalePrice: values.minSalePrice || null,
    minStock: values.minStock || null,
    maxStock: values.maxStock || null,
    status: values.status,
    remark: values.remark.trim() || null,
  };
}

async function resolveBrandId(values: ProductFormValues): Promise<number | null> {
  const brandName = values.brandName?.trim();
  if (!brandName) return null;
  const known = (brandOptionsQuery.data.value?.list ?? []).find((b) => b.name === brandName);
  return known ? known.id : (await productApi.brandEnsure({ name: brandName })).id;
}

function afterSaved() {
  toastSuccess('保存成功');
  emit('close');
  void queryClient.invalidateQueries({ queryKey: ['product'] });
}

const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: async (values: ProductFormValues) => {
    if (!props.editor) return null;
    const brandId = await resolveBrandId(values);
    const base = buildBase(values, brandId);
    if (props.editor.id !== 0) {
      return productApi.productUpdate({ id: props.editor.id, ...base });
    }
    return productApi.productCreate({
      ...base,
      initialQty: values.initialQty || undefined,
      initialAvgCost: values.initialAvgCost || undefined,
      confirmed: false,
    });
  },
});

async function onSubmit(): Promise<boolean> {
  if (!props.editor) return false;
  if (formModel.aliases.length > 20) {
    toastError('别名最多 20 个');
    return false;
  }
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  const values: ProductFormValues = { ...formModel };
  try {
    await saveAsync(values);
    afterSaved();
    return true;
  } catch (err) {
    // 防重拦截（PRODUCT_DUPLICATE_SUSPECT）：details 带疑似清单 → 弹确认框后带 confirmed 重发
    const e = err as {
      code?: string;
      details?: {
        level: 'strong' | 'weak';
        items: Array<{ id: number; code: string; name: string; spec: string | null; brandName: string | null }>;
      };
    };
    if (e?.code !== 'PRODUCT_DUPLICATE_SUSPECT' || !e.details || props.editor.id !== 0) return false;
    dialog.warning({
      title: e.details.level === 'strong' ? '高度疑似重复商品' : '发现同名商品',
      style: { width: '520px' },
      content: () => {
        const list = e.details!.items
          .map(
            (it) =>
              `<li>${it.code} · ${it.name}${it.spec ? ` · ${it.spec}` : ''}${it.brandName ? ` · ${it.brandName}` : ''}</li>`,
          )
          .join('');
        return `${e.details!.level === 'strong'
          ? '<p>已有商品的 名称+规格+品牌 完全相同，请确认是否重复建档：</p>'
          : '<p>已有同名商品（规格/品牌不同），同名不同规格属合法情况，仅提醒确认：</p>'
        }<ul style="padding-left: 20px">${list}</ul>`;
      },
      positiveText: '确认是新商品，仍要保存',
      negativeText: '返回检查',
      onPositiveClick: async () => {
        const brandId = await resolveBrandId(values);
        await productApi.productCreate({
          ...buildBase(values, brandId),
          initialQty: values.initialQty || undefined,
          initialAvgCost: values.initialAvgCost || undefined,
          confirmed: true,
        });
        afterSaved();
      },
    });
    return false; // 弹窗接管后续流程，抽屉保持打开
  }
}

const codeRules: FormItemRule[] = [
  { required: true, message: '请输入商品编码', trigger: 'blur' },
  { pattern: /^\d+$/, message: '编码须为纯数字', trigger: 'blur' },
];
const nameRule: FormItemRule = { required: true, message: '请输入商品名称', trigger: 'blur' };
const categoryRule: FormItemRule = { required: true, message: '请选择分类', trigger: 'change' };
const unitRule: FormItemRule = { required: true, message: '请选择单位', trigger: 'change' };
const salePriceRule: FormItemRule = { required: true, message: '请输入销售价', trigger: 'blur' };

const brandNameOptions = computed(() =>
  (brandOptionsQuery.data.value?.list ?? []).map((b) => ({ value: b.name, label: b.name })),
);

function brandFilter(pattern: string, option: { value?: string }): boolean {
  return String(option?.value ?? '').toLowerCase().includes(pattern.toLowerCase());
}

const unitOptions = computed(() =>
  (unitOptionsQuery.data.value?.list ?? []).map((u) => ({ value: u.id, label: u.name })),
);
</script>

<template>
  <NDrawer
    :show="!!editor"
    :width="560"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <NDrawerContent :title="editor?.id ? '编辑商品' : '新增商品'">
      <template #header>
        <span style="display: inline-flex; align-items: center; gap: 12px; width: 100%">
          <strong>{{ editor?.id ? '编辑商品' : '新增商品' }}</strong>
          <span style="margin-left: auto; display: inline-flex; gap: 8px">
            <NButton @click="emit('close')">取消</NButton>
            <NButton
              type="primary"
              :loading="saving"
              @click="onSubmit"
            >
              <template #icon><AppIcon
                name="save"
                :size="14"
              /></template>
              保存
            </NButton>
          </span>
        </span>
      </template>

      <NForm
        ref="formRef"
        :model="formModel"
        label-placement="top"
        :show-require-mark="true"
      >
        <div style="display: flex; gap: 12px">
          <NFormItem
            label="商品编码"
            path="code"
            :rule="codeRules"
            style="width: 150px"
          >
            <NInput
              v-model:value="formModel.code"
              :maxlength="32"
            />
          </NFormItem>
          <NFormItem
            label="商品名称"
            path="name"
            :rule="nameRule"
            style="flex: 1; min-width: 300px"
          >
            <NInput
              v-model:value="formModel.name"
              :maxlength="100"
            />
          </NFormItem>
        </div>

        <NFormItem
          label="别名（回车添加，店内叫法）"
          path="aliases"
        >
          <NSelect
            v-model:value="formModel.aliases"
            multiple
            tag
            filterable
            :show-arrow="false"
            placeholder="输入别名后回车（用于搜索匹配，不能包含逗号）"
            :max-tag-count="20"
          />
        </NFormItem>

        <div style="display: flex; gap: 12px; align-items: flex-start">
          <NFormItem
            label="分类"
            path="categoryPath"
            :rule="categoryRule"
            style="width: 220px"
          >
            <CategoryCascader
              v-model:value="formModel.categoryPath"
              placeholder="大类 / 小类"
            />
          </NFormItem>
          <NFormItem
            label="品牌"
            path="brandName"
            style="width: 220px"
          >
            <NAutoComplete
              v-model:value="formModel.brandName"
              :options="brandNameOptions"
              :filter="brandFilter"
              placeholder="输入可选，选已有或回车新建"
              clearable
            />
          </NFormItem>
        </div>

        <div style="display: flex; gap: 12px; align-items: flex-start">
          <NFormItem
            label="规格"
            path="spec"
            style="width: 150px"
          >
            <NInput
              v-model:value="formModel.spec"
              :maxlength="50"
              placeholder="如 500ml×24"
            />
          </NFormItem>
          <NFormItem
            label="单位"
            path="unitId"
            :rule="unitRule"
            style="width: 120px"
          >
            <NSelect
              v-model:value="formModel.unitId"
              :options="unitOptions"
              :loading="unitOptionsQuery.isFetching.value"
            />
          </NFormItem>
          <NFormItem
            label="状态"
            path="status"
            style="width: 110px"
          >
            <NSelect
              v-model:value="formModel.status"
              :options="[
                { value: 'enabled', label: '启用' },
                { value: 'disabled', label: '停用' },
              ]"
            />
          </NFormItem>
        </div>

        <div style="display: flex; gap: 12px; align-items: flex-start">
          <NFormItem
            label="销售价"
            path="salePrice"
            :rule="salePriceRule"
            style="width: 130px"
          >
            <MoneyInput
              v-model:model-value="formModel.salePrice"
              :precision="2"
              min="0"
              style="width: 100%"
            />
          </NFormItem>
          <NFormItem
            label="最低售价"
            path="minSalePrice"
            style="width: 130px"
          >
            <MoneyInput
              v-model:model-value="formModel.minSalePrice"
              :precision="2"
              min="0"
              style="width: 100%"
            />
          </NFormItem>
        </div>

        <div style="display: flex; gap: 12px; align-items: flex-start">
          <NFormItem
            label="库存下限"
            path="minStock"
            style="width: 130px"
          >
            <MoneyInput
              v-model:model-value="formModel.minStock"
              :precision="2"
              min="0"
              style="width: 100%"
            />
          </NFormItem>
          <NFormItem
            label="库存上限"
            path="maxStock"
            style="width: 130px"
          >
            <MoneyInput
              v-model:model-value="formModel.maxStock"
              :precision="2"
              min="0"
              style="width: 100%"
            />
          </NFormItem>
        </div>

        <div
          v-if="editor?.id === 0"
          style="display: flex; gap: 12px; align-items: flex-start"
        >
          <NFormItem
            label="期初库存"
            path="initialQty"
            style="width: 130px"
          >
            <MoneyInput
              v-model:model-value="formModel.initialQty"
              :precision="2"
              min="0"
              style="width: 100%"
            />
          </NFormItem>
          <NFormItem
            label="期初成本"
            path="initialAvgCost"
            style="width: 130px"
          >
            <MoneyInput
              v-model:model-value="formModel.initialAvgCost"
              :precision="2"
              min="0"
              style="width: 100%"
            />
          </NFormItem>
        </div>

        <NFormItem
          label="备注"
          path="remark"
        >
          <NInput
            v-model:value="formModel.remark"
            type="textarea"
            :rows="2"
            :maxlength="500"
          />
        </NFormItem>
      </NForm>
    </NDrawerContent>
  </NDrawer>
</template>
