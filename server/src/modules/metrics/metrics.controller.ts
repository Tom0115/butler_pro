import { Controller, Get, Header, Res } from '@nestjs/common';
import type { Response } from 'express';
import { metrics } from '../../common/metrics/metrics.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Public } from '../auth/auth.decorators.js';
import { RawResponse } from '../../common/interceptors/raw-response.decorator.js';

/**
 * GET /api/metrics —— Prometheus 抓取端点（2026-10-22 审计补可观测性）。
 *
 * 为什么需要：没有指标时，"系统慢/报错多"只能等用户投诉；也无法回答
 * 「哪个接口慢」「错误率多少」「DB 连接是否打满」。这三问是生产排障的第一现场。
 *
 * 为什么是 GET：**唯一例外**于"API 全 POST"铁律（与 /api/health 同性质）——
 * Prometheus 只支持 GET，这不是业务接口。已在 api.md 铁律里登记为第二个例外。
 *
 * 安全：默认 `@Public()`（抓取端通常在内网、且不应被 JWT 挡住导致监控失明）。
 * 若部署在公网，请用 nginx 限制 `/api/metrics` 仅内网/监控网段可访问
 * （deploy/nginx.conf 末段有示例注释）。
 *
 * 输出：标准 Prometheus text exposition format，零依赖实现（见 metrics.ts）。
 */
@Controller('metrics')
export class MetricsController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @RawResponse()
  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async scrape(@Res({ passthrough: true }) res: Response): Promise<string> {
    // 采集时实时读的 gauge：进程与连接池真相在别处，不适合存在注册表里
    const mem = process.memoryUsage();
    const gauges: Record<string, number> = {
      process_resident_memory_bytes: mem.rss,
      process_uptime_seconds: Math.floor(process.uptime()),
      nodejs_heap_used_bytes: mem.heapUsed,
    };
    try {
      // Prisma(pg driver adapter) 的连接池统计；拿不到就跳过（不能让指标接口自己挂）
      const pool = (
        this.prisma as unknown as {
          $poolStats?: () => { total: number; idle: number; waiting: number };
        }
      ).$poolStats;
      if (typeof pool === 'function') {
        const s = pool.call(this.prisma);
        gauges.butler_db_pool_total = s.total;
        gauges.butler_db_pool_idle = s.idle;
        gauges.butler_db_pool_waiting = s.waiting;
      }
    } catch {
      // 连接池指标不可用不影响其它指标输出
    }
    // 用 passthrough + 直接 setHeader 保证 Content-Type 不被响应拦截器改写
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    return metrics.render(gauges);
  }
}
