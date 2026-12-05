import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { FormInst, FormItemRule } from 'naive-ui';
import type { ProductDto, ProductSaveDto, ProductStatus, ProductUpdateDto } from '@butler/api-contracts';
import { BRAND_STATUS, ERR, PRODUCT_ALIASES_MAX, PRODUCT_STATUS, STOCK_RANGE_MESSAGE_TEXT, UNIT_STATUS, isStockRangeReversed } from '@butler/api-contracts';
import { invalidateProductGraph, productApi } from '@/api/product';
import { RequestError } from '@/api/client';
import { dictionariesApi } from '@/api/dictionaries';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';

/** 商品表单值（品牌/单位为下拉的数字 id） */
export interface ProductFormValues {
  code: string;
  name: string;
  aliases: string[];
  categoryPath: string[];
  brandId: string | null;
  spec: string;
  unitId: string | null;
  salePrice: string;
  /** 档案进货价（采购参考价）；全员可见可编（2026-11-02 起无权限码） */
  purchasePrice: string;
  minStock: string;
  maxStock: string;
  initialQty: string;
  status: ProductStatus;
  remark: string;
}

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
 * 校验规则、提交与"保存并新增"。品牌/单位 id 由表单下拉选择（新建走独立弹窗）。
 */
export function useProductForm(opts: { onSavedToList: () => void }) {
  const route = useRoute();
  const queryClient = useQueryClient();

  /** 编辑态 id（ref：tabKey 单实例下路由参数变化重装载，2026-10-09）；null = 新建 / 复制 */
  const editingId = ref<string | null>(typeof route.params.id === 'string' && route.params.id ? route.params.id : null);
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

  // 品牌/单位的查询统一挂 ['dictionaries', <域>] 前缀——品牌管理页（Brand.vue）/单位管理页（Unit.vue）
  // 增删改后 invalidateQueries(['dictionaries', 域])，本表单选项随之刷新（单位被删后不再残留旧选项）
  const { data: unitList, isFetching: unitsLoading } = useQuery({
    queryKey: ['dictionaries', 'unit', 'options'],
    queryFn: () => dictionariesApi.unitOptions(),
  });
  const { data: brandList, isFetching: brandsLoading } = useQuery({
    queryKey: ['dictionaries', 'brand', 'options'],
    queryFn: () => dictionariesApi.brandOptions(),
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
      searchText: b.searchText,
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
    // 干净快照与表单同源（必须在 warningEnabled 之后取：min/max 的落库形态取决于它）
    baseline = asCopy ? null : buildBase(formModel);
  }

  // 装载时的干净快照（2026-11-06 真差量）：编辑保存只发"装载后真正变过的字段"。
  // 全量回写 + 重取令牌 = 合法覆盖（backend.md §12.1）：CAS 只证明"读的那版之后没人改"，
  // 重取令牌再发全量会把别人改的其它字段一起盖回去。
  let baseline: ProductSaveDto | null = null;

  // 装载（tabKey 单实例换单重入，2026-10-09）：编辑拉详情回填；复制（仅新建态 ?copy=xx）带值
  // 但编码留空（2026-10-31 "留空即自动"：服务端分配新流水号，前端不再预填建议号——
  // 预填会让"要自己填编码"的人每次先删掉 1001）；纯新建回空白表单。装载完成记干净快照
  //
  // 请求序号（2026-11-04 商品域审查）：同签换单（编辑 A → 编辑 B）时两次详情请求可能乱序返回，
  // 旧响应会把 A 的内容填进 B 的表单——此时 editingId 已指向 B，若两者 version 恰巧相同，
  // CAS 会通过并把 B 写成 A 的内容。只认最后一次装载，过期响应直接丢弃。
  let loadSeq = 0;
  async function loadFor() {
    const seq = ++loadSeq;
    const id = typeof route.params.id === 'string' && route.params.id ? route.params.id : null;
    const copy = id == null && typeof route.query.copy === 'string' && route.query.copy ? route.query.copy : null;
    editingId.value = id;
    try {
      if (id != null) {
        const d = await productApi.productDetail({ id });
        if (seq !== loadSeq) return;
        fillFrom(d, false);
      } else if (copy != null) {
        const d = await productApi.productDetail({ id: copy });
        if (seq !== loadSeq) return;
        fillFrom(d, true);
      } else {
        Object.assign(formModel, emptyForm());
        editingVersion.value = null;
        baseline = null;
        warningEnabled.value = false;
      }
      if (seq !== loadSeq) return;
      markClean();
    } catch (err) {
      if (seq !== loadSeq) return;
      // 详情取不回来时不能把上一单的内容留在表单里（editingId 已指向新单，保存会写错对象）；
      // 清空并标干净，避免守卫把一次加载失败当成"未保存的修改"
      Object.assign(formModel, emptyForm());
      editingVersion.value = null;
      baseline = null;
      warningEnabled.value = false;
      markClean();
      if (!(err instanceof RequestError)) throw err;
    }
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

  /**
   * 「取消」= 真放弃（2026-11-04 商品域审查）：清空表单与版本令牌，并重记干净态。
   * 不这么做时，取消后从列表再点「新增/修改」会因 tabKey 相同、fullPath 相同而跳过守卫与
   * 重装载，直接看到上一单的草稿。
   * 清空后通过 needsReload 在组件重新激活时重载——否则同一 tab 原位回到编辑页会拿着空表单。
   */
  let needsReload = false;
  function discardDraft() {
    Object.assign(formModel, emptyForm());
    editingVersion.value = null;
    baseline = null;
    warningEnabled.value = false;
    formRef.value?.restoreValidation();
    markClean();
    needsReload = true;
  }
  onActivated(() => {
    if (!needsReload) return;
    needsReload = false;
    void loadFor();
  });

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
      purchasePrice: values.purchasePrice || null,
      minStock: warningEnabled.value ? values.minStock || null : null,
      maxStock: warningEnabled.value ? values.maxStock || null : null,
      status: values.status,
      remark: values.remark.trim() || null,
    };
  }

  function createPayload(values: ProductFormValues) {
    const { status: _status, ...base } = buildBase(values);
    void _status;
    return {
      ...base,
      initialQty: values.initialQty || undefined,
    };
  }

  /**
   * 编辑态提交体：id 与 version 令牌同源（2026-10-31 乐观锁，与品牌/单位/分类同口径）。
   * 令牌由 loadFor 装载详情时取走；submit 开头已保证存在，防重弹窗也只能从 submit 进入。
   */
  /** 相等判定：别名是数组，逐项比；其余都是标量（金额/数量以 canonical 文本形态比） */
  function sameValue(a: unknown, b: unknown): boolean {
    if (Array.isArray(a) || Array.isArray(b)) {
      const x = Array.isArray(a) ? a : [];
      const y = Array.isArray(b) ? b : [];
      return x.length === y.length && x.every((v, i) => v === y[i]);
    }
    return a === b;
  }

  /**
   * 编辑态提交体 = 真差量（2026-11-06）：id/version 之外只放"装载快照之后真正变过的字段"。
   * 未变字段不出现在 body 里（契约 `undefined` = 不改），服务端就不会拿旧值把别人刚改的字段覆盖回去——
   * 这也是「保留我的修改」只重取 version 仍安全的前提（backend.md §12.1）。
   * 返回 null = 一个字段都没改：连请求都不该发（空保存也不该涨版本）。
   */
  function editPayload(values: ProductFormValues): ProductUpdateDto | null {
    const full = buildBase(values);
    const body: Record<string, unknown> = {};
    if (baseline == null) {
      Object.assign(body, full);
    } else {
      for (const key of Object.keys(full) as (keyof ProductSaveDto)[]) {
        if (!sameValue(full[key], baseline[key])) body[key] = full[key];
      }
    }
    if (Object.keys(body).length === 0) return null;
    return {
      id: editingId.value!,
      version: editingVersion.value!,
      ...body,
    } as ProductUpdateDto;
  }

  const { mutateAsync: saveAsync, isPending: saving } = useMutation({
    mutationFn: async ({ values, patch }: { values: ProductFormValues; patch: ProductUpdateDto | null }) => {
      if (editingId.value == null) {
        return productApi.productCreate(createPayload(values), {
          // 失败呈现由本页接管（弹窗）：必须在请求前声明，否则拦截器的 toast 先弹、弹窗又弹一遍
          presentFailure: presentSubmitFailure,
        });
      }
      const saved = await productApi.productUpdate(patch!, {
        presentFailure: presentSubmitFailure,
      });
      // 令牌回填：保存成功即换来新版本，同一页面连按保存才不会把第二次判成"他人已修改"
      editingVersion.value = saved.version;
      return saved;
    },
  });

  /** 保存成功后的收尾：刷新列表缓存 → 跳列表 / 重置继续录入 */
  async function afterSaved(mode: 'save' | 'saveAndNew') {
    toastSuccess('保存成功');
    // 保存会动「库存侧读到的联表列」：建档写期初库存（initialQty>0 还有 INIT 流水）；编辑换单位不落库存行，
    // 但库存列表/汇总联表读的是 products 的 unit 列，换单位后单位名会变，同属库存侧读取面。
    // 库存页/汇总页 keep-alive 页签读了这份数据，前缀必须一起失效（坑 135：按"谁读了数据"列全，
    // 不是只失效自己那张表）。非激活页签的查询只被标脏（默认 refetchType='active'），不多花请求。
    invalidateProductGraph(queryClient);
    if (mode === 'saveAndNew') {
      Object.assign(formModel, emptyForm());
      warningEnabled.value = false;
      baseline = null;
      formRef.value?.restoreValidation();
      markClean();
    } else {
      // 保存成功后表单值不再是「装载快照」：不重记干净态就会在下次进入另一件商品的编辑页时
      // 弹「放弃未保存的修改？」。必须在跳转前重记（守卫在导航时同步读 isDirty）。
      // baseline 同步刷新：同页签再次编辑同一商品不重装载（loadedRouteKey 命中），陈旧
      // baseline 会让差量重发旧值、量纲确认拿错"原单位"。
      baseline = buildBase(formModel);
      markClean();
      opts.onSavedToList();
    }
  }

  /**
   * 版本冲突引导（2026-11-04）：编辑保存是「装载时取到的 version」做 CAS 比对，期间有人改过就整单不写。
   * 两条出路都必须真的换状态，否则用户按同一份旧令牌再点保存只会再撞一次：
   * 「保留我的修改」只重取 version（表单内容一个字不动，下一次保存即生效）；
   * 「重新加载最新数据」走 loadFor() 整体覆盖（等于放弃本次编辑）。
   */
  function showVersionConflict(): boolean {
    const id = editingId.value;
    // 没有 id 就无从取新令牌（建档路径不该出这个码）：返回 false 交回拦截器 toast，
    // 绝不能"什么都没弹"地吞掉一次失败
    if (id == null) return false;
    dialog.warning({
      title: '这件商品刚被其他人改过',
      content:
        '为避免覆盖他人的改动，本次修改没有保存。你可以保留当前填写的内容、用最新版本号重新保存；也可以放弃本次修改、重新加载最新档案。',
      positiveText: '保留我的修改',
      negativeText: '重新加载最新数据',
      onPositiveClick: async () => {
        try {
          const latest = await productApi.productDetail({ id });
          editingVersion.value = latest.version;
          toastWarning('已取到最新版本号，请再点一次保存');
        } catch {
          // 连详情都读不回来（商品已被删/连接断了）：别把令牌改成来路不明的值，
          // 保持原样并明说「没保存」，用户刷新后能自行核对
          toastWarning('没能取到最新版本，本次修改仍未保存，请刷新页面后重试');
        }
      },
      onNegativeClick: () => {
        // 已经确认「服务端在别处改过」：列表里的那一行同样是旧的，一起标脏（坑 135 同口径）
        void queryClient.invalidateQueries({ queryKey: ['product'] });
        void loadFor();
      },
    });
    return true;
  }

  /**
   * 提交失败的呈现（frontend.md「唯一弹点」，2026-11-03）：本页的失败用弹窗/警告，而不是拦截器的 toast。
   * 它作为 `presentFailure` 挂在请求配置上，由拦截器在响应到达时调用——返回 true 表示「已呈现，别再 toast」。
   *
   * 返回 false = 本页不接管这个错（例如契约新增的错误码还没写分支），交回拦截器 toast：
   * 漏写分支的后果必须是「多一句提示」，绝不能是静默失败。
   */
  function presentSubmitFailure(err: RequestError): boolean {
    // 乐观锁令牌陈旧（2026-11-04 审查）：走拦截器 toast 的话，令牌留在旧值上——再点保存必然撞同一个冲突，
    // 唯一出路是刷新页面（丢掉刚敲的内容）。这里必须换掉状态：要么只换令牌保住内容，要么放弃内容。
    if (err.code === ERR.PRODUCT.VERSION_CONFLICT) return showVersionConflict();
    return false;
  }

  /**
   * 提交：校验 → 保存（唯一键冲突由请求层统一提示）。
   * mode = 'save'（跳回列表）| 'saveAndNew'（重置表单继续录入，仅新建态）。
   */
  async function submit(mode: 'save' | 'saveAndNew') {
    if (saving.value) return;
    // 编辑态必须有版本令牌（详情还没装载成功就点保存的路径）：没令牌的写等于静默关掉乐观锁
    if (editingId.value != null && editingVersion.value == null) {
      toastWarning('商品版本信息缺失，请刷新页面后重试');
      return;
    }
    if (formModel.aliases.length > PRODUCT_ALIASES_MAX) {
      toastWarning(`别名最多 ${PRODUCT_ALIASES_MAX} 个`);
      return;
    }
    try {
      await formRef.value?.validate();
    } catch {
      return;
    }
    const values: ProductFormValues = { ...formModel, aliases: [...formModel.aliases] };
    // 真差量（2026-11-06）：一个字段都没改就不发请求——空保存不涨版本、不写「改前=改后」审计
    const patch = editingId.value == null ? null : editPayload(values);
    if (editingId.value != null && patch == null) {
      toastSuccess('没有需要保存的改动');
      return;
    }
    if (editingId.value != null && needsDimensionConfirm()) {
      confirmDimensionChange(() => doSave(mode));
      return;
    }
    await doSave(mode);
  }

  function needsDimensionConfirm(): boolean {
    if (baseline == null) return false;
    return formModel.unitId !== baseline.unitId;
  }

  function unitLabelOf(id: string | null, fallback: string): string {
    return unitOptions.value.find((u) => u.value === id)?.label ?? fallback;
  }

  function dimensionConfirmLines(): string[] {
    const unitLabel = unitLabelOf(formModel.unitId, '（新单位）');
    const lines: Array<[string, string]> = [];
    if (formModel.salePrice !== '') lines.push(['销售价', `${formModel.salePrice} / ${unitLabel}`]);
    if (formModel.purchasePrice !== '') lines.push(['进货价', `${formModel.purchasePrice} / ${unitLabel}`]);
    if (warningEnabled.value && formModel.minStock !== '') lines.push(['补货线', `${formModel.minStock} / ${unitLabel}`]);
    if (warningEnabled.value && formModel.maxStock !== '') lines.push(['压货线', `${formModel.maxStock} / ${unitLabel}`]);
    return lines.map(([label, value]) => `${label}：${value}`);
  }

  function confirmDimensionChange(proceed: () => Promise<void>) {
    const lines = dimensionConfirmLines();
    const fromLabel = unitLabelOf(baseline?.unitId ?? null, '原单位');
    const toLabel = unitLabelOf(formModel.unitId, '新单位');
    dialog.warning({
      title: '单位已变更，请确认量纲',
      content: () =>
        h('div', { class: 'flex flex-col gap-2 text-sm leading-relaxed' }, [
          h('div', `主单位由「${fromLabel}」改为「${toLabel}」。`),
          ...(lines.length > 0
            ? [
                h('div', '以下数字不会自动换算，保存后将按新单位理解：'),
                h(
                  'div',
                  { class: 'text-faint' },
                  lines.map((l) => h('div', l)),
                ),
                h('div', '若计量口径已变，请返回修改这几个数字；确认按原数字无误则继续保存。'),
              ]
            : [h('div', '价格与库存上下限为空，无需换算。确认继续保存。')]),
        ]),
      positiveText: '确认保存',
      negativeText: '返回修改',
      onPositiveClick: async () => {
        await proceed();
      },
    });
  }

  async function doSave(mode: 'save' | 'saveAndNew') {
    const values: ProductFormValues = { ...formModel, aliases: [...formModel.aliases] };
    const patch = editingId.value == null ? null : editPayload(values);
    try {
      await saveAsync({ values, patch });
    } catch (err) {
      // 失败呈现已由拦截器交给 presentSubmitFailure（弹窗/警告）：这里不再弹任何东西，
      // 否则同一次失败会 toast + 弹窗各一遍（frontend.md「唯一弹点」）。
      // 非 RequestError 属于编程错误，照旧上抛给全局兜底，别在这里吞掉。
      if (err instanceof RequestError) return;
      throw err;
    }
    await afterSaved(mode);
  }

  // 编码（2026-10-31 "留空即自动"）：新建留空 = 服务端分配流水号，故新建态不要求必填；
  // 编辑态仍必填——改档不许把编码丢空（契约里 update 的 code 也是必填）
  const codeRules = computed<FormItemRule[]>(() =>
    isCreate.value ? [] : [{ required: true, message: '请输入商品编码', trigger: 'blur' }],
  );
  const nameRule: FormItemRule = { required: true, message: '请输入商品名称', trigger: 'blur' };
  // id 是字符串（85fdaa90 起 wire 层统一），required 默认的 string 校验即可；
  // 坑㉗ 时代的 type: 'number' 在 id 改字符串后会把合法值判"未填"，新建商品被「请选择单位」挡死
  const unitRule: FormItemRule = {
    required: true,
    message: '请选择单位',
    trigger: 'change',
  };
  const salePriceRule: FormItemRule = { required: true, message: '请输入销售价', trigger: 'blur' };
  const maxStockRule: FormItemRule = {
    trigger: 'blur',
    message: STOCK_RANGE_MESSAGE_TEXT,
    validator: () => {
      if (!warningEnabled.value) return true;
      const min = formModel.minStock.trim() || null;
      const max = formModel.maxStock.trim() || null;
      if (min == null || max == null) return true;
      try {
        return !isStockRangeReversed(min, max);
      } catch {
        return true;
      }
    },
  };

  return {
    isCreate,
    formRef,
    formModel,
    warningEnabled,
    isDirty,
    discardDraft,
    saving,
    unitOptions,
    unitsLoading,
    brandOptions,
    brandsLoading,
    codeRules,
    nameRule,
    unitRule,
    salePriceRule,
    maxStockRule,
    submit,
  };
}
