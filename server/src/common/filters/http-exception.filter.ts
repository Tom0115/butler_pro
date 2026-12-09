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
import { logger, type LogLevel } from '../logger/logger.js';
import { SESSION_EXPIRED_MESSAGE } from '../security/access-token.js';
import {
  isConcurrencyConflict,
  isPoolAcquireTimeout,
  isStatementTimeout,
  isWaitTimeout,
  PRISMA_CODES,
} from '../prisma/prisma-codes.js';
import { Prisma } from '../../generated/prisma-client/client.js';
import { CONCURRENCY_CONFLICT_RETRY } from '../prisma/translate-db-error.js';
import { responseEnvelope } from '../utils/response-envelope.js';

interface Resolution {
  status: number;
  code: string;
  message: string;
  details?: unknown;
  log?: { level: LogLevel; text: string };
}

interface ResolverContext {
  requestId: string;
}

type Resolver = (exception: unknown, ctx: ResolverContext) => Resolution | null;

function exceptionText(exception: unknown): string {
  return exception instanceof Error ? exception.message : String(exception);
}

function resolveBizException(exception: unknown): Resolution | null {
  if (!(exception instanceof BizException)) return null;
  return {
    status: HttpStatus.OK,
    code: exception.bizCode,
    message: exception.bizMessage,
    details: exception.bizDetails,
  };
}

function resolveMoneyError(exception: unknown): Resolution | null {
  if (!isMoneyError(exception)) return null;
  const mapped = mapMoneyError(exception);
  if (!mapped) return null;
  const status =
    mapped.code === ERR.SYSTEM.ERROR
      ? HttpStatus.INTERNAL_SERVER_ERROR
      : HttpStatus.OK;
  return {
    status,
    code: mapped.code,
    message: mapped.message,
    details: mapped.context,
    log: {
      level: status === HttpStatus.INTERNAL_SERVER_ERROR ? 'error' : 'warn',
      text: `MoneyError: ${exceptionText(exception)}`,
    },
  };
}

function resolveHttpException(exception: unknown): Resolution | null {
  if (!(exception instanceof HttpException)) return null;
  const status = exception.getStatus();
  if (status === HttpStatus.UNAUTHORIZED) {
    return { status, code: ERR.AUTH.UNAUTHORIZED, message: SESSION_EXPIRED_MESSAGE };
  }
  if (status === HttpStatus.INTERNAL_SERVER_ERROR) return null;
  const payload = exception.getResponse();
  const message =
    typeof payload === 'string'
      ? payload
      : ((payload as { message?: string }).message ?? '请求无效');
  if (status === HttpStatus.NOT_FOUND) {
    return { status, code: ERR.SYSTEM.ROUTE_NOT_FOUND, message: '接口不存在' };
  }
  return { status, code: ERR.SYSTEM.REQUEST_INVALID, message };
}

function resolvePoolAcquireTimeout(exception: unknown): Resolution | null {
  if (!isPoolAcquireTimeout(exception)) return null;
  return {
    status: HttpStatus.OK,
    code: ERR.SYSTEM.UNAVAILABLE,
    message: '系统繁忙（数据库连接排队已满），请约 5 秒后重试',
    details: { retryAfterMs: 5_000 },
    log: {
      level: 'warn',
      text: `取连接排队超时: ${exceptionText(exception)}`,
    },
  };
}

function resolveStatementTimeout(exception: unknown): Resolution | null {
  if (!isStatementTimeout(exception)) return null;
  return {
    status: HttpStatus.OK,
    code: ERR.SYSTEM.REQUEST_TIMEOUT,
    message: '请求处理超时（数据库语句已被取消），请稍后重试',
    details: { stage: 'statement-timeout' },
    log: {
      level: 'warn',
      text: `语句超时被 PG 取消: ${exceptionText(exception)}`,
    },
  };
}

interface PrismaFallback {
  match: (exception: Prisma.PrismaClientKnownRequestError) => boolean;
  code: string;
  message: string;
  logLabel: string;
}

const PRISMA_FALLBACKS: PrismaFallback[] = [
  {
    match: (e) => e.code === PRISMA_CODES.UNIQUE,
    code: ERR.SYSTEM.DATA_CONFLICT,
    message: '数据已存在或与现有数据冲突，请刷新后重试',
    logLabel: '兜底唯一性冲突',
  },
  {
    match: (e) => e.code === PRISMA_CODES.NOT_FOUND,
    code: ERR.SYSTEM.DATA_NOT_FOUND,
    message: '数据不存在或已被删除，请刷新后重试',
    logLabel: '兜底记录不存在',
  },
  {
    match: (e) => e.code === PRISMA_CODES.FK,
    code: ERR.SYSTEM.DATA_CONFLICT,
    message: '数据正在被使用，无法完成操作，请刷新后重试',
    logLabel: '兜底外键约束',
  },
  {
    match: isConcurrencyConflict,
    code: CONCURRENCY_CONFLICT_RETRY.code,
    message: CONCURRENCY_CONFLICT_RETRY.message,
    logLabel: '兜底并发写冲突',
  },
  {
    match: isWaitTimeout,
    code: ERR.SYSTEM.DATA_CONFLICT,
    message: '操作繁忙，请稍后重试',
    logLabel: '兜底排队超时',
  },
];

function resolvePrismaFallback(exception: unknown): Resolution | null {
  if (!(exception instanceof Prisma.PrismaClientKnownRequestError)) return null;
  const fallback = PRISMA_FALLBACKS.find((row) => row.match(exception));
  if (!fallback) return null;
  return {
    status: HttpStatus.OK,
    code: fallback.code,
    message: fallback.message,
    log: {
      level: 'warn',
      text: `${fallback.logLabel}: ${exceptionText(exception)}`,
    },
  };
}

function resolvePayloadTooLarge(exception: unknown): Resolution | null {
  const candidate = exception as { status?: unknown; statusCode?: unknown } | null;
  if ((candidate?.status ?? candidate?.statusCode) !== HttpStatus.PAYLOAD_TOO_LARGE) {
    return null;
  }
  return {
    status: HttpStatus.PAYLOAD_TOO_LARGE,
    code: ERR.SYSTEM.REQUEST_INVALID,
    message: '提交的数据过大，请减少单次提交的行数后重试',
    log: { level: 'warn', text: `请求体超限: ${exceptionText(exception)}` },
  };
}

function resolveUnhandled(exception: unknown, ctx: ResolverContext): Resolution {
  const shortId = ctx.requestId.slice(-8);
  return {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    code: ERR.SYSTEM.ERROR,
    message: shortId ? `系统繁忙，请稍后重试（编号 ${shortId}）` : '系统繁忙，请稍后重试',
    log: {
      level: 'error',
      text: `Unhandled exception: ${
        exception instanceof Error ? exception.stack : String(exception)
      }`,
    },
  };
}

const RESOLVERS: Resolver[] = [
  resolveBizException,
  resolveMoneyError,
  resolveHttpException,
  resolvePoolAcquireTimeout,
  resolveStatementTimeout,
  resolvePrismaFallback,
  resolvePayloadTooLarge,
];

function emit(res: Response, resolution: Resolution): void {
  if (resolution.log) {
    logger[resolution.log.level](resolution.log.text);
  }
  res.status(resolution.status).json(
    responseEnvelope(resolution.code, resolution.message, null, resolution.details),
  );
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const requestId =
      (res.getHeader('X-Request-Id') as string | undefined) ?? '';

    if (res.headersSent || res.writableEnded) {
      logger.warn(`迟到的异常（响应已写出，忽略）: ${exceptionText(exception)}`);
      return;
    }

    const ctx: ResolverContext = { requestId };
    for (const resolver of RESOLVERS) {
      const resolution = resolver(exception, ctx);
      if (resolution) {
        emit(res, resolution);
        return;
      }
    }
    emit(res, resolveUnhandled(exception, ctx));
  }
}
