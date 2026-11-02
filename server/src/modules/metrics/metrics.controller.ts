import { Controller, Get, Header, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { metrics } from '../../common/metrics/metrics.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ErrorAggregator } from '../../common/metrics/error-aggregator.js';
import { Public } from '../auth/auth.decorators.js';
import { RequirePermissions } from '../auth/auth.decorators.js';
import { RawResponse } from '../../common/interceptors/raw-response.decorator.js';
import { logger } from '../../common/logger/index.js';

// GET /api/metrics —— Prometheus 抓取端点：没有指标时「系统慢/报错多」只能等用户投诉，也无法回答哪个接口慢/错误率多少/DB 连接是否打满；GET 是「API 全 POST」铁律的例外之一（与 /api/health 同性质，Prometheus 只支持 GET）；默认 @Public()，部署公网时用 nginx 限制仅内网/监控网段可访问；输出标准 Prometheus text exposition format，零依赖实现。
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
      // 连接池统计：此前经 as unknown as {$poolStats?} 读一个 Prisma 7 + adapter-pg 根本不存在的方法，typeof pool === 'function' 恒为假又被 catch 静默吞掉 → butler_db_pool_* 从未输出，alerts.yml 的 ButlerDbPoolExhausted / ButlerDbPoolNearFull 成了永不触发的死规则；现在池由 PrismaService 自己持有，$poolStats() 是真实方法。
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

  // 错误聚合查询（运营面板用）：POST 因为这是业务读接口（不是协议端点，按铁律必须 POST）；权限 system.user（仅管理员）——错误样本里可能含内部路径/表名/参数，不应给店员看（现有权限码没有专门的「日志查看」，将来拆出 system.log 再加）。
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
