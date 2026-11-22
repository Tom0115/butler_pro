import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  USER_STATUS,
} from '@butler/api-contracts';
import type { UserCreateDto, UserDto, UserListQuery, UserUpdateDto, UserStatus } from '@butler/api-contracts';
import { toWireId } from '../../common/utils/wire-id.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { passwordCrypto } from '../auth/crypto.js';
import { formatDateTime } from '../../common/utils/date.js';
import { OperationLogService } from './operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

const USER_UNIQUE = { code: ERR.AUTH.USERNAME_EXISTS, message: '用户名已存在（不区分大小写）' };
const USER_GONE = { code: ERR.SYSTEM.USER_NOT_FOUND, message: '用户不存在或已被删除' };

type UserStatusRow = {
  id: bigint;
  username: string;
  name: string;
  roleId: bigint;
  roleName: string;
  status: string;
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
  remark: string | null;
  createdAt: Date;
};

type UserListRow = {
  id: bigint | null;
  username: string;
  name: string;
  roleId: bigint;
  roleName: string;
  status: string;
  mustChangePassword: boolean;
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
        SELECT u.id, u.username, u.name, u.role_id AS "roleId", u.status::text AS status,
               u.must_change_password AS "mustChangePassword", u.last_login_at AS "lastLoginAt",
               u.remark, u.created_at AS "createdAt", r.name AS "roleName"
        FROM users u JOIN roles r ON r.id = u.role_id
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
          roleId: r.roleId,
          role: { name: r.roleName },
          status: r.status as UserStatus,
          mustChangePassword: r.mustChangePassword,
          lastLoginAt: r.lastLoginAt,
          remark: r.remark,
          createdAt: r.createdAt,
        }),
      );
    return { list, total };
  }

  async roleOptions() {
    const roles = await this.prisma.role.findMany({
      select: { id: true, name: true },
      orderBy: { id: 'asc' },
    });
    return { list: roles.map((r) => ({ id: toWireId(r.id), name: r.name })) };
  }

  async create(dto: UserCreateDto, operator: JwtUserPayload) {
    const user = await guardDb(
      async () =>
        this.prisma.user.create({
          data: {
            username: dto.username,
            passwordHash: await passwordCrypto.hash(dto.password),
            name: dto.name,
            roleId: BigInt(dto.roleId),
            remark: dto.remark,
          },
          include: { role: true },
        }),
      { unique: USER_UNIQUE },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SYSTEM,
      action: LOG_ACTIONS.USER_CREATE,
      targetId: user.id,
      targetDesc: `用户 ${user.username}（${user.name}）`,
      detail: { username: user.username, name: user.name, role: user.role.name },
    });
    return this.toDto(user);
  }

  async update(dto: UserUpdateDto, operator: JwtUserPayload) {

    const before = await this.prisma.user.findUnique({
      where: { id: BigInt(dto.id) },
      include: { role: true },
    });
    const user = await guardDb(
      () =>
        this.prisma.user.update({
          where: { id: BigInt(dto.id) },
          data: { name: dto.name, roleId: BigInt(dto.roleId), remark: dto.remark },
          include: { role: true },
        }),
      { notFound: USER_GONE },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SYSTEM,
      action: LOG_ACTIONS.USER_UPDATE,
      targetId: user.id,
      targetDesc: `用户 ${user.username}`,
      detail: {
        before: { name: before?.name ?? null, role: before?.role.name ?? null, remark: before?.remark ?? null },
        after: { name: user.name, role: user.role.name, remark: user.remark },
      },
    });
    return this.toDto(user);
  }

  async resetPassword(dto: { id: number; newPassword: string }, operator: JwtUserPayload) {
    const user = await guardDb(
      async () =>
        this.prisma.user.update({
          where: { id: BigInt(dto.id) },
          data: {
            passwordHash: await passwordCrypto.hash(dto.newPassword),
            mustChangePassword: true,
          },
        }),
      { notFound: USER_GONE },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SYSTEM,
      action: LOG_ACTIONS.USER_RESET_PASSWORD,
      targetId: user.id,
      targetDesc: `用户 ${user.username}（${user.name}）`,
    });
    return { success: true as const };
  }

  async toggleStatus(id: number, operator: JwtUserPayload) {
    if (BigInt(operator.sub) === BigInt(id)) {
      throw new BizException(ERR.SYSTEM.CANNOT_DISABLE_SELF, '不能停用自己的账号');
    }
    const targetId = BigInt(id);
    const current = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: { status: true },
    });
    if (!current) {
      throw new BizException(ERR.SYSTEM.USER_NOT_FOUND, '用户不存在或已被删除');
    }
    const nextStatus =
      current.status === USER_STATUS.ENABLED ? USER_STATUS.DISABLED : USER_STATUS.ENABLED;
    const rows = await this.prisma.$queryRaw<UserStatusRow[]>`
      UPDATE users u
      SET status = ${nextStatus}::"UserStatus"
      WHERE u.id = ${targetId}
        AND u.status = ${current.status}::"UserStatus"
        AND (
          ${current.status} = ${USER_STATUS.DISABLED}::"UserStatus"
          OR (SELECT count(*) FROM users o WHERE o.status = ${USER_STATUS.ENABLED}::"UserStatus" AND o.id <> u.id) > 0
        )
      RETURNING u.id, u.username, u.name, u.role_id AS "roleId", u.status::text AS status,
                u.must_change_password AS "mustChangePassword", u.last_login_at AS "lastLoginAt",
                u.remark, u.created_at AS "createdAt",
                (SELECT name FROM roles WHERE roles.id = u.role_id) AS "roleName"
    `;
    const updated = rows[0];
    if (!updated) {
      const still = await this.prisma.user.findUnique({
        where: { id: targetId },
        select: { status: true },
      });
      if (!still || still.status !== current.status) {
        throw new BizException(ERR.SYSTEM.USER_NOT_FOUND, '用户不存在或已被删除');
      }
      throw new BizException(ERR.SYSTEM.LAST_USER, '这是最后一个启用中的账号，停用后将无人能登录');
    }
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SYSTEM,
      action: LOG_ACTIONS.USER_TOGGLE_STATUS,
      targetId: updated.id,
      targetDesc: `用户 ${updated.username}（${updated.name}）`,
      detail: { before: current.status, after: updated.status },
    });
    return this.toDto({
      id: updated.id,
      username: updated.username,
      name: updated.name,
      roleId: updated.roleId,
      role: { name: updated.roleName },
      status: updated.status as UserStatus,
      mustChangePassword: updated.mustChangePassword,
      lastLoginAt: updated.lastLoginAt,
      remark: updated.remark,
      createdAt: updated.createdAt,
    });
  }

  private toDto(user: {
    id: bigint;
    username: string;
    name: string;
    roleId: bigint;
    role: { name: string };
    status: UserStatus;
    mustChangePassword: boolean;
    lastLoginAt: Date | null;
    remark: string | null;
    createdAt: Date;
  }): UserDto {
    return {
      id: toWireId(user.id),
      username: user.username,
      name: user.name,
      roleId: toWireId(user.roleId),
      roleName: user.role.name,
      status: user.status,
      mustChangePassword: user.mustChangePassword,
      lastLoginAt: user.lastLoginAt ? formatDateTime(user.lastLoginAt) : null,
      remark: user.remark,
      createdAt: formatDateTime(user.createdAt),
    };
  }
}
