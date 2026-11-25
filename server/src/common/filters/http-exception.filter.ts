import {
  Catch,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { ERR, isMoneyError, mapMoneyError } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger/logger.js';
import {
  isConcurrencyConflict,
  isPoolAcquireTimeout,
  isStatementTimeout,
  isWaitTimeout,
  PRISMA_CODES,
} from '../prisma/prisma-codes.js';
import { Prisma } from '../../generated/prisma-client/client.js';

function respond(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown,
): void {
  res.status(status).json({
    code,
    message,
    data: null,
    ...(details !== undefined ? { details } : {}),
  });
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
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
      respond(res, HttpStatus.OK, exception.bizCode, exception.bizMessage, exception.bizDetails);
      return;
    }

    if (isMoneyError(exception)) {
      const mapped = mapMoneyError(exception);
      if (mapped) {
        const status = mapped.code === ERR.SYSTEM.ERROR ? HttpStatus.INTERNAL_SERVER_ERROR : HttpStatus.OK;
        if (status === HttpStatus.INTERNAL_SERVER_ERROR) logger.error(`MoneyError: ${exception.message}`);
        else logger.warn(`MoneyError: ${exception.message}`);
        respond(res, status, mapped.code, mapped.message, mapped.context);
        return;
      }
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (status === HttpStatus.UNAUTHORIZED) {
        respond(res, status, ERR.AUTH.UNAUTHORIZED, '登录已过期，请重新登录');
        return;
      }
      if (status === HttpStatus.FORBIDDEN) {
        respond(res, status, ERR.AUTH.FORBIDDEN, '没有执行此操作的权限');
        return;
      }
      if (status !== HttpStatus.INTERNAL_SERVER_ERROR) {

        const payload = exception.getResponse();
        const message =
          typeof payload === 'string'
            ? payload
            : ((payload as { message?: string }).message ?? '请求无效');
        respond(
          res,
          status,
          status === HttpStatus.NOT_FOUND ? ERR.SYSTEM.ROUTE_NOT_FOUND : ERR.SYSTEM.REQUEST_INVALID,
          status === HttpStatus.NOT_FOUND ? '接口不存在' : message,
        );
        return;
      }
    }

    if (isPoolAcquireTimeout(exception)) {
      logger.warn(`取连接排队超时: ${exception instanceof Error ? exception.message : String(exception)}`);
      respond(res, HttpStatus.OK, ERR.SYSTEM.UNAVAILABLE, '系统繁忙（数据库连接排队已满），请约 5 秒后重试', { retryAfterMs: 5_000 });
      return;
    }

    if (isStatementTimeout(exception)) {
      logger.warn(`语句超时被 PG 取消: ${exception instanceof Error ? exception.message : String(exception)}`);
      respond(res, HttpStatus.OK, ERR.SYSTEM.REQUEST_TIMEOUT, '请求处理超时（数据库语句已被取消），请稍后重试', { stage: 'statement-timeout' });
      return;
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === PRISMA_CODES.UNIQUE) {
        logger.warn(`兜底唯一性冲突: ${exception.message}`);
        respond(res, HttpStatus.OK, ERR.SYSTEM.DATA_CONFLICT, '数据已存在或与现有数据冲突，请刷新后重试');
        return;
      }
      if (exception.code === PRISMA_CODES.NOT_FOUND) {
        logger.warn(`兜底记录不存在: ${exception.message}`);
        respond(res, HttpStatus.OK, ERR.SYSTEM.DATA_NOT_FOUND, '数据不存在或已被删除，请刷新后重试');
        return;
      }
      if (exception.code === PRISMA_CODES.FK) {
        logger.warn(`兜底外键约束: ${exception.message}`);
        respond(res, HttpStatus.OK, ERR.SYSTEM.DATA_CONFLICT, '数据正在被使用，无法完成操作，请刷新后重试');
        return;
      }

      if (isConcurrencyConflict(exception)) {
        logger.warn(`兜底并发写冲突: ${exception.message}`);
        respond(res, HttpStatus.OK, ERR.SYSTEM.DATA_CONFLICT, '数据正被其他操作修改，请稍后重试');
        return;
      }

      if (isWaitTimeout(exception)) {
        logger.warn(`兜底排队超时: ${exception.message}`);
        respond(res, HttpStatus.OK, ERR.SYSTEM.DATA_CONFLICT, '操作繁忙，请稍后重试');
        return;
      }
    }

    const errStatus = (exception as { status?: unknown; statusCode?: unknown })?.status
      ?? (exception as { statusCode?: unknown })?.statusCode;
    if (errStatus === HttpStatus.PAYLOAD_TOO_LARGE) {
      logger.warn(`请求体超限: ${exception instanceof Error ? exception.message : String(exception)}`);
      respond(res, HttpStatus.PAYLOAD_TOO_LARGE, ERR.SYSTEM.REQUEST_INVALID, '提交的数据过大，请减少单次提交的行数后重试');
      return;
    }

    logger.error(
      `Unhandled exception: ${exception instanceof Error ? exception.stack : String(exception)}`,
    );

    const shortId = requestId.slice(-8);
    respond(
      res,
      HttpStatus.INTERNAL_SERVER_ERROR,
      ERR.SYSTEM.ERROR,
      shortId ? `系统繁忙，请稍后重试（编号 ${shortId}）` : '系统繁忙，请稍后重试',
    );
  }
}
