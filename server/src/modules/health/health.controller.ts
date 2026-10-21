import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { HealthSchema, type Health } from '@butler/api-contracts';
import { formatDateTime } from '../../common/utils/date.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { logger } from '../../common/logger/index.js';
import { Public } from '../auth/auth.decorators.js';

/**
 * GET /api/health —— compose healthcheck 与前端启动自检用。
 *
 * 2026-10-21 审计：原实现只返回静态 `ok`，**进程活着但数据库断了也报健康**，
 * compose 不会重启、nginx 继续转发，故障表现为"页面全部报系统繁忙"却无人发现。
 * 现改为真实探活（`SELECT 1`）：
 * - DB 可达 → 200 `{status:'ok', db:'ok'}`
 * - DB 不可达 → **503** `{status:'ok', db:'down'}`（HTTP 层直接反映不健康，
 *   docker healthcheck 与外部探针都能据此判定，不必解析 body）
 *
 * 仍走 `@Public()`：探活不能被鉴权挡住（否则 DB 一挂中控就完全失明）。
 */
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
      // passthrough 保留响应拦截器的四字段包装，只改 HTTP 状态码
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
