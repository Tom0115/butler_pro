import { Controller, Get, Header, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { metrics } from '../../common/metrics/metrics.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ErrorAggregator } from '../../common/metrics/error-aggregator.js';
import { Public } from '../auth/auth.decorators.js';
import { RequirePermissions } from '../auth/auth.decorators.js';
import { RawResponse } from '../../common/interceptors/raw-response.decorator.js';
import { logger } from '../../common/logger/index.js';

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
    // 采集时实时读的 gauge：进程与连接池真相在别处，不适合存在注册表里
    const mem = process.memoryUsage();
    const gauges: Record<string, number> = {
      process_resident_memory_bytes: mem.rss,
      process_uptime_seconds: Math.floor(process.uptime()),
      nodejs_heap_used_bytes: mem.heapUsed,
    };
    try {
      // 连接池统计（2026-10-27 审计修复）：此前经 `as unknown as {$poolStats?}`
      // 去读一个 Prisma 7 + adapter-pg 根本不存在的方法，`typeof pool === 'function'`
      // 恒为假、又被 catch 静默吞掉 → butler_db_pool_* 从未输出，alerts.yml 的
      // ButlerDbPoolExhausted / ButlerDbPoolNearFull 成了永不触发的死规则。
      // 现在池由 PrismaService 自己持有，$poolStats() 是真实方法。
      const s = this.prisma.$poolStats();
      gauges.butler_db_pool_total = s.total;
      gauges.butler_db_pool_idle = s.idle;
      gauges.butler_db_pool_waiting = s.waiting;
    } catch (e) {
      // 采集失败不能让指标接口自己挂（但它必须留痕：静默吞掉正是上次失效的成因）
      logger.warn('连接池指标采集失败', { err: e });
    }
    // 用 passthrough + 直接 setHeader 保证 Content-Type 不被响应拦截器改写
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    return metrics.render(gauges);
  }

  /**
   * 错误聚合查询（运营面板用）。
   *
   * 为什么是 POST：这是**业务读接口**（不是协议端点），按铁律必须 POST。
   * 与 /api/metrics 不同——那个是 Prometheus 抓取协议，这个是人/内部系统查。
   *
   * 权限：`system.user`（仅管理员）——错误样本里可能含内部路径/表名/参数，
   * 不应给店员看。系统现有权限码中没有专门的"日志查看"，system.user 是
   * 最接近的"管理员专属"代名词；若将来拆出 system.log 再加。
   */
  @Post('errors')
  @RequirePermissions('system.user')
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
        // count 在 DB 是 BIGINT（Prisma 返回 bigint），接口层转 number（本系统规模远小于 2^53）
        count: Number(r.count),
        firstSeenAt: r.firstSeenAt.toISOString(),
        lastSeenAt: r.lastSeenAt.toISOString(),
      })),
    };
  }
}
