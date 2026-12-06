import { Injectable } from '@nestjs/common';
import type {
  UserCreateDto,
  UserDto,
  UserResetPasswordDto,
  UserUpdateDto,
} from '@butler/api-contracts';
import { toDbId } from '../../../common/utils/wire-id.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/db/write-tx.js';
import { casWrite } from '../../../common/crud/cas.js';
import { passwordCrypto } from '../../../common/security/password-crypto.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import type { AuthUser } from '../../../common/security/auth-context.js';
import {
  USER_CAS,
  USER_CONFLICT,
  USER_GONE,
  USER_LAST,
  USER_ROW_SELECT,
  USER_SELF_TOGGLE,
  USER_UNIQUE,
  classifyUserToggle,
  classifyUserToggleMiss,
  planUserUpdate,
  toUserDto,
  userCreateLogEntry,
  userResetPasswordLogEntry,
  userToggleStatusLogEntry,
  userToggleUpdateSql,
  userUpdateLogEntry,
  type UserToggleStatusRow,
} from './user-plan.js';

@Injectable()
export class UserService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async create(dto: UserCreateDto, operator: AuthUser): Promise<UserDto> {
    const passwordHash = await passwordCrypto.hash(dto.password);
    const created = await withWriteTx(
      this.prisma,
      { unique: USER_UNIQUE, context: 'userCreate' },
      async (tx) => {
        const row = await tx.user.create({
          data: { username: dto.username, passwordHash, name: dto.name, remark: dto.remark },
          select: USER_ROW_SELECT,
        });
        await this.opLog.log(userCreateLogEntry(operator, row), { tx });
        return row;
      },
    );
    return toUserDto(created);
  }

  async update(dto: UserUpdateDto, operator: AuthUser): Promise<UserDto> {
    const id = toDbId(dto.id);
    const row = await withWriteTx(this.prisma, { context: 'userUpdate' }, async (tx) => {
      const before = await tx.user.findUnique({ where: { id }, select: USER_ROW_SELECT });
      if (!before) throw new BizException(USER_GONE.code, USER_GONE.message);
      const plan = planUserUpdate(dto, before);
      if (plan.changedFields.length === 0) return before;
      const updated = await casWrite({
        domain: USER_CAS,
        expectedVersion: before.version,
        execute: () =>
          tx.user.updateManyAndReturn({
            where: { id, version: before.version },
            data: { ...plan.patch, version: { increment: 1 } },
            select: USER_ROW_SELECT,
          }),
        reloadVersion: () => tx.user.findUnique({ where: { id }, select: { version: true } }),
      });
      await this.opLog.log(userUpdateLogEntry(operator, before, updated, plan.changedFields), { tx });
      return updated;
    });
    return toUserDto(row);
  }

  async resetPassword(dto: UserResetPasswordDto, operator: AuthUser): Promise<{ success: true }> {
    const passwordHash = await passwordCrypto.hash(dto.newPassword);
    await withWriteTx(this.prisma, { context: 'userResetPassword' }, async (tx) => {
      const before = await tx.user.findUnique({
        where: { id: toDbId(dto.id) },
        select: USER_ROW_SELECT,
      });
      if (!before) throw new BizException(USER_GONE.code, USER_GONE.message);
      const row = await casWrite({
        domain: USER_CAS,
        expectedVersion: before.version,
        execute: () =>
          tx.user.updateManyAndReturn({
            where: { id: before.id, version: before.version },
            data: {
              passwordHash,
              tokenVersion: { increment: 1 },
              version: { increment: 1 },
            },
            select: USER_ROW_SELECT,
          }),
        reloadVersion: () =>
          tx.user.findUnique({ where: { id: before.id }, select: { version: true } }),
      });
      await this.opLog.log(userResetPasswordLogEntry(operator, row), { tx });
    });
    return { success: true as const };
  }

  async toggleStatus(id: string, operator: AuthUser): Promise<UserDto> {
    const targetId = toDbId(id);
    const row = await withWriteTx(this.prisma, { context: 'userToggleStatus' }, async (tx) => {
      const before = await tx.user.findUnique({
        where: { id: targetId },
        select: { status: true, version: true },
      });
      const decision = classifyUserToggle(before, operator.id, targetId);
      if (decision.kind === 'self') {
        throw new BizException(USER_SELF_TOGGLE.code, USER_SELF_TOGGLE.message);
      }
      if (decision.kind === 'notFound') {
        throw new BizException(USER_GONE.code, USER_GONE.message);
      }
      const updated = await tx.$queryRaw<UserToggleStatusRow[]>(
        userToggleUpdateSql({
          targetId,
          expectedVersion: decision.expectedVersion,
          currentStatus: decision.currentStatus,
          targetStatus: decision.targetStatus,
        }),
      );
      const toggled = updated[0];
      if (!toggled) {
        const miss = classifyUserToggleMiss(
          await tx.user.findUnique({ where: { id: targetId }, select: { version: true } }),
          decision.expectedVersion,
        );
        if (miss.kind === 'conflict') {
          throw new BizException(USER_CONFLICT.code, USER_CONFLICT.message);
        }
        if (miss.kind === 'notFound') {
          throw new BizException(USER_GONE.code, USER_GONE.message);
        }
        throw new BizException(USER_LAST.code, USER_LAST.message);
      }
      await this.opLog.log(userToggleStatusLogEntry(operator, decision.currentStatus, toggled), { tx });
      return toggled;
    });
    return toUserDto(row);
  }
}
