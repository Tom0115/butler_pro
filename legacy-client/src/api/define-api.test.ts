import assert from 'node:assert/strict';
import test from 'node:test';
import { healthContracts, productContracts } from '@butler/api-contracts';
import type { defineApi } from './define-api';

type DefineApiFirstParam = typeof defineApi extends (endpoint: infer G) => unknown ? G : never;

test('defineApi 的 POST 门：契约端点可进、GET 端点编译必红', () => {
  const postOk: DefineApiFirstParam = productContracts.productList;
  assert.equal(postOk.method, 'POST');
  // @ts-expect-error defineApi 只收 POST 端点，GET 端点（health）过不了门
  const getBlocked: DefineApiFirstParam = healthContracts.check;
  assert.equal(getBlocked.method, 'GET');
});

test('端点 method 字面量随契约对象保留：GET/POST 各归各', () => {
  assert.equal(healthContracts.check.method, 'GET');
  assert.equal(productContracts.productList.method, 'POST');
  assert.equal(productContracts.productCreate.method, 'POST');
});
