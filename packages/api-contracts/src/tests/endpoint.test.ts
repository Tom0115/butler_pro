import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { defineEndpoint, type Endpoint, type InferBody, type InferResponse } from '../core/endpoint.js';

const WithDefault = z.object({ pageSize: z.number().default(20) });

test('defineEndpoint 运行时形状：method/path 原样装箱，body/response 缺省为 undefined', () => {
  const ep = defineEndpoint('POST', '/demo/create', { body: z.object({ n: z.number() }) });
  assert.equal(ep.method, 'POST');
  assert.equal(ep.path, '/demo/create');
  assert.ok(ep.bodySchema);
  assert.equal(ep.responseSchema, undefined);
  const bare = defineEndpoint('GET', '/demo/get', {});
  assert.equal(bare.method, 'GET');
  assert.equal(bare.bodySchema, undefined);
});

test('path 形态门：缺前导斜杠编译必红（ts-expect-error 钉）', () => {
  assert.ok(defineEndpoint('POST', '/demo/create', {}));
  // @ts-expect-error path 必须以前导斜杠起头
  defineEndpoint('POST', 'demo/create', {});
});

test('InferBody 推 z.input：.default() 字段入参侧可选（回退 z.output 本行即编译红）', () => {
  type Body = InferBody<Endpoint<'POST', typeof WithDefault>>;
  const omitted: Body = {};
  const explicit: Body = { pageSize: 5 };
  assert.deepEqual(omitted, {});
  assert.deepEqual(explicit, { pageSize: 5 });
});

test('InferBody 推 z.output 的反向钉：整体可缺省但字段一旦出现不接受垃圾（ts-expect-error 钉）', () => {
  type Body = InferBody<Endpoint<'POST', typeof WithDefault>>;
  // @ts-expect-error 入参侧字段值必须过 schema 类型门
  const bad: Body = { pageSize: 'str' };
  assert.ok(bad);
});

test('InferBody 无 body 端点恰好推 undefined：放宽成 unknown 或收紧成 never 都编译红', () => {
  type NoBody = InferBody<Endpoint<'POST'>>;
  const asUndefined: NoBody = undefined;
  const toUndefined = (v: NoBody): undefined => v;
  assert.equal(toUndefined(asUndefined), undefined);
});

test('InferResponse 无 response 端点恰好推 unknown：任何收紧都编译红', () => {
  type NoResp = InferResponse<Endpoint<'POST'>>;
  const fromUnknown = (v: unknown): NoResp => v;
  const probe = { anything: 1 };
  assert.equal(fromUnknown(probe), probe);
});

test('InferResponse 推 z.output：.default() 字段在响应侧必填（回退 z.input 本行即编译红）', () => {
  type Resp = InferResponse<Endpoint<'POST', undefined, typeof WithDefault>>;
  const toOutput = (v: Resp): { pageSize: number } => v;
  assert.deepEqual(toOutput(WithDefault.parse({})), { pageSize: 20 });
});
