import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { FormInst, FormItemRule } from 'naive-ui';
import { ERR, type CustomerDto, type CustomerSaveDto } from '@butler/api-contracts';
import { customerApi } from '@/api/customer';
import type { RequestError } from '@/api/client';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';

export interface CustomerFormValues {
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

const emptyForm = (): CustomerFormValues => ({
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

const PATCH_FIELDS = [
  'name',
  'contact',
  'phone',
  'address',
  'email',
  'wechat',
  'taxNo',
  'bankName',
  'bankAccount',
  'remark',
] as const;

export function useCustomerForm(opts: { onSavedToList: () => void }) {
  const route = useRoute();
  const queryClient = useQueryClient();
  const entityLabel = '客户';

  const editingId = ref<number | null>(route.params.id ? Number(route.params.id) : null);
  const editingVersion = ref(0);
  const baseline = ref<CustomerDto | null>(null);

  const formRef = ref<FormInst | null>(null);
  const formModel = reactive<CustomerFormValues>(emptyForm());

  let cleanSnapshot = '';
  function markClean() {
    cleanSnapshot = JSON.stringify({ ...formModel });
  }
  function isDirty(): boolean {
    return JSON.stringify({ ...formModel }) !== cleanSnapshot;
  }

  function fillFrom(d: CustomerDto) {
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
    editingVersion.value = d.version;
    baseline.value = { ...d };
  }

  async function loadFor() {
    const id = route.params.id ? Number(route.params.id) : null;
    editingId.value = id;
    if (id != null) {
      fillFrom(await customerApi.customerDetail({ id }));
    } else {
      Object.assign(formModel, emptyForm());
      editingVersion.value = 0;
      baseline.value = null;
    }
    markClean();
  }

  void loadFor();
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

  function buildSave(values: CustomerFormValues): CustomerSaveDto {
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

  function buildPatch(values: CustomerFormValues): Partial<CustomerSaveDto> {
    const b = baseline.value;
    const next = buildSave(values);
    if (!b) return next;
    const patch: Record<string, unknown> = {};
    for (const k of PATCH_FIELDS) {
      if (next[k] !== b[k]) patch[k] = next[k];
    }
    return patch as Partial<CustomerSaveDto>;
  }

  const { mutateAsync: saveAsync, isPending: saving } = useMutation({
    mutationFn: (values: CustomerFormValues) => {
      if (editingId.value != null) {
        return customerApi.customerUpdate(
          { id: editingId.value, version: editingVersion.value, ...buildPatch(values) },
          { presentFailure: (err) => presentSaveFailure(err, values) },
        );
      }
      return customerApi.customerCreate(buildSave(values));
    },
    onSuccess: (saved) => {
      editingVersion.value = saved.version;
    },
  });

  function presentSaveFailure(err: RequestError, values: CustomerFormValues): boolean {
    if (err.code !== ERR.CUSTOMER.VERSION_CONFLICT) return false;
    const id = editingId.value;
    if (id == null) return false;
    const details = err.details as { currentVersion?: unknown } | undefined;
    const currentVersion =
      typeof details?.currentVersion === 'number' ? details.currentVersion : null;
    dialog.warning({
      title: '这个客户刚被其他人改过',
      content:
        '为避免覆盖他人的改动，本次修改没有保存。你可以保留当前填写的内容、用最新版本号重新保存；也可以放弃本次修改、重新加载最新档案。',
      positiveText: '保留我的修改',
      negativeText: '重新加载最新数据',
      onPositiveClick: async () => {
        if (currentVersion == null) {
          toastWarning('没能取到最新版本号，本次修改仍未保存，请刷新页面后重试');
          return;
        }
        editingVersion.value = currentVersion;
        try {
          await saveAsync(values);
        } catch {
          toastWarning('仍未保存成功，请稍后重试');
        }
      },
      onNegativeClick: async () => {
        try {
          const fresh = await customerApi.customerDetail({ id });
          fillFrom(fresh);
          markClean();
          toastWarning('已加载服务端最新内容，请确认后再保存');
        } catch (e) {
          toastWarning(
            (e as RequestError).code === ERR.CUSTOMER.NOT_FOUND
              ? '这个客户已被删除，请返回列表'
              : '没能取到最新内容，请刷新列表后重试',
          );
        }
      },
    });
    return true;
  }

  async function afterSaved(mode: 'save' | 'saveAndNew') {
    toastSuccess('保存成功');
    void queryClient.invalidateQueries({ queryKey: ['customer'] });
    if (mode === 'saveAndNew') {
      Object.assign(formModel, emptyForm());
      formRef.value?.restoreValidation();
      markClean();
    } else {
      opts.onSavedToList();
    }
  }

  async function submit(mode: 'save' | 'saveAndNew') {
    try {
      await formRef.value?.validate();
    } catch {
      return;
    }
    if (editingId.value != null && !isDirty()) {
      toastSuccess('没有需要保存的改动');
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
