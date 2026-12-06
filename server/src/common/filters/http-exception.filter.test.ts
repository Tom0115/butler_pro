import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ArgumentsHost } from '@nestjs/common';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { GlobalExceptionFilter } from './http-exception.filter.js';
import { BizException } from '../exceptions/biz.exception.js';
import { MoneyError } from '@butler/money-kernel';

function createHost() {
  const captured: { status?: number; body?: Record<string, unknown> } = {};
  const res = {
    status(code: number) {
      captured.status = code;
      return res;
    },
    json(body: Record<string, unknown>) {
      captured.body = body;
      return res;
    },
    getHeader: () => 'reqid12345678',
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => res,

      getRequest: () => ({ method: 'POST', originalUrl: '/api/test', baseUrl: '', route: undefined }),
    }),
  } as unknown as ArgumentsHost;
  return { host, captured };
}

describe('GlobalExceptionFilter', () => {
  it('MoneyError → HTTP 200 + ERR.MONEY 叶子值（协议化业务错误，不落 500）', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(new MoneyError('OUT_OF_RANGE', '金额超出允许范围: 99999999999.99'), host);
    assert.equal(captured.status, 200);
    assert.deepEqual(captured.body, {
      code: 'MONEY_OUT_OF_RANGE',
      message: '金额超出允许范围: 99999999999.99',
      data: null,
    });
  });

  it('MoneyError 默认码 MONEY_INVALID 同样承接', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(new MoneyError('INVALID_DECIMAL', '非法金额: 1e3'), host);
    assert.equal(captured.status, 200);
    assert.equal((captured.body?.code as string), 'MONEY_INVALID');
  });

  it('MoneyError 业务规则违规 → HTTP 200 + VALIDATION_FAILED，不混入值域错误', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(
      new MoneyError('RULE_VIOLATION', '折后单价不能高于折前单价: 120 > 100'),
      host,
    );
    assert.equal(captured.status, 200);
    assert.deepEqual(captured.body, {
      code: ERR.VALIDATION.FAILED,
      message: '折后单价不能高于折前单价: 120 > 100',
      data: null,
    });
  });

  it('MoneyError INTERNAL → HTTP 500 + 通用文案', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(new MoneyError('INVARIANT_VIOLATION', '分摊守恒校验失败'), host);
    assert.equal(captured.status, 500);
    assert.deepEqual(captured.body, {
      code: ERR.SYSTEM.ERROR,
      message: '系统错误，请稍后重试',
      data: null,
    });
  });

  it('BizException → HTTP 200 + 业务错误码（带 details）', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(new BizException(ERR.PRODUCT.IN_USE, '商品已被使用', [{ field: 'id', message: '被引用' }]), host);
    assert.equal(captured.status, 200);
    assert.deepEqual(captured.body, {
      code: 'PRODUCT_IN_USE',
      message: '商品已被使用',
      data: null,
      details: [{ field: 'id', message: '被引用' }],
    });
  });

  it('401 保留真实状态码并清引导重新登录', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(new UnauthorizedException(), host);
    assert.equal(captured.status, 401);
    assert.equal((captured.body?.code as string), ERR.AUTH.UNAUTHORIZED);
  });

  it('404 → ROUTE_NOT_FOUND 契约叶子值（非散写字面量）', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(new NotFoundException(), host);
    assert.equal(captured.status, 404);
    assert.equal((captured.body?.code as string), ERR.SYSTEM.ROUTE_NOT_FOUND);
  });

  it('Prisma P2002 兜底 → 200 + DATA_CONFLICT（guardDb 漏接的最后防线）', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '0.0.0-test',
      }),
      host,
    );
    assert.equal(captured.status, 200);
    assert.equal((captured.body?.code as string), ERR.SYSTEM.DATA_CONFLICT);
  });

  it('Prisma P2025 兜底 → 200 + DATA_NOT_FOUND', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(
      new Prisma.PrismaClientKnownRequestError('Record not found', {
        code: 'P2025',
        clientVersion: '0.0.0-test',
      }),
      host,
    );
    assert.equal(captured.status, 200);
    assert.equal((captured.body?.code as string), ERR.SYSTEM.DATA_NOT_FOUND);
  });

  it('Prisma P2003 兜底 → 200 + DATA_CONFLICT（FK 竞态不落 500）', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(
      new Prisma.PrismaClientKnownRequestError('Foreign key constraint failed', {
        code: 'P2003',
        clientVersion: '0.0.0-test',
      }),
      host,
    );
    assert.equal(captured.status, 200);
    assert.equal((captured.body?.code as string), ERR.SYSTEM.DATA_CONFLICT);
    assert.match(captured.body?.message as string, /正在被使用/);
  });

  it('Prisma P2028 兜底 → 200 + DATA_CONFLICT「操作繁忙」', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(
      new Prisma.PrismaClientKnownRequestError('Transaction already closed', {
        code: 'P2028',
        clientVersion: '0.0.0-test',
      }),
      host,
    );
    assert.equal(captured.status, 200);
    assert.equal((captured.body?.code as string), ERR.SYSTEM.DATA_CONFLICT);
    assert.match(captured.body?.message as string, /操作繁忙/);
  });

  it('Prisma P2024 兜底 → 200 + SYSTEM_UNAVAILABLE（取不到连接不是"系统故障"、也不是版本冲突）', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(
      new Prisma.PrismaClientKnownRequestError('Timed out fetching a new connection', {
        code: 'P2024',
        clientVersion: '0.0.0-test',
      }),
      host,
    );
    assert.equal(captured.status, 200);
    assert.equal((captured.body?.code as string), ERR.SYSTEM.UNAVAILABLE);
  });

  it('未知异常 → HTTP 500 + SYSTEM_ERROR，message 附 requestId 末 8 位', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(new Error('boom'), host);
    assert.equal(captured.status, 500);
    assert.equal((captured.body?.code as string), ERR.SYSTEM.ERROR);
    assert.match(captured.body?.message as string, /12345678/);
  });
});

describe('GlobalExceptionFilter → 响应已写出（超时/断开后的迟到异常）', () => {

  it('headersSent 时直接忽略：不写状态码/响应体', () => {
    const filter = new GlobalExceptionFilter();
    const res = {
      headersSent: true,
      writableEnded: false,
      status() {
        throw new Error('响应已写出，不该再设状态码');
      },
      json() {
        throw new Error('响应已写出，不该再写响应体');
      },
      getHeader: () => 'reqid12345678',
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => res,
        getRequest: () => ({
          method: 'POST',
          originalUrl: '/api/product/create',
          baseUrl: '',
          route: { path: '/create' },
        }),
      }),
    } as unknown as ArgumentsHost;

    assert.doesNotThrow(() => filter.catch(new Error('late boom'), host));
  });
});

describe('预算下推带来的两个新出口（2026-11-03）', () => {

  it('取连接排队超时 → 200 + SYSTEM_UNAVAILABLE + retryAfterMs，不落 500', async () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();

    filter.catch(new Error('timeout exceeded when trying to connect'), host);
    await Promise.resolve();

    assert.equal(captured.status, 200);
    assert.equal(captured.body?.code, ERR.SYSTEM.UNAVAILABLE);
    assert.match(String(captured.body?.message), /系统繁忙/);
    assert.deepEqual(captured.body?.details, { retryAfterMs: 5_000 });
  });

  it('语句被 PG 取消（57014）→ 200 + SYSTEM_REQUEST_TIMEOUT + details.stage', async () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    const e = new Prisma.PrismaClientKnownRequestError('canceling statement due to statement timeout', {
      code: 'P2010',
      clientVersion: '0.0.0-test',
      meta: { code: '57014' },
    });

    filter.catch(e, host);
    await Promise.resolve();

    assert.equal(captured.status, 200);
    assert.equal(captured.body?.code, ERR.SYSTEM.REQUEST_TIMEOUT);
    assert.match(String(captured.body?.message), /数据库语句已被取消/);
    assert.deepEqual(captured.body?.details, { stage: 'statement-timeout' });
  });

  it('普通 P2010（原始码不是 57014）仍不误判成超时', async () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    const e = new Prisma.PrismaClientKnownRequestError('syntax error at or near "SELEC"', {
      code: 'P2010',
      clientVersion: '0.0.0-test',
      meta: { code: '42601' },
    });

    filter.catch(e, host);
    await Promise.resolve();

    assert.equal(captured.body?.code, ERR.SYSTEM.ERROR, '语法错该冒成 500，不能翻译成可重试');
  });
});
