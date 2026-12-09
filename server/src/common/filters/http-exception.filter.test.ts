import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ArgumentsHost } from '@nestjs/common';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { GlobalExceptionFilter } from './http-exception.filter.js';
import { BizException } from '../exceptions/biz.exception.js';
import { MoneyError } from '@butler/money-kernel';
import { SESSION_EXPIRED_MESSAGE } from '../security/access-token.js';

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

const PRISMA_TEST_OPTIONS = { clientVersion: '0.0.0-test' } as const;

interface MappingCase {
  name: string;
  exception: unknown;
  status: number;
  body: Record<string, unknown>;
}

const MAPPING_CASES: MappingCase[] = [
  {
    name: 'MoneyError 值域错 → HTTP 200 + ERR.MONEY 叶子值（协议化业务错误，不落 500）',
    exception: new MoneyError('OUT_OF_RANGE', '金额超出允许范围: 99999999999.99'),
    status: 200,
    body: { code: 'MONEY_OUT_OF_RANGE', message: '金额超出允许范围: 99999999999.99', data: null },
  },
  {
    name: 'MoneyError 默认码 MONEY_INVALID 同样承接',
    exception: new MoneyError('INVALID_DECIMAL', '非法金额: 1e3'),
    status: 200,
    body: { code: 'MONEY_INVALID', message: '非法金额: 1e3', data: null },
  },
  {
    name: 'MoneyError 非负门拒负 → MONEY_INVALID：label 文案保留、field 上下文转 details',
    exception: new MoneyError('NEGATIVE_NOT_ALLOWED', '零售价不能为负: -1.00', {
      salePrice: '-1.00',
    }),
    status: 200,
    body: {
      code: 'MONEY_INVALID',
      message: '零售价不能为负: -1.00',
      data: null,
      details: { salePrice: '-1.00' },
    },
  },
  {
    name: 'MoneyError 业务规则违规 → HTTP 200 + VALIDATION_FAILED，不混入值域错误',
    exception: new MoneyError('RULE_VIOLATION', '折后单价不能高于折前单价: 120 > 100'),
    status: 200,
    body: { code: ERR.VALIDATION.FAILED, message: '折后单价不能高于折前单价: 120 > 100', data: null },
  },
  {
    name: 'MoneyError INTERNAL → HTTP 500 + 通用文案',
    exception: new MoneyError('INVARIANT_VIOLATION', '分摊守恒校验失败'),
    status: 500,
    body: { code: ERR.SYSTEM.ERROR, message: '系统错误，请稍后重试', data: null },
  },
  {
    name: 'BizException → HTTP 200 + 业务错误码（带 details）',
    exception: new BizException(ERR.PRODUCT.IN_USE, '商品已被使用', [{ field: 'id', message: '被引用' }]),
    status: 200,
    body: {
      code: 'PRODUCT_IN_USE',
      message: '商品已被使用',
      data: null,
      details: [{ field: 'id', message: '被引用' }],
    },
  },
  {
    name: '401 保留真实状态码并引导重新登录',
    exception: new UnauthorizedException(),
    status: 401,
    body: { code: ERR.AUTH.UNAUTHORIZED, message: SESSION_EXPIRED_MESSAGE, data: null },
  },
  {
    name: '404 → ROUTE_NOT_FOUND 契约叶子值（非散写字面量）',
    exception: new NotFoundException(),
    status: 404,
    body: { code: ERR.SYSTEM.ROUTE_NOT_FOUND, message: '接口不存在', data: null },
  },
  {
    name: 'Prisma P2002 兜底 → 200 + DATA_CONFLICT（guardDb 漏接的最后防线）',
    exception: new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      ...PRISMA_TEST_OPTIONS,
    }),
    status: 200,
    body: { code: ERR.SYSTEM.DATA_CONFLICT, message: '数据已存在或与现有数据冲突，请刷新后重试', data: null },
  },
  {
    name: 'Prisma P2025 兜底 → 200 + DATA_NOT_FOUND',
    exception: new Prisma.PrismaClientKnownRequestError('Record not found', {
      code: 'P2025',
      ...PRISMA_TEST_OPTIONS,
    }),
    status: 200,
    body: { code: ERR.SYSTEM.DATA_NOT_FOUND, message: '数据不存在或已被删除，请刷新后重试', data: null },
  },
  {
    name: 'Prisma P2003 兜底 → 200 + DATA_CONFLICT（FK 竞态不落 500）',
    exception: new Prisma.PrismaClientKnownRequestError('Foreign key constraint failed', {
      code: 'P2003',
      ...PRISMA_TEST_OPTIONS,
    }),
    status: 200,
    body: { code: ERR.SYSTEM.DATA_CONFLICT, message: '数据正在被使用，无法完成操作，请刷新后重试', data: null },
  },
  {
    name: 'Prisma P2028 兜底 → 200 + DATA_CONFLICT「操作繁忙」',
    exception: new Prisma.PrismaClientKnownRequestError('Transaction already closed', {
      code: 'P2028',
      ...PRISMA_TEST_OPTIONS,
    }),
    status: 200,
    body: { code: ERR.SYSTEM.DATA_CONFLICT, message: '操作繁忙，请稍后重试', data: null },
  },
  {
    name: 'Prisma P2024 → 200 + SYSTEM_UNAVAILABLE（取不到连接不是「系统故障」、也不是版本冲突）',
    exception: new Prisma.PrismaClientKnownRequestError('Timed out fetching a new connection', {
      code: 'P2024',
      ...PRISMA_TEST_OPTIONS,
    }),
    status: 200,
    body: {
      code: ERR.SYSTEM.UNAVAILABLE,
      message: '系统繁忙（数据库连接排队已满），请约 5 秒后重试',
      data: null,
      details: { retryAfterMs: 5_000 },
    },
  },
  {
    name: '连接超时文案兜底（非 Prisma 错误）→ 200 + SYSTEM_UNAVAILABLE + retryAfterMs，不落 500',
    exception: new Error('timeout exceeded when trying to connect'),
    status: 200,
    body: {
      code: ERR.SYSTEM.UNAVAILABLE,
      message: '系统繁忙（数据库连接排队已满），请约 5 秒后重试',
      data: null,
      details: { retryAfterMs: 5_000 },
    },
  },
  {
    name: '语句被 PG 取消（57014）→ 200 + SYSTEM_REQUEST_TIMEOUT + details.stage',
    exception: new Prisma.PrismaClientKnownRequestError('canceling statement due to statement timeout', {
      code: 'P2010',
      clientVersion: '0.0.0-test',
      meta: { code: '57014' },
    }),
    status: 200,
    body: {
      code: ERR.SYSTEM.REQUEST_TIMEOUT,
      message: '请求处理超时（数据库语句已被取消），请稍后重试',
      data: null,
      details: { stage: 'statement-timeout' },
    },
  },
  {
    name: '普通 P2010（原始码不是 57014）不误判成可重试，冒成 500',
    exception: new Prisma.PrismaClientKnownRequestError('syntax error at or near "SELEC"', {
      code: 'P2010',
      clientVersion: '0.0.0-test',
      meta: { code: '42601' },
    }),
    status: 500,
    body: { code: ERR.SYSTEM.ERROR, message: '系统繁忙，请稍后重试（编号 12345678）', data: null },
  },
  {
    name: '未知异常 → HTTP 500 + SYSTEM_ERROR，message 附 requestId 末 8 位',
    exception: new Error('boom'),
    status: 500,
    body: { code: ERR.SYSTEM.ERROR, message: '系统繁忙，请稍后重试（编号 12345678）', data: null },
  },
];

describe('GlobalExceptionFilter 错误映射真相表', () => {
  for (const mappingCase of MAPPING_CASES) {
    it(mappingCase.name, () => {
      const filter = new GlobalExceptionFilter();
      const { host, captured } = createHost();
      filter.catch(mappingCase.exception, host);
      assert.equal(captured.status, mappingCase.status);
      assert.deepEqual(captured.body, mappingCase.body);
    });
  }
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
