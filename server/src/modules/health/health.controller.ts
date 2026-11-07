import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { HealthSchema, type Health } from '@butler/api-contracts';
import { formatDateTime } from '../../common/utils/date.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { logger } from '../../common/logger/index.js';
import { Public } from '../auth/auth.decorators.js';


@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async check(@Res({ passthrough: true }) res: Response): Promise<Health> {
    let db: 'ok' | 'down' = 'ok';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch (e) {
      db = 'down';
      logger.warn(
        `健康检查：数据库不可达 — ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    if (db === 'down') {

      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return HealthSchema.parse({
      status: 'ok',
      time: formatDateTime(new Date()),
      version: '0.1.0',
      db,
    });
  }
}
