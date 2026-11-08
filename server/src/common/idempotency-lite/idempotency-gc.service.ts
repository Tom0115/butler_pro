import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../modules/prisma/prisma.service.js';
import { logger } from '../logger/index.js';

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class IdempotencyGcService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.cleanup(), CLEANUP_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async cleanup(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - RETENTION_MS);
    try {
      const res = await this.prisma.idempotencyKey.deleteMany({
        where: { createdAt: { lt: cutoff } },
      });
      if (res.count > 0) logger.info(`清理过期幂等键 ${res.count} 条`);
      return res.count;
    } catch (e) {
      logger.warn(`清理幂等键失败: ${e instanceof Error ? e.message : String(e)}`);
      return 0;
    }
  }
}
