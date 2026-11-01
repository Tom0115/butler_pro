import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ERR, LOG_ACTIONS, LOG_MODULES, USER_STATUS, WEAK_PASSWORDS } from '@butler/api-contracts';
import type { UserInfo } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { passwordCrypto } from '../../common/utils/crypto.js';
import { logger } from '../../common/logger/index.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from './auth.decorators.js';
import { LoginRateLimiter } from '../../common/security/login-rate-limiter.js';
import { DbRateLimitStore } from '../../common/security/db-rate-limit-store.js';

const JWT_EXPIRES = '7d';

// 登录限流：同 IP 15 分钟内最多 10 次失败（存储与淘汰策略见 login-rate-limiter.ts）
const MAX_FAILS = 10;
const WINDOW_MS = 15 * 60 * 1000;
  const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

@Injectable()
export class AuthService implements OnModuleInit, OnModuleDestroy {
  private readonly limiter: LoginRateLimiter;
  private cleanupTimer?: NodeJS.Timeout;
  // 上次清理时间：登录路径上顺带清理，避免每次登录都扫表
  private lastCleanupAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly opLog: OperationLogService,
  ) {
    // 存储落库（2026-10-21 审计加固）：重启不清零、多实例共享。
    // 在构造函数里建而不是字段初始化，因为要注入 prisma。
    this.limiter = new LoginRateLimiter({
      maxFails: MAX_FAILS,
      windowMs: WINDOW_MS,
      store: new DbRateLimitStore(this.prisma),
    });
  }

  /**
   * 定期清理过期限流行（2026-10-21）：落库后表会持续增长，必须有过期回收。
   * 用 unref 的定时器（不阻止进程退出），每小时一次；失败只记 warn 不影响服务。
   */
  onModuleInit(): void {
    this.cleanupTimer = setInterval(() => {
      void this.limiter
        .cleanupExpired()
        .then((n) => {
          if (n > 0) logger.info(`清理过期登录限流记录 ${n} 条`);
        })
        .catch((e) => logger.warn(`清理登录限流记录失败: ${e instanceof Error ? e.message : String(e)}`));
    }, CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  async login(username: string, password: string, ip: string) {
    await this.assertNotRateLimited(ip);

    // 用户名大小写不敏感（2026-11-01）：`ZhangSan` 与 `zhangsan` 是同一个账号——建档侧由
    // users_username_lower_key 唯一索引兜住，登录侧必须同口径，否则"建得了、登不上"。
    // 用 findFirst + insensitive 而非 findUnique：唯一键是表达式索引，Prisma 建模不到。
    const user = await this.prisma.user.findFirst({
      where: { username: { equals: username, mode: 'insensitive' } },
      include: { role: true },
    });
    const valid =
      user && user.status === USER_STATUS.ENABLED
        ? await passwordCrypto.compare(password, user.passwordHash)
        : false;
    if (!user || !valid) {
      await this.limiter.recordFailure(ip);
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

    await this.limiter.reset(ip);
    // 收尾记账容忍竞态：用户恰好此刻被停用/删除时跳过记账（不抛错影响登录结果）
    await this.prisma.user
      .update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
      .catch(() => undefined);

    // 弱密码强制改密（2026-10-21 审计）：密码策略只约束「新设密码」，存量短密码照常
    // 能登录（迁移窗口，不锁死用户）；但一旦发现当前密码属于公开已知弱口令，就把它
    // 标记进 mustChangePassword——复用既有机制，前端登录后强制跳改密页。
    // 成功登录时手里有明文，这是唯一能精确判断"是不是弱口令"的时机。
    const weak = WEAK_PASSWORDS.includes(password);
    if (weak && !user.mustChangePassword) {
      await this.prisma.user
        .update({ where: { id: user.id }, data: { mustChangePassword: true } })
        .catch(() => undefined);
      logger.warn(`用户 ${user.username} 使用已知弱密码，已标记强制改密`);
    }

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
    return {
      token,
      user: this.toUserInfo(user, user.role.permissions as string[], weak || user.mustChangePassword),
    };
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
    // 覆盖 mustChangePassword（登录时若检测到弱口令，即便 DB 未标也强制改密）
    forceChangePassword = false,
  ): UserInfo {
    return {
      id: Number(user.id),
      username: user.username,
      name: user.name,
      role: user.role.name,
      permissions,
      mustChangePassword: forceChangePassword || user.mustChangePassword,
    };
  }

  private async assertNotRateLimited(ip: string): Promise<void> {
    if (await this.limiter.isLimited(ip)) {
      throw new BizException(
        ERR.AUTH.TOO_MANY_ATTEMPTS,
        '尝试次数过多，请 15 分钟后再试',
      );
    }
  }
}


