import { LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { UserInfoDto } from '@butler/api-contracts';
import type { OperationLogEntry } from '../../common/logger/operation-log.js';
import { toWireId } from '../../common/utils/wire-id.js';

export const LOGIN_AUDIT_REASONS = {
  userMissing: '用户不存在',
  passwordOrDisabled: '密码错误或账号停用',
} as const;

export interface LoginAttempt<U> {
  user: U | null;
  enabled: boolean;
  passwordValid: boolean;
}

export type LoginDecision<U> =
  | { kind: 'ok'; user: U }
  | { kind: 'badCredentials'; auditReason: string };

export function classifyLoginAttempt<U extends { id: bigint }>(
  attempt: LoginAttempt<U>,
): LoginDecision<U> {
  if (attempt.user !== null && attempt.enabled && attempt.passwordValid) {
    return { kind: 'ok', user: attempt.user };
  }
  return {
    kind: 'badCredentials',
    auditReason: attempt.user !== null
      ? LOGIN_AUDIT_REASONS.passwordOrDisabled
      : LOGIN_AUDIT_REASONS.userMissing,
  };
}

export function loginLogEntry(user: { id: bigint; username: string }): OperationLogEntry {
  return {
    userId: user.id,
    username: user.username,
    module: LOG_MODULES.AUTH,
    action: LOG_ACTIONS.LOGIN,
  };
}

export function loginFailedLogEntry(
  username: string,
  userId: bigint | null,
  auditReason: string,
): OperationLogEntry {
  return {
    userId,
    username,
    module: LOG_MODULES.AUTH,
    action: LOG_ACTIONS.LOGIN_FAILED,
    detail: { reason: auditReason },
  };
}

export function changePasswordLogEntry(user: {
  id: bigint;
  username: string;
}): OperationLogEntry {
  return {
    userId: user.id,
    username: user.username,
    module: LOG_MODULES.AUTH,
    action: LOG_ACTIONS.CHANGE_PASSWORD,
    targetId: user.id,
    targetDesc: `用户 ${user.username}`,
  };
}

export function toUserInfo(user: { id: bigint; username: string; name: string }): UserInfoDto {
  return {
    id: toWireId(user.id),
    username: user.username,
    name: user.name,
  };
}
