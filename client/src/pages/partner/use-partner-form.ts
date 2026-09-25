import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { FormInst, FormItemRule } from 'naive-ui';
import type { CustomerSaveDto, SupplierSaveDto } from '@butler/api-contracts';
import { partnerApi } from '@/api/partner';
import { toastSuccess } from '@/api/toast';

/** 往来单位表单值（除名称外全部可空，见 REQUIREMENTS 5.7 customers/suppliers 表） */
export interface PartnerFormValues {
  name: string;
  contact: string;
  phone: string;
  address: string;
  /** 客户专属 */
  email: string;
  wechat: string;
  taxNo: string;
  bankName: string;
  bankAccount: string;
  openingBalance: string;
  /** 客户专属：信用额度（空 = 不限） */
  creditLimit: string;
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
  openingBalance: '',
  creditLimit: '',
  remark: '',
});

/**
 * 客户/供应商表单逻辑（新建/编辑两态，形态由路由 meta.kind 决定，与商品表单同模式）：
 * 编辑经 detail 端点装载；提交按 kind 走各自 create/update；
 * "保存并新增"重置表单继续录入（仅新建态）。
 */
export function usePartnerForm(opts: { onSavedToList: () => void }) {
  const route = useRoute();
  const queryClient = useQueryClient();
  // meta.kind 由路由表静态声明（CustomerCreate/CustomerEdit/SupplierCreate/SupplierEdit 四条路由）
  const kind = route.meta.kind ?? 'customer';
  const isCustomer = kind === 'customer';
  const entityLabel = isCustomer ? '客户' : '供应商';
  /** 口语化标签（2026-09-15 由"期初应收/应付"改称）；两类同叫"初始欠款"，方向靠提示语区分 */
  const balanceLabel = '初始欠款';
  const balanceHelp = isCustomer
    ? '开始用软件前，该客户已经欠你的货款；填负数表示已多收（如预收定金）'
    : '开始用软件前，你已经欠该供应商的货款；填负数表示已预付货款';

  /** 编辑态 id；null = 新建 */
  const editingId = route.params.id ? Number(route.params.id) : null;

  const formRef = ref<FormInst | null>(null);
  const formModel = reactive<PartnerFormValues>(emptyForm());

  /** 详情 → 表单（客户税号/银行字段仅客户详情有，供应商回空串） */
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
    openingBalance: string;
    creditLimit?: string | null;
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
    formModel.openingBalance = d.openingBalance;
    formModel.creditLimit = d.creditLimit ?? '';
    formModel.remark = d.remark ?? '';
  }

  // 初始装载：编辑拉详情回填
  if (editingId != null) {
    if (isCustomer) {
      void partnerApi.customerDetail({ id: editingId }).then(fillFrom);
    } else {
      void partnerApi.supplierDetail({ id: editingId }).then(fillFrom);
    }
  }

  /** 表单值 → 契约保存体（新建/编辑共用，防字段漂移）；税号/银行仅客户有 */
  function buildSave(values: PartnerFormValues): CustomerSaveDto | SupplierSaveDto {
    const base = {
      name: values.name.trim(),
      contact: values.contact.trim() || null,
      phone: values.phone.trim() || null,
      address: values.address.trim() || null,
      email: values.email.trim() || null,
      wechat: values.wechat.trim() || null,
      openingBalance: values.openingBalance || '0',
      remark: values.remark.trim() || null,
    };
    return isCustomer
      ? {
          ...base,
          taxNo: values.taxNo.trim() || null,
          bankName: values.bankName.trim() || null,
          bankAccount: values.bankAccount.trim() || null,
          creditLimit: values.creditLimit.trim() || null,
        }
      : base;
  }

  const { mutateAsync: saveAsync, isPending: saving } = useMutation({
    mutationFn: (values: PartnerFormValues) =>
      editingId != null
        ? isCustomer
          ? partnerApi.customerUpdate({ id: editingId, ...(buildSave(values) as CustomerSaveDto) })
          : partnerApi.supplierUpdate({ id: editingId, ...(buildSave(values) as SupplierSaveDto) })
        : isCustomer
          ? partnerApi.customerCreate(buildSave(values) as CustomerSaveDto)
          : partnerApi.supplierCreate(buildSave(values) as SupplierSaveDto),
  });

  /** 保存成功后的收尾：刷新列表缓存 → 跳列表 / 重置继续录入 */
  async function afterSaved(mode: 'save' | 'saveAndNew') {
    toastSuccess('保存成功');
    void queryClient.invalidateQueries({ queryKey: ['partner', kind] });
    if (mode === 'saveAndNew') {
      Object.assign(formModel, emptyForm());
      formRef.value?.restoreValidation();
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
    isCustomer,
    isCreate: editingId == null,
    entityLabel,
    balanceLabel,
    balanceHelp,
    formRef,
    formModel,
    saving,
    nameRule,
    submit,
  };
}
