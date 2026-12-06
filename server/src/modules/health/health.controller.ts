import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { HEALTH_DB_STATUS, HEALTH_STATUS, HealthDtoSchema, type HealthDto, type HealthDbStatus } from '@butler/api-contracts';
import { formatDateTime } from '../../common/utils/date.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { logger } from '../../common/logger/logger.js';
import { Public } from '../../common/security/auth-context.js';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthDto> {
    let db: HealthDbStatus = HEALTH_DB_STATUS.OK;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch (e) {
      db = HEALTH_DB_STATUS.DOWN;
      logger.warn(
        `健康检查：数据库不可达 — ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    if (db === HEALTH_DB_STATUS.DOWN) {

      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return HealthDtoSchema.parse({
      status: HEALTH_STATUS.OK,
      time: formatDateTime(new Date()),
      version: '0.1.0',
      db,
    });
  }
}
