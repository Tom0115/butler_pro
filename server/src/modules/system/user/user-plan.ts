import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  USER_STATUS,
  type UserDto,
  type UserListQuery,
  type UserStatus,
  type UserUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import type { CasDomain, CasPatch } from '../../../common/crud/cas.js';
import { casAuditDetail } from '../../../common/crud/audit-detail.js';
import { changedFields } from '../../../common/crud/changed-fields.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import type { OperationLogActor, OperationLogEntry } from '../../../common/logger/operation-log.js';

export const USER_UNIQUE = {
  code: ERR.SYSTEM.USERNAME_EXISTS,
  message: '用户名已存在（不区分大小写）',
} as const;

export const USER_GONE = {
  code: ERR.SYSTEM.USER_NOT_FOUND,
  message: '用户不存在或已被删除',
} as const;

export const USER_CONFLICT = {
  code: ERR.SYSTEM.DATA_CONFLICT,
  message: '该账号已被他人修改，请刷新后重试',
} as const;

export const USER_SELF_TOGGLE = {
  code: ERR.SYSTEM.CANNOT_DISABLE_SELF,
  message: '不能停用自己的账号',
} as const;

export const USER_LAST = {
  code: ERR.SYSTEM.LAST_USER,
  message: '这是最后一个启用中的账号，停用后将无人能登录',
} as const;

export const USER_CAS: CasDomain = {
  domain: 'user',
  notFound: USER_GONE,
  conflict: USER_CONFLICT,
};

export const USER_ROW_SELECT = {
  id: true,
  username: true,
  name: true,
  status: true,
  version: true,
  lastLoginAt: true,
  remark: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

export type UserRow = Prisma.UserGetPayload<{ select: typeof USER_ROW_SELECT }>;

export type UserToggleStatusRow = {
  id: bigint;
  username: string;
  name: string;
  status: string;
  version: number;
  lastLoginAt: Date | null;
  remark: string | null;
  createdAt: Date;
};

export type UserListRow = {
  id: bigint | null;
  username: string;
  name: string;
  status: string;
  lastLoginAt: Date | null;
  remark: string | null;
  createdAt: Date;
  total: bigint | number;
};

export function toUserDto(r: {
  id: bigint;
  username: string;
  name: string;
  status: string;
  lastLoginAt: Date | null;
  remark: string | null;
  createdAt: Date;
}): UserDto {
  return {
    id: toWireId(r.id),
    username: r.username,
    name: r.name,
    status: r.status as UserDto['status'],
    lastLoginAt: r.lastLoginAt ? formatDateTime(r.lastLoginAt) : null,
    remark: r.remark,
    createdAt: formatDateTime(r.createdAt),
  };
}

export function userListConditions(query: UserListQuery): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (query.username) conditions.push(Prisma.sql`position(${query.username} in u.username) > 0`);
  if (query.name) conditions.push(Prisma.sql`position(${query.name} in u.name) > 0`);
  if (query.status) conditions.push(Prisma.sql`u.status::text = ${query.status}`);
  return conditions;
}

export const USER_UPDATE_FIELDS = ['name', 'remark'] as const;
export type UserUpdateField = (typeof USER_UPDATE_FIELDS)[number];

export interface UserUpdatePlan {
  patch: CasPatch<Prisma.UserUpdateManyMutationInput>;
  changedFields: UserUpdateField[];
}

export function planUserUpdate(
  dto: UserUpdateDto,
  before: Pick<UserRow, 'name' | 'remark'>,
): UserUpdatePlan {
  const changedSet = changedFields(USER_UPDATE_FIELDS, dto, before);
  const patch: CasPatch<Prisma.UserUpdateManyMutationInput> = {};
  if (dto.name !== undefined && changedSet.has('name')) patch.name = dto.name;
  if (dto.remark !== undefined && changedSet.has('remark')) patch.remark = dto.remark;
  return {
    patch,
    changedFields: USER_UPDATE_FIELDS.filter((field) => changedSet.has(field)),
  };
}

export type UserToggleDecision =
  | { kind: 'notFound' }
  | { kind: 'self' }
  | {
      kind: 'ok';
      currentStatus: UserStatus;
      targetStatus: UserStatus;
      expectedVersion: number;
    };

export function classifyUserToggle(
  before: Pick<UserRow, 'status' | 'version'> | null,
  operatorId: bigint,
  targetId: bigint,
): UserToggleDecision {
  if (operatorId === targetId) return { kind: 'self' };
  if (!before) return { kind: 'notFound' };
  const currentStatus: UserStatus =
    before.status === USER_STATUS.ENABLED ? USER_STATUS.ENABLED : USER_STATUS.DISABLED;
  return {
    kind: 'ok',
    currentStatus,
    targetStatus:
      currentStatus === USER_STATUS.ENABLED ? USER_STATUS.DISABLED : USER_STATUS.ENABLED,
    expectedVersion: before.version,
  };
}

export type UserToggleMissDecision =
  | { kind: 'notFound' }
  | { kind: 'conflict' }
  | { kind: 'lastUser' };

export function classifyUserToggleMiss(
  row: { version: number } | null,
  expectedVersion: number,
): UserToggleMissDecision {
  if (!row) return { kind: 'notFound' };
  if (row.version !== expectedVersion) return { kind: 'conflict' };
  return { kind: 'lastUser' };
}

export function userToggleUpdateSql(args: {
  targetId: bigint;
  expectedVersion: number;
  currentStatus: UserStatus;
  targetStatus: UserStatus;
}): Prisma.Sql {
  return Prisma.sql`
    UPDATE users u
    SET status = ${args.targetStatus}::"UserStatus",
        token_version = token_version + CASE
          WHEN ${args.targetStatus}::"UserStatus" = ${USER_STATUS.DISABLED}::"UserStatus" THEN 1
          ELSE 0
        END,
        version = version + 1
    WHERE u.id = ${args.targetId}
      AND u.version = ${args.expectedVersion}
      AND u.status = ${args.currentStatus}::"UserStatus"
      AND (
        ${args.currentStatus} = ${USER_STATUS.DISABLED}::"UserStatus"
        OR (SELECT count(*) FROM users o WHERE o.status = ${USER_STATUS.ENABLED}::"UserStatus" AND o.id <> u.id) > 0
      )
    RETURNING u.id, u.username, u.name, u.status::text AS status, u.version,
              u.last_login_at AS "lastLoginAt", u.remark, u.created_at AS "createdAt"
  `;
}

export function userCreateLogEntry(
  operator: OperationLogActor,
  created: UserRow,
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.SYSTEM,
    action: LOG_ACTIONS.USER_CREATE,
    targetId: created.id,
    targetDesc: `用户 ${created.username}（${created.name}）`,
    detail: { username: created.username, name: created.name, remark: created.remark },
  };
}

export function userUpdateLogEntry(
  operator: OperationLogActor,
  before: Pick<UserRow, 'name' | 'remark'>,
  row: UserRow,
  changed: readonly string[],
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.SYSTEM,
    action: LOG_ACTIONS.USER_UPDATE,
    targetId: row.id,
    targetDesc: `用户 ${row.username}`,
    detail: casAuditDetail(before, row, changed),
  };
}

export function userResetPasswordLogEntry(
  operator: OperationLogActor,
  row: Pick<UserRow, 'id' | 'username' | 'name'>,
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.SYSTEM,
    action: LOG_ACTIONS.USER_RESET_PASSWORD,
    targetId: row.id,
    targetDesc: `用户 ${row.username}（${row.name}）`,
  };
}

export function userToggleStatusLogEntry(
  operator: OperationLogActor,
  beforeStatus: string,
  row: Pick<UserToggleStatusRow, 'id' | 'username' | 'name' | 'status'>,
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.SYSTEM,
    action: LOG_ACTIONS.USER_TOGGLE_STATUS,
    targetId: row.id,
    targetDesc: `用户 ${row.username}（${row.name}）`,
    detail: { before: beforeStatus, after: row.status },
  };
}
