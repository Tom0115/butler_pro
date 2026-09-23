import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ArgumentsHost } from '@nestjs/common';
import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { GlobalExceptionFilter } from './http-exception.filter.js';
import { BizException } from '../exceptions/biz.exception.js';
import { MoneyError } from '../utils/money.js';

/**
 * 全局异常过滤器单测（api.md 响应协议 + money.md MoneyError 承接）：
 * 过滤器是一切异常的最终出口，改它必须带测试。
 */

/** 捕获 status/json 调用的 Response 与 ArgumentsHost 桩 */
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
    getHeader: () => 'reqid12345678', // requestId 短码 = 末 8 位
  };
  const host = {
    switchToHttp: () => ({ getResponse: () => res }),
  } as unknown as ArgumentsHost;
  return { host, captured };
}

describe('GlobalExceptionFilter', () => {
  it('MoneyError → HTTP 200 + ERR.MONEY 叶子值（协议化业务错误，不落 500）', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(new MoneyError('金额超出允许范围: 99999999999.99', 'MONEY_OUT_OF_RANGE'), host);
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
    filter.catch(new MoneyError('非法金额: 1e3'), host);
    assert.equal(captured.status, 200);
    assert.equal((captured.body?.code as string), 'MONEY_INVALID');
  });

  it('BizException → HTTP 200 + 业务错误码（带 details）', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(new BizException('PRODUCT_IN_USE', '商品已被使用', [{ field: 'id', message: '被引用' }]), host);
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

  it('403 保留真实状态码 + 无权限文案', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(new ForbiddenException(), host);
    assert.equal(captured.status, 403);
    assert.equal((captured.body?.code as string), ERR.AUTH.FORBIDDEN);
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

  it('未知异常 → HTTP 500 + SYSTEM_ERROR，message 附 requestId 末 8 位', () => {
    const filter = new GlobalExceptionFilter();
    const { host, captured } = createHost();
    filter.catch(new Error('boom'), host);
    assert.equal(captured.status, 500);
    assert.equal((captured.body?.code as string), ERR.SYSTEM.ERROR);
    assert.match(captured.body?.message as string, /12345678/);
  });
});
