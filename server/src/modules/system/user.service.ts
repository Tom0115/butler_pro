import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  USER_STATUS,
} from '@butler/api-contracts';
import type { UserCreateDto, UserDto, UserListQuery, UserUpdateDto, UserStatus } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { passwordCrypto } from '../../common/utils/crypto.js';
import { formatDateTime } from '../../common/utils/date.js';
import { OperationLogService } from './operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

// 用户名不区分大小写（users_username_lower_key）：`ZhangSan` 存在时建 `zhangsan` 也撞这里；登录同样按大小写不敏感查找（见 auth.service.login），三处口径一致
const USER_UNIQUE = { code: ERR.AUTH.USERNAME_EXISTS, message: '用户名已存在（不区分大小写）' };
const USER_GONE = { code: ERR.SYSTEM.USER_NOT_FOUND, message: '用户不存在或已被删除' };

// 用户管理（backend.md）：唯一性由 DB unique 索引兜底（规则 B7）——前置查重仅是快路径提示，并发窗口内 P2002/P2025 由 guardDb 统一翻译为业务错误。
@Injectable()
export class UserService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: UserListQuery) {
    const where = {
      username: query.username ? { contains: query.username } : undefined,
      name: query.name ? { contains: query.name } : undefined,
      status: query.status,
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        include: { role: true },
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { list: rows.map((r) => this.toDto(r)), total };
  }

  async roleOptions() {
    const roles = await this.prisma.role.findMany({
      select: { id: true, name: true },
      orderBy: { id: 'asc' },
    });
    return { list: roles.map((r) => ({ id: Number(r.id), name: r.name })) };
  }

  async create(dto: UserCreateDto, operator: JwtUserPayload, ip: string) {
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
      ip,
    });
    return this.toDto(user);
  }

  async update(dto: UserUpdateDto, operator: JwtUserPayload, ip: string) {
    // before 仅用于日志快照（并发删除时为 null，由 guardDb 的 P2025 兜底保证正确性）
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
      ip,
    });
    return this.toDto(user);
  }

  async resetPassword(dto: { id: number; newPassword: string }, operator: JwtUserPayload, ip: string) {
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
      ip,
    });
    return { success: true as const };
  }

  async toggleStatus(id: number, operator: JwtUserPayload, ip: string) {
    if (BigInt(operator.sub) === BigInt(id)) {
      throw new BizException(ERR.SYSTEM.CANNOT_DISABLE_SELF, '不能停用自己的账号');
    }
    // 条件更新（B7）：以读到的当前 status 作为 where 条件——并发翻转的双方读到同一初值会写入同一结果，幂等安全，无需锁
    const current = await this.prisma.user.findUnique({
      where: { id: BigInt(id) },
      select: { status: true, username: true, name: true },
    });
    if (!current) {
      throw new BizException(ERR.SYSTEM.USER_NOT_FOUND, '用户不存在或已被删除');
    }
    const nextStatus =
      current.status === USER_STATUS.ENABLED ? USER_STATUS.DISABLED : USER_STATUS.ENABLED;
    // 账号兜底（2026-11-02 无权限码后）：停用后若没有任何启用账号，系统就再也没人能登录了。
    // 与「不能停用自己」是两道不同的门：前者防自己手滑，这里防"最后一个人被停用"。
    if (nextStatus === USER_STATUS.DISABLED) {
      const others = await this.prisma.user.count({
        where: { id: { not: BigInt(id) }, status: USER_STATUS.ENABLED },
      });
      if (others === 0) {
        throw new BizException(ERR.SYSTEM.LAST_USER, '这是最后一个启用中的账号，停用后将无人能登录');
      }
    }
    const res = await this.prisma.user.updateMany({
      where: { id: BigInt(id), status: current.status },
      data: { status: nextStatus },
    });
    if (res.count === 0) {
      throw new BizException(ERR.SYSTEM.USER_NOT_FOUND, '用户不存在或已被删除');
    }
    const updated = await this.prisma.user.findUniqueOrThrow({
      where: { id: BigInt(id) },
      include: { role: true },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SYSTEM,
      action: LOG_ACTIONS.USER_TOGGLE_STATUS,
      targetId: updated.id,
      targetDesc: `用户 ${updated.username}（${updated.name}）`,
      detail: { before: current.status, after: nextStatus },
      ip,
    });
    return this.toDto(updated);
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
      id: Number(user.id),
      username: user.username,
      name: user.name,
      roleId: Number(user.roleId),
      roleName: user.role.name,
      status: user.status,
      mustChangePassword: user.mustChangePassword,
      lastLoginAt: user.lastLoginAt ? formatDateTime(user.lastLoginAt) : null,
      remark: user.remark,
      createdAt: formatDateTime(user.createdAt),
    };
  }
}
