import {
  Catch,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { MoneyError } from '../utils/money.js';
import { logger } from '../logger/index.js';
import {
  isConcurrencyConflict,
  isPoolConnectTimeout,
  isStatementTimeout,
  isTransientTimeout,
  PRISMA_CODES,
} from '../prisma/prisma-codes.js';
import { metrics } from '../metrics/metrics.js';
import { Prisma } from '../../generated/prisma-client/client.js';
// 必须值导入（不能 import type）：Nest 靠运行时构造函数做 DI，类型导入会被解析成 Function → UnknownDependencies
import { ErrorAggregator } from '../metrics/error-aggregator.js';

// 全局异常过滤器：BizException/MoneyError → 200+业务码，401/403 保留真实状态码，其余 → 500+SYSTEM_ERROR（message 带 requestId 短码）
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  constructor(private readonly errorAggregator: ErrorAggregator) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const requestId =
      (res.getHeader('X-Request-Id') as string | undefined) ?? '';

    // 响应已经写出（45s 超时拦截器先回了 408，或客户端断开后业务才失败）时不能再写第二次：
    // Express 会抛 ERR_HTTP_HEADERS_SENT，把一次「正常收敛的迟到失败」变成未捕获异常（日志噪声 + 错误聚合误报）。
    if (res.headersSent || res.writableEnded) {
      logger.warn(
        `迟到的异常（响应已写出，忽略）: ${exception instanceof Error ? exception.message : String(exception)}`,
      );
      return;
    }

    if (exception instanceof BizException) {
      res.status(HttpStatus.OK).json({
        code: exception.bizCode,
        message: exception.bizMessage,
        data: null,
        ...(exception.bizDetails !== undefined
          ? { details: exception.bizDetails }
          : {}),
      });
      return;
    }

    if (exception instanceof MoneyError) {
      // 保险丝触发即异常信号（正常链路 zod 已挡、业务层有前置校验），warn 级留痕供检索
      logger.warn(`MoneyError: ${exception.message}`);
      res.status(HttpStatus.OK).json({
        code: exception.code,
        message: exception.message,
        data: null,
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (status === HttpStatus.UNAUTHORIZED) {
        res.status(status).json({
          code: ERR.AUTH.UNAUTHORIZED,
          message: '登录已过期，请重新登录',
          data: null,
        });
        return;
      }
      if (status === HttpStatus.FORBIDDEN) {
        res.status(status).json({
          code: ERR.AUTH.FORBIDDEN,
          message: '没有执行此操作的权限',
          data: null,
        });
        return;
      }
      if (status === HttpStatus.REQUEST_TIMEOUT) {
        // TimeoutInterceptor 抛出的超时：接口协议仍是 HTTP 200 + 业务码（与验证/业务错一致），让前端走统一的错误提示路径，而不是撞 500「系统繁忙」
        logger.warn(`请求超时: ${exception.message}`);
        res.status(HttpStatus.OK).json({
          code: ERR.SYSTEM.REQUEST_TIMEOUT,
          message: '请求处理超时，请稍后重试；若反复出现请联系管理员',
          data: null,
        });
        return;
      }
      if (status !== HttpStatus.INTERNAL_SERVER_ERROR) {
        // 404 等框架层 HttpException：保留状态码，透出可读信息
        const payload = exception.getResponse();
        const message =
          typeof payload === 'string'
            ? payload
            : ((payload as { message?: string }).message ?? '请求无效');
        res.status(status).json({
          code: status === HttpStatus.NOT_FOUND ? ERR.SYSTEM.ROUTE_NOT_FOUND : ERR.SYSTEM.REQUEST_INVALID,
          message: status === HttpStatus.NOT_FOUND ? '接口不存在' : message,
          data: null,
        });
        return;
      }
    }

    // 取连接排队超时（2026-11-03）：pg.Pool 的 connectionTimeoutMillis 到点抛的是普通 Error，不是 Prisma 已知错误，
    // 因此必须排在下面 instanceof 分支之外；这类失败业务一行都没跑，重试安全，给独立码（前端不会误当版本冲突）
    if (isPoolConnectTimeout(exception)) {
      logger.warn(`取连接排队超时: ${exception instanceof Error ? exception.message : String(exception)}`);
      metrics.inc('db_pool_acquire_timeout_total');
      res.status(HttpStatus.OK).json({
        code: ERR.SYSTEM.UNAVAILABLE,
        message: '系统繁忙（数据库连接排队已满），请约 5 秒后重试',
        data: null,
        details: { retryAfterMs: 5_000 },
      });
      return;
    }

    // 语句被 PG 取消（57014）：请求预算把 statement_timeout 下推给 PG 后，长查询会被 PG 自己刹车（见 statement-budget.ts）。
    // 这是「本该更早放弃的查询被及时终止」，属可重试的时间类失败；不认它就会掉进 500「系统繁忙」，把可重试错误变成误报
    if (isStatementTimeout(exception)) {
      logger.warn(`语句超时被 PG 取消: ${exception instanceof Error ? exception.message : String(exception)}`);
      metrics.inc('request_budget_exhausted_total', { stage: 'statement-timeout' });
      res.status(HttpStatus.OK).json({
        code: ERR.SYSTEM.REQUEST_TIMEOUT,
        message: '请求处理超时（数据库语句已被取消），请稍后重试',
        data: null,
        details: { stage: 'statement-timeout' },
      });
      return;
    }

    // Prisma 已知错误的最后防线（规则 B7）：guardDb 漏接的竞态错误在此兜底为友好提示；兜底必须留 warn——此处是这些错误的唯一日志（guardDb 漏接意味着那边也没有记录），静默翻译会让「用户报数据冲突」变得无从排查；requestId 经 ALS 自动贯穿
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === PRISMA_CODES.UNIQUE) {
        logger.warn(`兜底唯一性冲突: ${exception.message}`);
        res.status(HttpStatus.OK).json({
          code: ERR.SYSTEM.DATA_CONFLICT,
          message: '数据已存在或与现有数据冲突，请刷新后重试',
          data: null,
        });
        return;
      }
      if (exception.code === PRISMA_CODES.NOT_FOUND) {
        logger.warn(`兜底记录不存在: ${exception.message}`);
        res.status(HttpStatus.OK).json({
          code: ERR.SYSTEM.DATA_NOT_FOUND,
          message: '数据不存在或已被删除，请刷新后重试',
          data: null,
        });
        return;
      }
      if (exception.code === PRISMA_CODES.FK) {
        logger.warn(`兜底外键约束: ${exception.message}`);
        res.status(HttpStatus.OK).json({
          code: ERR.SYSTEM.DATA_CONFLICT,
          message: '数据正在被使用，无法完成操作，请刷新后重试',
          data: null,
        });
        return;
      }
      // 并发写冲突（死锁/序列化失败）：P2034（ORM 语句）与 P2010（raw 语句）在 adapter 下都会出现，原始码 40P01/40001；这类是「重试即可」的瞬时冲突，不是系统故障，必须走业务码而不是 500，否则用户只看到「系统繁忙」、运维也只看到 Prisma 码
      if (isConcurrencyConflict(exception)) {
        logger.warn(`兜底并发写冲突: ${exception.message}`);
        res.status(HttpStatus.OK).json({
          code: ERR.SYSTEM.DATA_CONFLICT,
          message: '数据正被其他操作修改，请稍后重试',
          data: null,
        });
        return;
      }
      // 排队超时：P2028 交互事务超时（等锁时间也计入）/ P2024 取连接超时；绕过 guardDb 的 $transaction（盘点、批量写）会直落这里，同样给可重试的业务码
      if (isTransientTimeout(exception)) {
        logger.warn(`兜底排队超时: ${exception.message}`);
        res.status(HttpStatus.OK).json({
          code: ERR.SYSTEM.DATA_CONFLICT,
          message: '操作繁忙，请稍后重试',
          data: null,
        });
        return;
      }
    }

    // 请求体超限：body-parser 抛的 PayloadTooLargeError 来自 http-errors，是纯 Error 子类（带 status/statusCode 数值）不继承 Nest 的 HttpException——不加这一支就会漏到最底下的 500「系统繁忙」，用户既不知道是自己传太大、也不知道要分批
    const errStatus = (exception as { status?: unknown; statusCode?: unknown })?.status
      ?? (exception as { statusCode?: unknown })?.statusCode;
    if (errStatus === HttpStatus.PAYLOAD_TOO_LARGE) {
      logger.warn(`请求体超限: ${exception instanceof Error ? exception.message : String(exception)}`);
      res.status(HttpStatus.PAYLOAD_TOO_LARGE).json({
        code: ERR.SYSTEM.REQUEST_INVALID,
        message: '提交的数据过大，请减少单次提交的行数后重试',
        data: null,
      });
      return;
    }

    logger.error(
      `Unhandled exception: ${exception instanceof Error ? exception.stack : String(exception)}`,
    );
    // 错误聚合：所有未处理异常（最终落到 500 的）都进聚合表并按指纹归并；fire-and-forget——聚合失败绝不能影响响应
    const req = host.switchToHttp().getRequest<{
      method?: string;
      route?: { path?: string };
      baseUrl?: string;
      originalUrl?: string;
    }>();
    const routePath = req.route?.path
      ? `${(req.baseUrl ?? '').replace(/\/$/, '')}${req.route.path}`
      : 'unknown';
    void this.errorAggregator
      .capture({
        name: exception instanceof Error ? exception.name : 'NonError',
        message: exception instanceof Error ? exception.message : String(exception),
        stack: exception instanceof Error ? exception.stack : undefined,
        route: routePath,
        method: req.method,
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        requestId,
      })
      .catch(() => undefined);

    const shortId = requestId.slice(-8);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: ERR.SYSTEM.ERROR,
      message: shortId
        ? `系统繁忙，请稍后重试（编号 ${shortId}）`
        : '系统繁忙，请稍后重试',
      data: null,
    });
  }
}
