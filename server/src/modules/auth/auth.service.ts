import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ERR, LOG_ACTIONS, LOG_MODULES, USER_STATUS } from '@butler/api-contracts';
import type { UserInfo } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { passwordCrypto } from '../../common/utils/crypto.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from './auth.decorators.js';

const JWT_EXPIRES = '7d';

/** 登录限流（C3，单实例内存版）：同 IP 15 分钟内最多 10 次失败 */
const MAX_FAILS = 10;
const WINDOW_MS = 15 * 60 * 1000;
/** Map 尺寸上限，超过触发一次惰性清扫 */
const MAX_MAP_ENTRIES = 1000;

@Injectable()
export class AuthService {
  private readonly failCounts = new Map<string, { count: number; windowStart: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly opLog: OperationLogService,
  ) {}

  async login(username: string, password: string, ip: string) {
    this.assertNotRateLimited(ip);

    const user = await this.prisma.user.findUnique({
      where: { username },
      include: { role: true },
    });
    const valid =
      user && user.status === USER_STATUS.ENABLED
        ? await passwordCrypto.compare(password, user.passwordHash)
        : false;
    if (!user || !valid) {
      this.recordFail(ip);
      await this.opLog.log({
        userId: user?.id ?? null,
        username,
        module: LOG_MODULES.AUTH,
        action: LOG_ACTIONS.LOGIN_FAILED,
        detail: { reason: !user ? '用户不存在' : '密码错误或账号停用' },
        ip,
      });
      throw new BizException(ERR.AUTH.BAD_CREDENTIALS, '用户名或密码错误');
    }

    this.failCounts.delete(ip);
    // 收尾记账容忍竞态：用户恰好此刻被停用/删除时跳过记账（不抛错影响登录结果）
    await this.prisma.user
      .update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
      .catch(() => undefined);
    await this.opLog.log({
      userId: user.id,
      username: user.username,
      module: LOG_MODULES.AUTH,
      action: LOG_ACTIONS.LOGIN,
      ip,
    });

    // payload 只承载身份标识；权限由 Guard 每请求读 DB（角色实时生效，B4）
    const payload: JwtUserPayload = {
      sub: user.id.toString(),
      username: user.username,
      name: user.name,
      tokenVersion: user.tokenVersion,
    };
    const token = await this.jwt.signAsync(payload, { expiresIn: JWT_EXPIRES });
    return { token, user: this.toUserInfo(user, user.role.permissions as string[]) };
  }

  async me(userId: string): Promise<UserInfo> {
    const user = await this.prisma.user.findUnique({
      where: { id: BigInt(userId) },
      include: { role: true },
    });
    // token 有效但用户已被并发删除/停用 → 统一按未登录处理（401 由过滤器映射）
    if (!user) {
      throw new BizException(ERR.AUTH.UNAUTHORIZED, '登录已过期，请重新登录');
    }
    return this.toUserInfo(user, user.role.permissions as string[]);
  }

  async changePassword(
    userId: string,
    oldPassword: string,
    newPassword: string,
    ip: string,
  ) {
    const current = await this.prisma.user.findUnique({
      where: { id: BigInt(userId) },
    });
    if (!current) {
      throw new BizException(ERR.AUTH.UNAUTHORIZED, '登录已过期，请重新登录');
    }
    const oldOk = await passwordCrypto.compare(oldPassword, current.passwordHash);
    if (!oldOk) {
      throw new BizException(ERR.AUTH.OLD_PASSWORD_WRONG, '原密码不正确');
    }
    // 递增 tokenVersion：旧 token 立即失效；随后换发新 token 交前端替换登录态
    const updated = await guardDb(
      async () =>
        this.prisma.user.update({
          where: { id: current.id },
          data: {
            passwordHash: await passwordCrypto.hash(newPassword),
            mustChangePassword: false,
            tokenVersion: { increment: 1 },
          },
          include: { role: true },
        }),
      { notFound: { code: ERR.AUTH.UNAUTHORIZED, message: '登录已过期，请重新登录' } },
    );
    const payload: JwtUserPayload = {
      sub: updated.id.toString(),
      username: updated.username,
      name: updated.name,
      tokenVersion: updated.tokenVersion,
      permissions: updated.role.permissions as string[],
    };
    const token = await this.jwt.signAsync(payload, { expiresIn: JWT_EXPIRES });
    await this.opLog.log({
      userId: updated.id,
      username: updated.username,
      module: LOG_MODULES.AUTH,
      action: LOG_ACTIONS.CHANGE_PASSWORD,
      targetId: updated.id,
      targetDesc: `用户 ${updated.username}`,
      ip,
    });
    return {
      success: true as const,
      token,
      user: this.toUserInfo(updated, updated.role.permissions as string[]),
    };
  }

  private toUserInfo(
    user: { id: bigint; username: string; name: string; mustChangePassword: boolean; role: { name: string } },
    permissions: string[],
  ): UserInfo {
    return {
      id: Number(user.id),
      username: user.username,
      name: user.name,
      role: user.role.name,
      permissions,
      mustChangePassword: user.mustChangePassword,
    };
  }

  private assertNotRateLimited(ip: string) {
    this.sweepStaleEntries();
    const rec = this.failCounts.get(ip);
    if (!rec) return;
    if (Date.now() - rec.windowStart > WINDOW_MS) {
      this.failCounts.delete(ip);
      return;
    }
    if (rec.count >= MAX_FAILS) {
      throw new BizException(
        ERR.AUTH.TOO_MANY_ATTEMPTS,
        '尝试次数过多，请 15 分钟后再试',
      );
    }
  }

  private recordFail(ip: string) {
    const now = Date.now();
    const rec = this.failCounts.get(ip);
    if (!rec || now - rec.windowStart > WINDOW_MS) {
      this.failCounts.set(ip, { count: 1, windowStart: now });
    } else {
      rec.count += 1;
    }
  }

  /** 惰性清理：Map 超阈值时一次性剔除过期窗口（C5，防慢泄漏），无定时器 */
  private sweepStaleEntries() {
    if (this.failCounts.size < MAX_MAP_ENTRIES) return;
    const now = Date.now();
    for (const [ip, rec] of this.failCounts) {
      if (now - rec.windowStart > WINDOW_MS) this.failCounts.delete(ip);
    }
  }
}
