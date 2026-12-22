import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ERR } from '@butler/api-contracts';
import {
  API_ERROR_KINDS,
  TRANSPORT_ERROR_CODES,
  businessError,
  contractError,
  httpStatusFailure,
  isUnauthorizedError,
  parseEnvelope,
  transportError,
} from './error';

describe('api/error', () => {
  it('parseEnvelope 只接受四字段协议信封', () => {
    assert.deepEqual(parseEnvelope({ code: 'OK', message: 'ok', data: { id: '1' } }), {
      code: 'OK',
      message: 'ok',
      data: { id: '1' },
      details: undefined,
    });
    assert.equal(parseEnvelope(null), null);
    assert.equal(parseEnvelope([]), null);
    assert.equal(parseEnvelope({ code: 'OK', message: 'ok' }), null);
    assert.equal(parseEnvelope({ code: 1, message: 'ok', data: null }), null);
  });

  it('fieldErrors 只提取 field/message 对', () => {
    const error = businessError(ERR.VALIDATION.FAILED, '校验失败', [
      { field: 'name', message: '名称必填' },
      { field: 'page', message: '页码非法' },
      'noise',
      { field: 1, message: 'bad' },
    ]);
    assert.deepEqual(error.fieldErrors, [
      { field: 'name', message: '名称必填' },
      { field: 'page', message: '页码非法' },
    ]);
    assert.deepEqual(transportError(TRANSPORT_ERROR_CODES.NETWORK, '网络异常').fieldErrors, []);
  });

  it('isUnauthorizedError 同时识别状态码与业务码', () => {
    assert.equal(isUnauthorizedError(businessError(ERR.AUTH.UNAUTHORIZED, '未登录')), true);
    assert.equal(
      isUnauthorizedError(transportError(TRANSPORT_ERROR_CODES.HTTP, '未登录', 401)),
      true,
    );
    assert.equal(isUnauthorizedError(businessError(ERR.SYSTEM.ERROR, '系统错误', undefined, 500)), false);
    assert.equal(contractError('API_X', '契约错误').kind, API_ERROR_KINDS.CONTRACT);
  });

  it('httpStatusFailure 按状态码给出稳定文案', () => {
    assert.equal(httpStatusFailure(401).message, '登录已过期，请重新登录');
    assert.equal(httpStatusFailure(403).message, '没有权限执行此操作');
    assert.equal(httpStatusFailure(500).message, '系统繁忙，请稍后重试');
    assert.equal(httpStatusFailure(400).message, '请求失败，请稍后重试');
  });
});
