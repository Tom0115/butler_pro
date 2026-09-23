import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { FormInst, FormItemRule } from 'naive-ui';
import type { ProductDto, ProductSaveDto } from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { catalogApi } from '@/api/catalog';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import { usePermission } from '@/composables/use-permission';

/** 商品表单值（品牌/单位为下拉的数字 id） */
export interface ProductFormValues {
  code: string;
  name: string;
  aliases: string[];
  categoryPath: number[];
  brandId: number | null;
  spec: string;
  unitId: number | null;
  salePrice: string;
  /** 档案进货价（采购参考价）；仅 product.cost 角色可见可编 */
  purchasePrice: string;
  minStock: string;
  maxStock: string;
  initialQty: string;
  initialAvgCost: string;
  status: 'enabled' | 'disabled';
  remark: string;
}

type DuplicateError = {
  code?: string;
  details?: {
    level: 'strong' | 'weak';
    items: Array<{ id: number; code: string; name: string; spec: string | null; brandName: string | null }>;
  };
};

const emptyForm = (): ProductFormValues => ({
  code: '',
  name: '',
  aliases: [],
  categoryPath: [],
  brandId: null,
  spec: '',
  unitId: null,
  salePrice: '',
  purchasePrice: '',
  minStock: '',
  maxStock: '',
  initialQty: '',
  initialAvgCost: '',
  status: 'enabled',
  remark: '',
});

/**
 * 商品表单逻辑（新建 / 编辑 / 复制三态）：装载（编码自生成、复制带值、编辑拉详情）、
 * 校验规则、防重确认（PRODUCT_DUPLICATE_SUSPECT → 确认后带 confirmed 重发）、
 * 提交与"保存并新增"。品牌/单位 id 由 creatable-select 直接给出（含随手新建）。
 */
export function useProductForm(opts: { onSavedToList: () => void }) {
  const route = useRoute();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canSeeCost = has('product.cost');

  /** 编辑态 id；null = 新建 / 复制 */
  const editingId = route.params.id ? Number(route.params.id) : null;
  /** 复制来源商品 id（仅新建态消费 ?copy=xx） */
  const copyId = editingId == null && route.query.copy ? Number(route.query.copy) : null;

  const formRef = ref<FormInst | null>(null);
  const formModel = reactive<ProductFormValues>(emptyForm());
  /** 库存预警开关：勾选才提交下限/上限 */
  const warningEnabled = ref(false);

  // 品牌/单位的查询统一挂 ['catalog', <域>] 前缀——品牌/单位管理页（CatalogPage）
  // 增删改后 invalidateQueries(['catalog'])，本表单选项随之刷新（单位被删后不再残留旧选项）
  const { data: unitList, isFetching: unitsLoading } = useQuery({
    queryKey: ['catalog', 'unit', 'options'],
    queryFn: () => catalogApi.unitOptions(),
  });
  const { data: brandList, isFetching: brandsLoading } = useQuery({
    queryKey: ['catalog', 'brand', 'options'],
    queryFn: () => catalogApi.brandOptions({}),
  });
  // 停用单位不参与新选择（灰显禁选）；当前值指向停用单位时保留该项（与品牌同因，防 watcher 误清）
  const unitOptions = computed(() => {
    const all = (unitList.value?.list ?? []).map((u) => ({
      value: u.id,
      label: u.status === 'disabled' ? `${u.name}（已停用）` : u.name,
      disabled: u.status === 'disabled',
    }));
    return all.filter((o) => !o.disabled || o.value === formModel.unitId);
  });
  // 停用品牌不参与新选择（灰显禁选）；当前值指向停用品牌时保留该项——
  // 编辑"已挂停用品牌"的历史商品时选项不缺失（watcher 按 API 全量判存在性，不会误清）
  const brandOptions = computed(() => {
    const all = (brandList.value?.list ?? []).map((b) => ({
      value: b.id,
      label: b.status === 'disabled' ? `${b.name}（已停用）` : b.name,
      disabled: b.status === 'disabled',
    }));
    return all.filter((o) => !o.disabled || o.value === formModel.brandId);
  });

  // 选项刷新后清理失效引用：单位/品牌在别处被删除时，表单残留的 id 无匹配选项
  // （naive 会显示裸数字 id），静默清空让用户重新选择。
  // isFetching 进行中不判——随手新建后 invalidate 的 refetch 尚未返回时选项是旧列表，
  // 此时新 id 必然"不在列表"，会误清刚创建的项
  watch([unitList, () => formModel.unitId], ([list]) => {
    if (formModel.unitId == null || unitsLoading.value) return;
    if (list && !list.list.some((u) => u.id === formModel.unitId)) {
      formModel.unitId = null;
    }
  });
  watch([brandList, () => formModel.brandId], ([list]) => {
    if (formModel.brandId == null || brandsLoading.value) return;
    if (list && !list.list.some((b) => b.id === formModel.brandId)) {
      formModel.brandId = null;
    }
  });

  async function fillCode() {
    formModel.code = (await productApi.productNextCode({})).code;
  }

  /** 详情 → 表单（编辑保留编码/状态；复制取新编码、状态归启用） */
  function fillFrom(d: ProductDto, asCopy: boolean) {
    formModel.code = asCopy ? '' : d.code;
    formModel.name = d.name;
    formModel.aliases = d.aliases ? [...d.aliases] : [];
    formModel.categoryPath = d.categoryId != null ? [d.categoryId] : [];
    formModel.brandId = d.brandId;
    formModel.spec = d.spec ?? '';
    formModel.unitId = d.unitId;
    formModel.salePrice = d.salePrice;
    formModel.purchasePrice = d.purchasePrice ?? '';
    formModel.minStock = d.minStock ?? '';
    formModel.maxStock = d.maxStock ?? '';
    formModel.status = asCopy ? 'enabled' : d.status;
    formModel.remark = d.remark ?? '';
    // 期初归档（编辑页只读展示；复制是新建档，期初不跟随）
    formModel.initialQty = asCopy ? '' : (d.initialQty ?? '');
    formModel.initialAvgCost = asCopy ? '' : (d.initialAvgCost ?? '');
    warningEnabled.value = formModel.minStock !== '' || formModel.maxStock !== '';
  }

  // 初始装载
  if (editingId != null) {
    void productApi.productDetail({ id: editingId }).then((d) => fillFrom(d, false));
  } else if (copyId != null) {
    void productApi.productDetail({ id: copyId }).then((d) => {
      fillFrom(d, true);
      void fillCode();
    });
  } else {
    void fillCode();
  }

  /** 表单值 → 契约保存体（新建/编辑/防重重发共用，防字段漂移） */
  function buildBase(values: ProductFormValues): ProductSaveDto {
    return {
      code: values.code.trim(),
      name: values.name.trim(),
      aliases: values.aliases ?? [],
      // 未分类（null）允许：REQUIREMENTS 5.6 放开分类必选
      categoryId: values.categoryPath.length
        ? (values.categoryPath[values.categoryPath.length - 1] ?? null)
        : null,
      brandId: values.brandId,
      spec: values.spec.trim() || null,
      unitId: values.unitId!,
      salePrice: values.salePrice,
      // 无成本权限的端不带该字段（undefined = 服务端不改动），否则会把看不见的值清空
      ...(canSeeCost ? { purchasePrice: values.purchasePrice || null } : {}),
      minStock: warningEnabled.value ? values.minStock || null : null,
      maxStock: warningEnabled.value ? values.maxStock || null : null,
      status: values.status,
      remark: values.remark.trim() || null,
    };
  }

  function createPayload(values: ProductFormValues, confirmed: boolean) {
    return {
      ...buildBase(values),
      initialQty: values.initialQty || undefined,
      initialAvgCost: values.initialAvgCost || undefined,
      confirmed,
    };
  }

  const { mutateAsync: saveAsync, isPending: saving } = useMutation({
    mutationFn: (values: ProductFormValues) =>
      editingId != null
        ? productApi.productUpdate({ id: editingId, ...buildBase(values) })
        : productApi.productCreate(createPayload(values, false)),
  });

  /** 保存成功后的收尾：刷新列表缓存 → 跳列表 / 重置继续录入 */
  async function afterSaved(mode: 'save' | 'saveAndNew') {
    toastSuccess('保存成功');
    void queryClient.invalidateQueries({ queryKey: ['product'] });
    if (mode === 'saveAndNew') {
      Object.assign(formModel, emptyForm());
      warningEnabled.value = false;
      formRef.value?.restoreValidation();
      await fillCode();
    } else {
      opts.onSavedToList();
    }
  }

  /** 防重确认弹窗：确认后带 confirmed 重发（仅新建态触发） */
  function confirmDuplicate(err: DuplicateError, values: ProductFormValues, mode: 'save' | 'saveAndNew') {
    const details = err.details!;
    // content 必须返回 VNode——返回字符串会被 naive 当纯文本渲染，HTML 标签原样显示
    dialog.warning({
      title: details.level === 'strong' ? '高度疑似重复商品' : '发现同名商品',
      style: { width: '520px' },
      content: () =>
        h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, [
          h(
            'p',
            { style: 'margin:0' },
            details.level === 'strong'
              ? '已有商品的 名称+规格+品牌 完全相同，请确认是否重复建档：'
              : '已有同名商品（规格/品牌不同），同名不同规格属合法情况，仅提醒确认：',
          ),
          h(
            'ul',
            { style: 'margin:0;padding-left:20px' },
            details.items.map((it) =>
              h(
                'li',
                `${it.code} · ${it.name}${it.spec ? ` · ${it.spec}` : ''}${it.brandName ? ` · ${it.brandName}` : ''}`,
              ),
            ),
          ),
        ]),
      positiveText: '确认是新商品，仍要保存',
      negativeText: '返回检查',
      onPositiveClick: async () => {
        await productApi.productCreate(createPayload(values, true));
        await afterSaved(mode);
      },
    });
  }

  /**
   * 提交：校验 → 保存（防重拦截时弹确认后重发）。
   * mode = 'save'（跳回列表）| 'saveAndNew'（重置表单继续录入，仅新建态）。
   */
  async function submit(mode: 'save' | 'saveAndNew') {
    if (formModel.aliases.length > 20) {
      toastWarning('别名最多 20 个');
      return;
    }
    try {
      await formRef.value?.validate();
    } catch {
      return;
    }
    const values: ProductFormValues = { ...formModel, aliases: [...formModel.aliases] };
    try {
      await saveAsync(values);
    } catch (err) {
      const e = err as DuplicateError;
      if (e?.code === 'PRODUCT_DUPLICATE_SUSPECT' && e.details && editingId == null) {
        confirmDuplicate(e, values, mode);
      }
      return; // 其余错误已由拦截器 toast
    }
    await afterSaved(mode);
  }

  const codeRules: FormItemRule[] = [
    { required: true, message: '请输入商品编码', trigger: 'blur' },
  ];
  const nameRule: FormItemRule = { required: true, message: '请输入商品名称', trigger: 'blur' };
  // 数值型字段必须显式 type: 'number'——async-validator 对带 trigger 等附加键的 required 规则
  // 走默认 string 类型校验，数字 id 会被判"未填"（见 pitfalls ㉗）
  const unitRule: FormItemRule = {
    required: true,
    type: 'number',
    message: '请选择单位',
    trigger: 'change',
  };
  const salePriceRule: FormItemRule = { required: true, message: '请输入销售价', trigger: 'blur' };

  return {
    editingId,
    isCreate: editingId == null,
    canSeeCost,
    formRef,
    formModel,
    warningEnabled,
    saving,
    unitOptions,
    unitsLoading,
    brandOptions,
    brandsLoading,
    codeRules,
    nameRule,
    unitRule,
    salePriceRule,
    submit,
    fillCode,
  };
}
