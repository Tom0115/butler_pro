import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { FormInst, FormItemRule } from 'naive-ui';
import type { ProductDto, ProductSaveDto, ProductStatus } from '@butler/api-contracts';
import { BRAND_STATUS, ERR, PRODUCT_STATUS, UNIT_STATUS } from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { masterDataApi } from '@/api/master-data';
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
  status: ProductStatus;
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
  status: PRODUCT_STATUS.ENABLED,
  remark: '',
});

/**
 * 商品表单逻辑（新建 / 编辑 / 复制三态）：装载（复制带值但编码留空、编辑拉详情）、
 * 校验规则、防重确认（PRODUCT_DUPLICATE_SUSPECT → 确认后带 confirmed 重发）、
 * 提交与"保存并新增"。品牌/单位 id 由 creatable-select 直接给出（含随手新建）。
 */
export function useProductForm(opts: { onSavedToList: () => void }) {
  const route = useRoute();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canSeeCost = has('product.cost');

  /** 编辑态 id（ref：tabKey 单实例下路由参数变化重装载，2026-10-09）；null = 新建 / 复制 */
  const editingId = ref<number | null>(route.params.id ? Number(route.params.id) : null);
  /**
   * 编辑态乐观锁令牌（2026-10-31）：装载详情时取走 ProductDto.version，保存原样回传；
   * 谁在这一刻改过这件商品，服务端 CAS 落空 → PRODUCT_VERSION_CONFLICT（提示刷新后重试）。
   * 复制态是新建档，不继承（null = 无令牌，走 productCreate）。
   */
  const editingVersion = ref<number | null>(null);
  const isCreate = computed(() => editingId.value == null);

  const formRef = ref<FormInst | null>(null);
  const formModel = reactive<ProductFormValues>(emptyForm());
  /** 库存预警开关：勾选才提交下限/上限 */
  const warningEnabled = ref(false);

  // ---- 脏判定（换单守卫用）：装载/保存成功后的表单快照，偏离即未保存 ----
  let cleanSnapshot = '';
  function snapshotOf(): string {
    return JSON.stringify({ ...formModel, warning: warningEnabled.value });
  }
  function markClean() {
    cleanSnapshot = snapshotOf();
  }
  function isDirty(): boolean {
    return snapshotOf() !== cleanSnapshot;
  }

  // 品牌/单位的查询统一挂 ['master-data', <域>] 前缀——品牌/单位管理页（MasterDataPage）
  // 增删改后 invalidateQueries(['master-data'])，本表单选项随之刷新（单位被删后不再残留旧选项）
  const { data: unitList, isFetching: unitsLoading } = useQuery({
    queryKey: ['master-data', 'unit', 'options'],
    queryFn: () => masterDataApi.unitOptions(),
  });
  const { data: brandList, isFetching: brandsLoading } = useQuery({
    queryKey: ['master-data', 'brand', 'options'],
    queryFn: () => masterDataApi.brandOptions({}),
  });
  // 停用单位不参与新选择：灰显（disabled 禁选）+ 标「（已停用）」，排到末尾——
  // 与品牌口径一致：保留显示便于用户发现"还在、只是停用"，watcher 按 API 全量判存在性不会误清。
  const unitOptions = computed(() => {
    const all = (unitList.value?.list ?? []).map((u) => ({
      value: u.id,
      label: u.status === UNIT_STATUS.DISABLED ? `${u.name}（已停用）` : u.name,
      disabled: u.status === UNIT_STATUS.DISABLED,
    }));
    return all.sort((a, b) => Number(a.disabled) - Number(b.disabled));
  });
  // 停用品牌不参与新选择：灰显（disabled 禁选）+ 标「（已停用）」，排到末尾——
  // 保留显示而非隐藏，便于用户发现"品牌还在、只是停用"，不会误以为数据丢失或重名重建。
  // 编辑"已挂停用品牌"的历史商品时该项仍在列表里（watcher 按 API 全量判存在性，不会误清）。
  const brandOptions = computed(() => {
    const all = (brandList.value?.list ?? []).map((b) => ({
      value: b.id,
      label: b.status === BRAND_STATUS.DISABLED ? `${b.name}（已停用）` : b.name,
      disabled: b.status === BRAND_STATUS.DISABLED,
      // token 参与本地过滤：输入 gongniu / gn 也能命中（停用后缀不影响）
      searchToken: b.searchToken,
    }));
    return all.sort((a, b) => Number(a.disabled) - Number(b.disabled));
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
    formModel.status = asCopy ? PRODUCT_STATUS.ENABLED : d.status;
    formModel.remark = d.remark ?? '';
    // 期初归档（编辑页只读展示；复制是新建档，期初不跟随）
    formModel.initialQty = asCopy ? '' : (d.initialQty ?? '');
    // 乐观锁令牌与 id 同源：编辑取详情里的 version，复制是新建档不带令牌（null）
    editingVersion.value = asCopy ? null : d.version;
    warningEnabled.value = formModel.minStock !== '' || formModel.maxStock !== '';
  }

  // 装载（tabKey 单实例换单重入，2026-10-09）：编辑拉详情回填；复制（仅新建态 ?copy=xx）带值
  // 但编码留空（2026-10-31 "留空即自动"：服务端分配新流水号，前端不再预填建议号——
  // 预填会让"要自己填编码"的人每次先删掉 1001）；纯新建回空白表单。装载完成记干净快照
  async function loadFor() {
    const id = route.params.id ? Number(route.params.id) : null;
    const copy = id == null && route.query.copy ? Number(route.query.copy) : null;
    editingId.value = id;
    if (id != null) {
      fillFrom(await productApi.productDetail({ id }), false);
    } else if (copy != null) {
      fillFrom(await productApi.productDetail({ id: copy }), true);
    } else {
      Object.assign(formModel, emptyForm());
      editingVersion.value = null;
      warningEnabled.value = false;
    }
    markClean();
  }

  void loadFor();
  // 失活导航（离开本表单去别页）不触发重装载——KeepAlive 现场保留（改一半去列表查东西
  // 不丢）；回签时键恢复 === 装载键，不重灌；只有真换单（同路由内参数变化）才重装载
  let loadedRouteKey = `${String(route.name)}|${String(route.params.id ?? '')}|${String(route.query.copy ?? '')}`;
  watch(
    () => [route.name, route.params.id, route.query.copy] as const,
    ([name, id, copy]) => {
      if (name !== 'ProductCreate' && name !== 'ProductEdit') return;
      const key = `${String(name)}|${String(id ?? '')}|${String(copy ?? '')}`;
      if (key === loadedRouteKey) return;
      loadedRouteKey = key;
      void loadFor();
    },
  );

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
      confirmed,
    };
  }

  /**
   * 编辑态提交体：id 与 version 令牌同源（2026-10-31 乐观锁，与品牌/单位/分类同口径）。
   * 令牌由 loadFor 装载详情时取走；submit 开头已保证存在，防重弹窗也只能从 submit 进入。
   */
  function editPayload(values: ProductFormValues, confirmed: boolean) {
    return {
      id: editingId.value!,
      version: editingVersion.value!,
      ...buildBase(values),
      confirmed,
    };
  }

  const { mutateAsync: saveAsync, isPending: saving } = useMutation({
    mutationFn: async (values: ProductFormValues) => {
      if (editingId.value == null) return productApi.productCreate(createPayload(values, false));
      const saved = await productApi.productUpdate(editPayload(values, false));
      // 令牌回填：保存成功即换来新版本，同一页面连按保存才不会把第二次判成"他人已修改"
      editingVersion.value = saved.version;
      return saved;
    },
  });

  /** 保存成功后的收尾：刷新列表缓存 → 跳列表 / 重置继续录入 */
  async function afterSaved(mode: 'save' | 'saveAndNew') {
    toastSuccess('保存成功');
    void queryClient.invalidateQueries({ queryKey: ['product'] });
    if (mode === 'saveAndNew') {
      Object.assign(formModel, emptyForm());
      warningEnabled.value = false;
      formRef.value?.restoreValidation();
      markClean();
    } else {
      opts.onSavedToList();
    }
  }

  /** 防重确认弹窗：确认后带 confirmed 重发（新建/编辑共用，2026-10-25 编辑接入） */
  function confirmDuplicate(err: DuplicateError, values: ProductFormValues, mode: 'save' | 'saveAndNew') {
    const details = err.details!;
    const editId = editingId.value;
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
              ? editId != null
                ? '已有商品的 名称+规格+品牌 完全相同，请确认是否仍要这样保存：'
                : '已有商品的 名称+规格+品牌 完全相同，请确认是否重复建档：'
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
      positiveText: editId != null ? '仍要这样保存' : '确认是新商品，仍要保存',
      negativeText: '返回检查',
      onPositiveClick: async () => {
        if (editId != null) {
          const saved = await productApi.productUpdate(editPayload(values, true));
          editingVersion.value = saved.version; // 同 mutationFn：放行成功后令牌跟随
        } else {
          await productApi.productCreate(createPayload(values, true));
        }
        await afterSaved(mode);
      },
    });
  }

  /**
   * 提交：校验 → 保存（防重拦截时弹确认后重发）。
   * mode = 'save'（跳回列表）| 'saveAndNew'（重置表单继续录入，仅新建态）。
   */
  async function submit(mode: 'save' | 'saveAndNew') {
    // 编辑态必须有版本令牌（详情还没装载成功就点保存的路径）：没令牌的写等于静默关掉乐观锁
    if (editingId.value != null && editingVersion.value == null) {
      toastWarning('商品版本信息缺失，请刷新页面后重试');
      return;
    }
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
      // 新建/编辑共用：防重拦截弹确认，确认后带 confirmed 重发（编辑仅身份键变更时会被拦）
      if (e?.code === ERR.PRODUCT.DUPLICATE_SUSPECT && e.details) {
        confirmDuplicate(e, values, mode);
      }
      return; // 其余错误已由拦截器 toast
    }
    await afterSaved(mode);
  }

  // 编码（2026-10-31 "留空即自动"）：新建留空 = 服务端分配流水号，故新建态不要求必填；
  // 编辑态仍必填——改档不许把编码丢空（契约里 update 的 code 也是必填）
  const codeRules = computed<FormItemRule[]>(() =>
    isCreate.value ? [] : [{ required: true, message: '请输入商品编码', trigger: 'blur' }],
  );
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
    isCreate,
    canSeeCost,
    formRef,
    formModel,
    warningEnabled,
    isDirty,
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
