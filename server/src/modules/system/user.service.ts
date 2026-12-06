import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  USER_STATUS,
} from '@butler/api-contracts';
import type { UserCreateDto, UserDto, UserListQuery, UserUpdateDto, UserStatus } from '@butler/api-contracts';
import { toWireId, toDbId } from '../../common/utils/wire-id.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../common/db/write-tx.js';
import { passwordCrypto } from '../../common/security/password-crypto.js';
import { formatDateTime } from '../../common/utils/date.js';
import { OperationLogService } from '../../common/logger/operation-log.service.js';
import type { AuthUser } from '../../common/security/auth-context.js';

const USER_UNIQUE = { code: ERR.SYSTEM.USERNAME_EXISTS, message: '用户名已存在（不区分大小写）' };
const USER_GONE = { code: ERR.SYSTEM.USER_NOT_FOUND, message: '用户不存在或已被删除' };

type UserStatusRow = {
  id: bigint;
  username: string;
  name: string;
  status: string;
  lastLoginAt: Date | null;
  remark: string | null;
  createdAt: Date;
};

type UserListRow = {
  id: bigint | null;
  username: string;
  name: string;
  status: string;
  lastLoginAt: Date | null;
  remark: string | null;
  createdAt: Date;
  total: bigint | number;
};

@Injectable()
export class UserService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: UserListQuery) {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.username) conditions.push(Prisma.sql`position(${query.username} in u.username) > 0`);
    if (query.name) conditions.push(Prisma.sql`position(${query.name} in u.name) > 0`);
    if (query.status) conditions.push(Prisma.sql`u.status::text = ${query.status}`);
    const whereSql = Prisma.join(conditions, ' AND ');
    const offset = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<UserListRow[]>`
      WITH filtered AS (
        SELECT u.id, u.username, u.name, u.status::text AS status,
               u.last_login_at AS "lastLoginAt",
               u.remark, u.created_at AS "createdAt"
        FROM users u
        WHERE ${whereSql}
      ),
      page AS (
        SELECT * FROM filtered ORDER BY id ASC LIMIT ${query.pageSize} OFFSET ${offset}
      ),
      total AS (SELECT count(*)::bigint AS total FROM filtered)
      SELECT t.total, p.* FROM total t LEFT JOIN page p ON TRUE ORDER BY p.id ASC
    `;
    const total = Number(rows[0]?.total ?? 0);
    const list = rows
      .filter((r): r is UserListRow & { id: bigint } => r.id != null)
      .map((r) =>
        this.toDto({
          id: r.id,
          username: r.username,
          name: r.name,
          status: r.status as UserStatus,
          lastLoginAt: r.lastLoginAt,
          remark: r.remark,
          createdAt: r.createdAt,
        }),
      );
    return { list, total };
  }

  async create(dto: UserCreateDto, operator: AuthUser) {
    const passwordHash = await passwordCrypto.hash(dto.password);
    const user = await withWriteTx(
      this.prisma,
      { unique: USER_UNIQUE, context: 'userCreate' },
      async (tx) => {
        const created = await tx.user.create({
          data: {
            username: dto.username,
            passwordHash,
            name: dto.name,
            remark: dto.remark,
          },
        });
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.SYSTEM,
            action: LOG_ACTIONS.USER_CREATE,
            targetId: created.id,
            targetDesc: `用户 ${created.username}（${created.name}）`,
            detail: { username: created.username, name: created.name, remark: created.remark },
          },
          { tx },
        );
        return created;
      },
    );
    return this.toDto(user);
  }

  async update(dto: UserUpdateDto, operator: AuthUser) {
    const user = await withWriteTx(
      this.prisma,
      { notFound: USER_GONE, context: 'userUpdate' },
      async (tx) => {
        const before = await tx.user.findUnique({
          where: { id: toDbId(dto.id) },
        });
        const updated = await tx.user.update({
          where: { id: toDbId(dto.id) },
          data: { name: dto.name, remark: dto.remark },
        });
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.SYSTEM,
            action: LOG_ACTIONS.USER_UPDATE,
            targetId: updated.id,
            targetDesc: `用户 ${updated.username}`,
            detail: {
              before: { name: before?.name ?? null, remark: before?.remark ?? null },
              after: { name: updated.name, remark: updated.remark },
            },
          },
          { tx },
        );
        return updated;
      },
    );
    return this.toDto(user);
  }

  async resetPassword(dto: { id: string; newPassword: string }, operator: AuthUser) {
    const passwordHash = await passwordCrypto.hash(dto.newPassword);
    await withWriteTx(
      this.prisma,
      { notFound: USER_GONE, context: 'userResetPassword' },
      async (tx) => {
        const updated = await tx.user.update({
          where: { id: toDbId(dto.id) },
          data: {
            passwordHash,
            tokenVersion: { increment: 1 },
          },
        });
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.SYSTEM,
            action: LOG_ACTIONS.USER_RESET_PASSWORD,
            targetId: updated.id,
            targetDesc: `用户 ${updated.username}（${updated.name}）`,
          },
          { tx },
        );
        return updated;
      },
    );
    return { success: true as const };
  }

  async toggleStatus(id: string, operator: AuthUser) {
    if (operator.id === toDbId(id)) {
      throw new BizException(ERR.SYSTEM.CANNOT_DISABLE_SELF, '不能停用自己的账号');
    }
    const targetId = toDbId(id);
    const updated = await withWriteTx(this.prisma, { context: 'userToggleStatus' }, async (tx) => {
      const current = await tx.user.findUnique({
        where: { id: targetId },
        select: { status: true },
      });
      if (!current) {
        throw new BizException(ERR.SYSTEM.USER_NOT_FOUND, '用户不存在或已被删除');
      }
      const nextStatus =
        current.status === USER_STATUS.ENABLED ? USER_STATUS.DISABLED : USER_STATUS.ENABLED;
      const rows = await tx.$queryRaw<UserStatusRow[]>`
        UPDATE users u
        SET status = ${nextStatus}::"UserStatus",
            token_version = token_version + CASE
              WHEN ${nextStatus}::"UserStatus" = ${USER_STATUS.DISABLED}::"UserStatus" THEN 1
              ELSE 0
            END
        WHERE u.id = ${targetId}
          AND u.status = ${current.status}::"UserStatus"
          AND (
            ${current.status} = ${USER_STATUS.DISABLED}::"UserStatus"
            OR (SELECT count(*) FROM users o WHERE o.status = ${USER_STATUS.ENABLED}::"UserStatus" AND o.id <> u.id) > 0
          )
        RETURNING u.id, u.username, u.name, u.status::text AS status,
                  u.last_login_at AS "lastLoginAt",
                  u.remark, u.created_at AS "createdAt"
      `;
      const row = rows[0];
      if (!row) {
        const still = await tx.user.findUnique({
          where: { id: targetId },
          select: { status: true },
        });
        if (!still || still.status !== current.status) {
          throw new BizException(ERR.SYSTEM.USER_NOT_FOUND, '用户不存在或已被删除');
        }
        throw new BizException(ERR.SYSTEM.LAST_USER, '这是最后一个启用中的账号，停用后将无人能登录');
      }
      await this.opLog.log(
        {
          userId: operator.id,
          username: operator.username,
          module: LOG_MODULES.SYSTEM,
          action: LOG_ACTIONS.USER_TOGGLE_STATUS,
          targetId: row.id,
          targetDesc: `用户 ${row.username}（${row.name}）`,
          detail: { before: current.status, after: row.status },
        },
        { tx },
      );
      return row;
    });
    return this.toDto({
      id: updated.id,
      username: updated.username,
      name: updated.name,
      status: updated.status as UserStatus,
      lastLoginAt: updated.lastLoginAt,
      remark: updated.remark,
      createdAt: updated.createdAt,
    });
  }

  private toDto(user: {
    id: bigint;
    username: string;
    name: string;
    status: UserStatus;
    lastLoginAt: Date | null;
    remark: string | null;
    createdAt: Date;
  }): UserDto {
    return {
      id: toWireId(user.id),
      username: user.username,
      name: user.name,
      status: user.status,
      lastLoginAt: user.lastLoginAt ? formatDateTime(user.lastLoginAt) : null,
      remark: user.remark,
      createdAt: formatDateTime(user.createdAt),
    };
  }
}
