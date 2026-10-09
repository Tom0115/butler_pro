import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { FormInst, FormItemRule } from 'naive-ui';
import type { CustomerSaveDto } from '@butler/api-contracts';
import { partnerApi } from '@/api/partner';
import { toastSuccess } from '@/api/toast';

/** 客户表单值（除名称外全部可空，见 REQUIREMENTS 5.7 customers 表）
 *  2026-10-04 精简：初始欠款/信用额度随资金域退役；供应商形态随采购域退役。 */
export interface PartnerFormValues {
  name: string;
  contact: string;
  phone: string;
  address: string;
  email: string;
  wechat: string;
  taxNo: string;
  bankName: string;
  bankAccount: string;
  remark: string;
}

const emptyForm = (): PartnerFormValues => ({
  name: '',
  contact: '',
  phone: '',
  address: '',
  email: '',
  wechat: '',
  taxNo: '',
  bankName: '',
  bankAccount: '',
  remark: '',
});

/**
 * 客户表单逻辑（新建/编辑两态，与商品表单同模式）：
 * 编辑经 detail 端点装载；提交走 create/update；"保存并新增"重置表单继续录入（仅新建态）。
 */
export function usePartnerForm(opts: { onSavedToList: () => void }) {
  const route = useRoute();
  const queryClient = useQueryClient();
  const entityLabel = '客户';

  /** 编辑态 id（ref：tabKey 单实例下路由参数变化重装载，2026-10-09）；null = 新建 */
  const editingId = ref<number | null>(route.params.id ? Number(route.params.id) : null);

  const formRef = ref<FormInst | null>(null);
  const formModel = reactive<PartnerFormValues>(emptyForm());

  // ---- 脏判定（换单守卫用）：装载/保存成功后的表单快照，偏离即未保存 ----
  let cleanSnapshot = '';
  function markClean() {
    cleanSnapshot = JSON.stringify({ ...formModel });
  }
  function isDirty(): boolean {
    return JSON.stringify({ ...formModel }) !== cleanSnapshot;
  }

  /** 详情 → 表单 */
  function fillFrom(d: {
    name: string;
    contact: string | null;
    phone: string | null;
    address: string | null;
    email?: string | null;
    wechat?: string | null;
    taxNo?: string | null;
    bankName?: string | null;
    bankAccount?: string | null;
    remark: string | null;
  }) {
    formModel.name = d.name;
    formModel.contact = d.contact ?? '';
    formModel.phone = d.phone ?? '';
    formModel.address = d.address ?? '';
    formModel.email = d.email ?? '';
    formModel.wechat = d.wechat ?? '';
    formModel.taxNo = d.taxNo ?? '';
    formModel.bankName = d.bankName ?? '';
    formModel.bankAccount = d.bankAccount ?? '';
    formModel.remark = d.remark ?? '';
  }

  // 装载（tabKey 单实例换单重入，2026-10-09）：编辑拉详情回填；纯新建回空白表单
  async function loadFor() {
    const id = route.params.id ? Number(route.params.id) : null;
    editingId.value = id;
    if (id != null) {
      fillFrom(await partnerApi.customerDetail({ id }));
    } else {
      Object.assign(formModel, emptyForm());
    }
    markClean();
  }

  void loadFor();
  // 失活导航（离开本表单去别页）不触发重装载——现场保留；回签键恢复不重灌；真换单才重装载
  let loadedRouteKey = `${String(route.name)}|${String(route.params.id ?? '')}`;
  watch(
    () => [route.name, route.params.id] as const,
    ([name, id]) => {
      if (name !== 'CustomerCreate' && name !== 'CustomerEdit') return;
      const key = `${String(name)}|${String(id ?? '')}`;
      if (key === loadedRouteKey) return;
      loadedRouteKey = key;
      void loadFor();
    },
  );

  /** 表单值 → 契约保存体（新建/编辑共用，防字段漂移） */
  function buildSave(values: PartnerFormValues): CustomerSaveDto {
    return {
      name: values.name.trim(),
      contact: values.contact.trim() || null,
      phone: values.phone.trim() || null,
      address: values.address.trim() || null,
      email: values.email.trim() || null,
      wechat: values.wechat.trim() || null,
      taxNo: values.taxNo.trim() || null,
      bankName: values.bankName.trim() || null,
      bankAccount: values.bankAccount.trim() || null,
      remark: values.remark.trim() || null,
    };
  }

  const { mutateAsync: saveAsync, isPending: saving } = useMutation({
    mutationFn: (values: PartnerFormValues) =>
      editingId.value != null
        ? partnerApi.customerUpdate({ id: editingId.value, ...buildSave(values) })
        : partnerApi.customerCreate(buildSave(values)),
  });

  /** 保存成功后的收尾：刷新列表缓存 → 跳列表 / 重置继续录入 */
  async function afterSaved(mode: 'save' | 'saveAndNew') {
    toastSuccess('保存成功');
    void queryClient.invalidateQueries({ queryKey: ['partner', 'customer'] });
    if (mode === 'saveAndNew') {
      Object.assign(formModel, emptyForm());
      formRef.value?.restoreValidation();
      markClean();
    } else {
      opts.onSavedToList();
    }
  }

  /** 提交：校验 → 保存（其余错误已由拦截器 toast） */
  async function submit(mode: 'save' | 'saveAndNew') {
    try {
      await formRef.value?.validate();
    } catch {
      return;
    }
    try {
      await saveAsync({ ...formModel });
    } catch {
      return;
    }
    await afterSaved(mode);
  }

  const nameRule: FormItemRule = {
    required: true,
    message: `请输入${entityLabel}名称`,
    trigger: 'blur',
  };

  return {
    isCreate: computed(() => editingId.value == null),
    entityLabel,
    formRef,
    formModel,
    isDirty,
    saving,
    nameRule,
    submit,
  };
}
