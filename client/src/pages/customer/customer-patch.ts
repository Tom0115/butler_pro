import { CUSTOMER_SAVE_FIELDS, type CustomerDto, type CustomerSaveDto } from '@butler/api-contracts';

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

export function buildCustomerSave(values: CustomerFormValues): CustomerSaveDto {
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

export function buildCustomerPatch(
  baseline: CustomerDto | null,
  values: CustomerFormValues,
): Partial<CustomerSaveDto> {
  const next = buildCustomerSave(values);
  if (!baseline) return next;
  const patch: Record<string, unknown> = {};
  for (const k of CUSTOMER_SAVE_FIELDS) {
    if (next[k] !== baseline[k]) patch[k] = next[k];
  }
  return patch as Partial<CustomerSaveDto>;
}
