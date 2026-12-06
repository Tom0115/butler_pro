import {
  CUSTOMER_STATUS,
  CUSTOMER_UPDATE_FIELDS,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  normalizeForDup,
  type CustomerDto,
  type CustomerListQuery,
  type CustomerSaveDto,
  type CustomerUpdateDto,
  type ErrorCode,
} from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import type { CasDomain, CasPatch } from '../../common/crud/cas.js';
import { casAuditDetail } from '../../common/crud/audit-detail.js';
import { changedFields } from '../../common/crud/changed-fields.js';
import { formatDateTime } from '../../common/utils/date.js';
import { disabledMessage } from '../../common/utils/disabled-message.js';
import { toWireId } from '../../common/utils/wire-id.js';
import type {
  OperationLogActor,
  OperationLogEntry,
} from '../../common/logger/operation-log.js';
import {
  buildCustomerSearchText,
} from './customer-search-text.js';
import type { ProductSearchPhase, ProductSearchPlan } from '../product/item/product-search.js';

export type CustomerUpdateField = (typeof CUSTOMER_UPDATE_FIELDS)[number];

export const CUSTOMER_ROW_SELECT = {
  id: true,
  name: true,
  status: true,
  contact: true,
  phone: true,
  address: true,
  email: true,
  wechat: true,
  taxNo: true,
  bankName: true,
  bankAccount: true,
  remark: true,
  createdAt: true,
  version: true,
} satisfies Prisma.CustomerSelect;

export type CustomerRow = Prisma.CustomerGetPayload<{ select: typeof CUSTOMER_ROW_SELECT }>;

export const CUSTOMER_NOT_FOUND = {
  code: ERR.CUSTOMER.NOT_FOUND,
  message: '客户不存在或已被删除',
} as const;

export const CUSTOMER_CAS: CasDomain = {
  domain: 'customer',
  notFound: CUSTOMER_NOT_FOUND,
  conflict: {
    code: ERR.CUSTOMER.VERSION_CONFLICT,
    message: '该客户已被修改，请重新加载后再试',
  },
};

export const CUSTOMER_DUP_CREATE = {
  code: ERR.CUSTOMER.EXISTS,
  message: '客户名称已存在（含已停用客户）。请换一个名称，或到客户管理启用同名客户',
} as const;

export const CUSTOMER_DUP_UPDATE = {
  code: ERR.CUSTOMER.EXISTS,
  message: '客户名称已存在（含已停用客户）。请换一个名称，或到客户管理核对同名客户',
} as const;

export const CUSTOMER_IN_USE_MESSAGE = (reason: string) =>
  `该客户${reason}，无法删除；可改为停用（历史单据会保留）`;

export const CUSTOMER_DELETE_RACE_MESSAGE = '该客户刚产生关联单据，本次未删除，请刷新后重试';

export const CUSTOMER_BATCH_DELETE_RACE_MESSAGE = '删除时该客户刚产生关联单据，本次删除未生效，请刷新后重试';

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

export function toCustomerCreateData(dto: CustomerSaveDto) {
  const data = {
    name: dto.name,
    status: CUSTOMER_STATUS.ENABLED,
    contact: dto.contact ?? null,
    phone: dto.phone ?? null,
    address: dto.address ?? null,
    email: dto.email ?? null,
    wechat: dto.wechat ?? null,
    taxNo: dto.taxNo ?? null,
    bankName: dto.bankName ?? null,
    bankAccount: dto.bankAccount ?? null,
    remark: dto.remark ?? null,
  };
  return { ...data, ...customerDerivedColumns(data) };
}

export type CustomerDtoSource = {
  id: bigint;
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
  createdAt: Date;
  version: number;
};

export function toCustomerDto(r: CustomerDtoSource): CustomerDto {
  return {
    id: toWireId(r.id),
    name: r.name,
    status: r.status as CustomerDto['status'],
    contact: r.contact,
    phone: r.phone,
    address: r.address,
    email: r.email,
    wechat: r.wechat,
    taxNo: r.taxNo,
    bankName: r.bankName,
    bankAccount: r.bankAccount,
    remark: r.remark,
    createdAt: formatDateTime(r.createdAt),
    version: r.version,
  };
}

export function customerAuditSnapshot(row: {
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
}): Record<string, unknown> {
  return {
    name: row.name,
    status: row.status,
    contact: row.contact,
    phone: row.phone,
    address: row.address,
    email: row.email,
    wechat: row.wechat,
    taxNo: row.taxNo,
    bankName: row.bankName,
    bankAccount: row.bankAccount,
    remark: row.remark,
  };
}

export function customerCreateLogEntry(
  operator: OperationLogActor,
  created: CustomerRow,
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.CUSTOMER,
    action: LOG_ACTIONS.CUSTOMER_CREATE,
    targetId: created.id,
    targetDesc: `客户 ${created.name}`,
    detail: { snapshot: customerAuditSnapshot(created) },
  };
}

export function customerUpdateLogEntry(
  operator: OperationLogActor,
  before: CustomerUpdateBefore,
  row: CustomerRow,
  changedFields: readonly string[],
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.CUSTOMER,
    action: LOG_ACTIONS.CUSTOMER_UPDATE,
    targetId: row.id,
    targetDesc: `客户 ${row.name}`,
    detail: casAuditDetail(before, row, changedFields),
  };
}

export function customerEnsureLogEntry(
  operator: OperationLogActor,
  created: CustomerRow,
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.CUSTOMER,
    action: LOG_ACTIONS.CUSTOMER_ENSURE,
    targetId: created.id,
    targetDesc: `客户 ${created.name}（随手建）`,
    detail: { snapshot: customerAuditSnapshot(created) },
  };
}

export type CustomerSearchPhaseOutcome = { phase: ProductSearchPhase; total: number };

export type CustomerNameRow = { id: bigint; name: string; status: string };

export function customerListConditions(query: CustomerListQuery): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (query.status) conditions.push(Prisma.sql`status::text = ${query.status}`);
  return conditions;
}

export type CustomerEnsureConflict = {
  code: ErrorCode;
  message: string;
  details: { reason: string; existing: { id: string; name: string; status: string } };
};

export function classifyCustomerEnsureStatus(row: CustomerNameRow): CustomerEnsureConflict | null {
  if (row.status !== CUSTOMER_STATUS.DISABLED) return null;
  return {
    code: ERR.CUSTOMER.DISABLED,
    message: disabledMessage('客户', row.name),
    details: {
      reason: 'archive_disabled_conflict',
      existing: { id: toWireId(row.id), name: row.name, status: row.status },
    },
  };
}

export function nextCustomerSearchPhase(
  plan: ProductSearchPlan,
  executed: readonly CustomerSearchPhaseOutcome[],
): ProductSearchPhase | null {
  const totals = new Map<ProductSearchPhase, number>(executed.map((e) => [e.phase, e.total]));
  const precise = totals.get('precise');
  const fallback = totals.get('fallback');
  if (plan.phrases.length > 0 && precise === undefined) return 'precise';
  if (precise !== undefined && (precise > 0 || plan.words.length === 0)) return null;
  if (fallback === undefined) return 'fallback';
  if (fallback > 0 || plan.looseWords == null) return null;
  if (!totals.has('fallback-split')) return 'fallback-split';
  return null;
}
