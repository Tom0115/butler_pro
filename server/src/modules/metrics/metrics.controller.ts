import { Controller, Get, Header, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { metrics } from '../../common/metrics/metrics.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ErrorAggregator } from '../../common/metrics/error-aggregator.js';
import { Public } from '../auth/auth.decorators.js';
import { RawResponse } from '../../common/interceptors/raw-response.decorator.js';
import { logger } from '../../common/logger/index.js';


@Controller('metrics')
export class MetricsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly errorAggregator: ErrorAggregator,
  ) {}

  @Public()
  @RawResponse()
  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async scrape(@Res({ passthrough: true }) res: Response): Promise<string> {

    const mem = process.memoryUsage();
    const gauges: Record<string, number> = {
      process_resident_memory_bytes: mem.rss,
      process_uptime_seconds: Math.floor(process.uptime()),
      nodejs_heap_used_bytes: mem.heapUsed,
    };
    try {

      const s = this.prisma.$poolStats();
      gauges.butler_db_pool_total = s.total;
      gauges.butler_db_pool_idle = s.idle;
      gauges.butler_db_pool_waiting = s.waiting;
    } catch (e) {

      logger.warn('连接池指标采集失败', { err: e });
    }

    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    return metrics.render(gauges);
  }


  @Post('errors')
  async errors(): Promise<{
    list: Array<{
      fingerprint: string;
      name: string;
      message: string;
      route: string;
      count: number;
      firstSeenAt: string;
      lastSeenAt: string;
    }>;
  }> {
    const rows = await this.errorAggregator.top(50);
    return {
      list: rows.map((r) => ({
        fingerprint: r.fingerprint,
        name: r.name,
        message: r.message,
        route: r.route,

        count: Number(r.count),
        firstSeenAt: r.firstSeenAt.toISOString(),
        lastSeenAt: r.lastSeenAt.toISOString(),
      })),
    };
  }
}
