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

import { ErrorAggregator } from '../metrics/error-aggregator.js';


@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  constructor(private readonly errorAggregator: ErrorAggregator) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const requestId =
      (res.getHeader('X-Request-Id') as string | undefined) ?? '';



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

        logger.warn(`请求超时: ${exception.message}`);
        res.status(HttpStatus.OK).json({
          code: ERR.SYSTEM.REQUEST_TIMEOUT,
          message: '请求处理超时，请稍后重试；若反复出现请联系管理员',
          data: null,
        });
        return;
      }
      if (status !== HttpStatus.INTERNAL_SERVER_ERROR) {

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

      if (isConcurrencyConflict(exception)) {
        logger.warn(`兜底并发写冲突: ${exception.message}`);
        res.status(HttpStatus.OK).json({
          code: ERR.SYSTEM.DATA_CONFLICT,
          message: '数据正被其他操作修改，请稍后重试',
          data: null,
        });
        return;
      }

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
