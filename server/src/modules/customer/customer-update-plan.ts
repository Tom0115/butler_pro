import { CUSTOMER_UPDATE_FIELDS, normalizeForDup } from '@butler/api-contracts';
import type { CustomerUpdateDto } from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { type CasPatch } from '../../common/crud/cas.js';
import { changedFields } from '../../common/crud/changed-fields.js';
import { buildCustomerSearchText } from './customer-search-text.js';

export type CustomerUpdateField = (typeof CUSTOMER_UPDATE_FIELDS)[number];

export type CustomerUpdateBefore = {
  name: string;
  status: string;
  contact: string | null;
  phone: string | null;
  address: string | null;
  email: string | null;
  wechat: string | null;
  taxNo: string | null;
  bankName: string | null;
  bankAccount: string | null;
  remark: string | null;
};

export type CustomerUpdatePlan = {
  patch: CasPatch<Prisma.CustomerUpdateManyMutationInput>;
  changedFields: CustomerUpdateField[];
};

export function customerDerivedColumns(parts: {
  name: string;
  contact: string | null;
  phone: string | null;
}): { nameNorm: string; searchText: string } {
  return {
    nameNorm: normalizeForDup(parts.name),
    searchText: buildCustomerSearchText(parts),
  };
}

export function planCustomerUpdate(
  dto: CustomerUpdateDto,
  before: CustomerUpdateBefore,
): CustomerUpdatePlan {
  const changedSet = changedFields(CUSTOMER_UPDATE_FIELDS, dto, before);
  const patch: CasPatch<Prisma.CustomerUpdateManyMutationInput> = {};
  const name = dto.name;
  if (name !== undefined && changedSet.has('name')) patch.name = name;
  const contact = dto.contact;
  if (contact !== undefined && changedSet.has('contact')) patch.contact = contact;
  const phone = dto.phone;
  if (phone !== undefined && changedSet.has('phone')) patch.phone = phone;
  if (dto.address !== undefined && changedSet.has('address')) patch.address = dto.address;
  if (dto.email !== undefined && changedSet.has('email')) patch.email = dto.email;
  if (dto.wechat !== undefined && changedSet.has('wechat')) patch.wechat = dto.wechat;
  if (dto.taxNo !== undefined && changedSet.has('taxNo')) patch.taxNo = dto.taxNo;
  if (dto.bankName !== undefined && changedSet.has('bankName')) patch.bankName = dto.bankName;
  if (dto.bankAccount !== undefined && changedSet.has('bankAccount')) {
    patch.bankAccount = dto.bankAccount;
  }
  if (dto.remark !== undefined && changedSet.has('remark')) patch.remark = dto.remark;
  if (dto.status !== undefined && changedSet.has('status')) patch.status = dto.status;
  if (changedSet.has('name') || changedSet.has('contact') || changedSet.has('phone')) {
    const derived = customerDerivedColumns({
      name: name !== undefined ? name : before.name,
      contact: contact !== undefined ? contact : before.contact,
      phone: phone !== undefined ? phone : before.phone,
    });
    if (changedSet.has('name')) patch.nameNorm = derived.nameNorm;
    patch.searchText = derived.searchText;
  }
  return {
    patch,
    changedFields: CUSTOMER_UPDATE_FIELDS.filter((field) => changedSet.has(field)),
  };
}
