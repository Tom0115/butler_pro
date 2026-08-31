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
import { passwordCrypto } from '../../common/utils/crypto.js';
import { formatDateTime } from '../../common/utils/date.js';
import { OperationLogService } from './operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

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
    const exists = await this.prisma.user.findUnique({
      where: { username: dto.username },
      select: { id: true },
    });
    if (exists) {
      throw new BizException(ERR.AUTH.USERNAME_EXISTS, '用户名已存在');
    }
    const role = await this.prisma.role.findUnique({ where: { id: BigInt(dto.roleId) } });
    if (!role) {
      throw new BizException(ERR.SYSTEM.ROLE_NOT_FOUND, '角色不存在');
    }
    const user = await this.prisma.user.create({
      data: {
        username: dto.username,
        passwordHash: await passwordCrypto.hash(dto.password),
        name: dto.name,
        roleId: BigInt(dto.roleId),
        remark: dto.remark,
      },
      include: { role: true },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SYSTEM,
      action: LOG_ACTIONS.USER_CREATE,
      targetId: user.id,
      targetDesc: `用户 ${user.username}（${user.name}）`,
      detail: { username: user.username, name: user.name, role: role.name },
      ip,
    });
    return this.toDto(user);
  }

  async update(dto: UserUpdateDto, operator: JwtUserPayload, ip: string) {
    const before = await this.prisma.user.findUnique({
      where: { id: BigInt(dto.id) },
      include: { role: true },
    });
    if (!before) {
      throw new BizException(ERR.SYSTEM.USER_NOT_FOUND, '用户不存在');
    }
    const role = await this.prisma.role.findUnique({ where: { id: BigInt(dto.roleId) } });
    if (!role) {
      throw new BizException(ERR.SYSTEM.ROLE_NOT_FOUND, '角色不存在');
    }
    const user = await this.prisma.user.update({
      where: { id: before.id },
      data: { name: dto.name, roleId: BigInt(dto.roleId), remark: dto.remark },
      include: { role: true },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SYSTEM,
      action: LOG_ACTIONS.USER_UPDATE,
      targetId: user.id,
      targetDesc: `用户 ${user.username}`,
      detail: {
        before: { name: before.name, role: before.role.name, remark: before.remark },
        after: { name: user.name, role: role.name, remark: user.remark },
      },
      ip,
    });
    return this.toDto(user);
  }

  async resetPassword(dto: { id: number; newPassword: string }, operator: JwtUserPayload, ip: string) {
    const user = await this.prisma.user.findUnique({ where: { id: BigInt(dto.id) } });
    if (!user) {
      throw new BizException(ERR.SYSTEM.USER_NOT_FOUND, '用户不存在');
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await passwordCrypto.hash(dto.newPassword),
        mustChangePassword: true,
      },
    });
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
    const user = await this.prisma.user.findUnique({ where: { id: BigInt(id) } });
    if (!user) {
      throw new BizException(ERR.SYSTEM.USER_NOT_FOUND, '用户不存在');
    }
    const next =
      user.status === USER_STATUS.ENABLED ? USER_STATUS.DISABLED : USER_STATUS.ENABLED;
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { status: next },
      include: { role: true },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SYSTEM,
      action: LOG_ACTIONS.USER_TOGGLE_STATUS,
      targetId: user.id,
      targetDesc: `用户 ${user.username}（${user.name}）`,
      detail: { before: user.status, after: next },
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
